/**
 * 「人物与场景」页面上直接改、自动保存(ADR-098):一个设定条目一份,管着还没存上的字段。
 * - 停手约 1 秒就存,只提交改过的字段;存着的时候接着改,存完再存一次。换图、AI 写提示词这类要带版本号的操作
 *   排在同一条队里(run),不会和自动保存撞版本。
 * - 版本号对不上(另一个标签页、小秘书、图出好了自动用上)就取最新的一份再存;同一个字段两边都改过才让创作者选。
 * - 不合规的内容(名字清空)只留在页面上,不提交;离开输入框时退回已存的值(revert)。
 * 纯逻辑,不碰 React;页面用 useSyncExternalStore 订阅(codex/use-entity-drafts.ts)。
 */

export type DraftStatus = "saved" | "pending" | "saving" | "failed";

/** 一个条目现在的样子:版本号和拍平的各个字段(名字、简介、外观、图鉴、每一格的出图设置……) */
export interface DraftServer {
  revision: number;
  fields: Readonly<Record<string, unknown>>;
}

export interface DraftConflict {
  field: string;
  mine: unknown;
  theirs: unknown;
}

export interface DraftDeps {
  /** 提交改过的字段;value 读任何一个字段现在的值(整组替换的字段要一起带上) */
  save: (revision: number, changed: readonly string[], value: (field: string) => unknown) => Promise<DraftServer>;
  /** 取最新的一份;条目不在了返回 null */
  reload: () => Promise<DraftServer | null>;
  same: (field: string, a: unknown, b: unknown) => boolean;
  /** 不能提交的原因;null = 可以 */
  invalid: (field: string, value: unknown) => string | null;
  /** 是不是版本号对不上 */
  isStale: (err: unknown) => boolean;
  /** 要不要过一会儿自己再试(断网、服务器忙);其余的错误等下一次改动 */
  canRetry: (err: unknown) => boolean;
}

interface Entry {
  value: unknown;
  /** 开始改的时候服务端的值:之后服务端变成了别的,就是两边都改过 */
  base: unknown;
  dirty: boolean;
  /** 正在提交的值 */
  sent?: { value: unknown };
}

const SAVE_DELAY = 900;
const RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000];
const STALE_ROUNDS = 4;

export class EntityDraft {
  private server: DraftServer;
  private readonly entries = new Map<string, Entry>();
  private readonly clashes = new Map<string, DraftConflict>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private saving = 0;
  private retries = 0;
  private message: string | null = null;
  private rev = 0;

  constructor(server: DraftServer, private readonly deps: DraftDeps, private readonly delay = SAVE_DELAY) {
    this.server = server;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** 有变化就加一,给 useSyncExternalStore 当快照 */
  version = (): number => this.rev;
  private emit() {
    this.rev++;
    this.listeners.forEach((fn) => fn());
  }

  get revision(): number {
    return this.server.revision;
  }
  /** 页面上显示的值。存上以后仍然显示打的原文(结尾的空格还在),直到服务端的值真的变了 */
  value(field: string): unknown {
    const e = this.entries.get(field);
    const saved = this.server.fields[field];
    return e && (e.dirty || this.deps.same(field, e.value, saved)) ? e.value : saved;
  }
  problem(field: string): string | null {
    const e = this.entries.get(field);
    return e?.dirty ? this.deps.invalid(field, e.value) : null;
  }
  get conflicts(): readonly DraftConflict[] {
    return [...this.clashes.values()];
  }
  conflictOf(field: string): DraftConflict | undefined {
    return this.clashes.get(field);
  }
  get error(): string | null {
    return this.message;
  }
  get status(): DraftStatus {
    if (this.saving > 0) return "saving";
    if (this.message !== null) return "failed";
    return this.ready().length > 0 ? "pending" : "saved";
  }
  /** 有没有还没存上的(冲突没选、内容不合规也算) */
  get dirty(): boolean {
    return this.saving > 0 || [...this.entries.values()].some((e) => e.dirty);
  }

  set(field: string, value: unknown): void {
    const e = this.entries.get(field);
    const saved = this.server.fields[field];
    if (this.deps.same(field, value, saved) && !e?.sent) {
      // 改回了原样:不用存
      this.entries.set(field, { value, base: saved, dirty: false });
      this.clashes.delete(field);
    } else {
      this.entries.set(field, { value, base: e?.dirty ? e.base : saved, dirty: true, ...(e?.sent ? { sent: e.sent } : {}) });
      const clash = this.clashes.get(field);
      if (clash) this.clashes.set(field, { ...clash, mine: value });
    }
    this.message = null;
    this.retries = 0;
    this.schedule(this.delay);
    this.emit();
  }
  /** 不合规的内容退回已存的值 */
  revert(field: string): void {
    if (this.problem(field) === null) return;
    this.entries.delete(field);
    this.clashes.delete(field);
    this.emit();
  }
  keepMine(field: string): void {
    const e = this.entries.get(field);
    if (!e || !this.clashes.delete(field)) return;
    e.base = this.server.fields[field];
    this.schedule(0);
    this.emit();
  }
  takeTheirs(field: string): void {
    if (!this.clashes.delete(field)) return;
    this.entries.delete(field);
    this.emit();
  }

  /** 列表或出图数据刷新了:换上更新的一份;字段不全也行(列表里没有出图设置) */
  sync(next: DraftServer): void {
    if (next.revision < this.server.revision) return;
    const changed = next.revision !== this.server.revision || Object.entries(next.fields).some(([k, v]) => !this.deps.same(k, v, this.server.fields[k]));
    this.rebase(next);
    if (changed) this.emit();
  }

  /** 马上存;true = 全存上了(没有冲突、不合规和失败) */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.enqueue(() => this.push());
    return this.message === null && !this.dirty;
  }
  /** 做一件要带版本号的事(换图):排在保存后面;版本号对不上就取最新的再做一次 */
  run<T extends DraftServer>(op: (revision: number) => Promise<T>): Promise<T> {
    return this.enqueue(() => this.withFresh(op));
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.tail.then(job, job);
    this.tail = next.catch(() => undefined);
    return next;
  }
  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.enqueue(() => this.push());
    }, ms);
  }
  /** 能提交的字段:改过、合规、没有冲突 */
  private ready(): string[] {
    return [...this.entries].filter(([f, e]) => e.dirty && !this.clashes.has(f) && this.deps.invalid(f, e.value) === null).map(([f]) => f);
  }

  private async push(): Promise<void> {
    if (this.ready().length === 0) return;
    this.saving++;
    this.emit();
    try {
      await this.withFresh(async (revision) => {
        // 取了最新的以后可能有字段变成冲突,重新挑
        const fields = this.ready();
        if (fields.length === 0) return this.server;
        for (const f of fields) {
          const e = this.entries.get(f)!;
          e.sent = { value: e.value };
        }
        try {
          const next = await this.deps.save(revision, fields, (f) => this.value(f));
          for (const f of fields) {
            const e = this.entries.get(f);
            if (!e?.sent) continue;
            const same = this.deps.same(f, e.value, e.sent.value);
            this.entries.set(f, { value: e.value, base: next.fields[f], dirty: !same });
          }
          return next;
        } finally {
          for (const f of fields) delete this.entries.get(f)?.sent;
        }
      });
      this.message = null;
      this.retries = 0;
      if (this.ready().length > 0) this.schedule(this.delay);
    } catch (err) {
      this.message = err instanceof Error && err.message ? err.message : "没存上，请重试";
      if (this.deps.canRetry(err)) this.schedule(RETRY_DELAYS[Math.min(this.retries++, RETRY_DELAYS.length - 1)]!);
    } finally {
      this.saving--;
      this.emit();
    }
  }

  private async withFresh<T extends DraftServer>(op: (revision: number) => Promise<T>): Promise<T> {
    for (let round = 1; ; round++) {
      try {
        const next = await op(this.server.revision);
        this.rebase(next);
        this.emit();
        return next;
      } catch (err) {
        if (!this.deps.isStale(err) || round >= STALE_ROUNDS) throw err;
        const fresh = await this.deps.reload();
        if (!fresh) throw new Error("这一条已经被删掉了", { cause: err });
        this.rebase(fresh);
        this.emit();
      }
    }
  }

  /** 换上服务端的新内容:没改过的字段跟着变;改过的那几个,服务端也变成了别的就是冲突 */
  private rebase(next: DraftServer) {
    if (next.revision < this.server.revision) return;
    this.server = { revision: next.revision, fields: { ...this.server.fields, ...next.fields } };
    for (const [f, e] of this.entries) {
      if (!e.dirty || !(f in next.fields)) continue;
      const now = next.fields[f];
      if (this.deps.same(f, now, e.value)) {
        this.entries.set(f, { value: e.value, base: now, dirty: false });
        this.clashes.delete(f);
      } else if (this.deps.same(f, now, e.base) || (e.sent && this.deps.same(f, now, e.sent.value))) {
        e.base = now;
        this.clashes.delete(f);
      } else {
        this.clashes.set(f, { field: f, mine: e.value, theirs: now });
      }
    }
  }
}
