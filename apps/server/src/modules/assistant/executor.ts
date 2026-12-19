/**
 * 运行执行器(ADR-086)。对话接口和循环之间只经数据库和这个接口往来:发起、停止、订阅事件,不共用别的进程内状态。
 * 两种实现,按环境变量 ASSISTANT_EXECUTION 选(ADR-090):
 * - worker(生产默认):QueueAssistantExecutor。对话接口只把这一轮记成排队、发通知;单独的 worker 进程
 *   (同一份 server 代码,dist/worker.js)领走它、跑循环,事件写进事件表;这里从事件表读、推给浏览器。
 * - inline(测试和单进程开发默认):LocalAssistantExecutor,循环跑在这个进程里,事件在内存缓冲里。
 *
 * 进程内实现:
 * - 全平台同时在跑的轮数有上限(后台设置),排不上的排队,界面显示「排队中」;
 * - 每轮的事件带从 1 起的递增序号,先进内存缓冲再推给订阅者;断线重连凭最后收到的序号补发;
 * - 一轮结束后缓冲再留 5 分钟,给晚到的重连补发;之后只能从库里读(消息每条都落库,不丢)。
 */
import type { AssistantEvent } from "@actiwave/api";
import { log } from "../../common/log";

type Distribute<T> = T extends unknown ? Omit<T, "seq"> : never;
/** 不带序号的事件(序号由执行器按顺序编) */
export type AssistantEventBody = Distribute<AssistantEvent>;

export interface RunContext {
  signal: AbortSignal;
  emit(event: AssistantEventBody): void;
  /** worker 要停了(部署):循环在这一步结束后让出,这一轮重新排队,由下一个 worker 接着跑 */
  yielding?(): boolean;
}

/** worker 停机时等不及让出、直接打断的原因(循环据此把这一轮记成被打断,而不是用户停止) */
export class ShutdownAbort extends Error {
  constructor() {
    super("执行进程停机打断了这一轮");
  }
}
export type RunTask = (runId: string, ctx: RunContext) => Promise<void>;

export interface EventSubscription {
  /** 订阅时已有的、序号大于 after 的事件 */
  replay: AssistantEvent[];
  /** 这一轮在这里已经结束(replay 里有 end) */
  done: boolean;
  unsubscribe(): void;
}

export abstract class AssistantExecutor {
  /** inline:循环在这个进程里;worker:循环在 worker 进程里,这里只排队和读事件 */
  abstract readonly mode: "inline" | "worker";
  /** 开始一轮(排队或立即执行);limit 是全平台同时在跑的上限(worker 形态由 worker 领的时候读设置) */
  abstract start(runId: string, limit: number): void;
  /** 停止一轮:排队中的立即结束,在跑的中断模型调用和工具(停止标记已经由调用方写进库里) */
  abstract cancel(runId: string): void;
  /**
   * 订阅一轮的事件。返回 null:这里没有这一轮的事件来源(进程内形态下别的进程在跑、或早已结束),调用方从库里读状态。
   * worker 形态总是返回订阅(事件表),一轮早已结束、事件已经删掉时 replay 是空的。
   */
  abstract subscribe(runId: string, after: number, listener: (event: AssistantEvent) => void): Promise<EventSubscription | null>;
  /** 这个进程里正在排队或执行的轮次(心跳用;worker 形态的对话接口这边恒为空) */
  abstract liveRunIds(): string[];
}

interface LiveRun {
  events: AssistantEvent[];
  listeners: Set<(event: AssistantEvent) => void>;
  abort: AbortController;
  state: "queued" | "running" | "done";
}

const KEEP_AFTER_END_MS = 5 * 60_000;

export class LocalAssistantExecutor extends AssistantExecutor {
  readonly mode = "inline" as const;
  private readonly runs = new Map<string, LiveRun>();
  private readonly queue: Array<{ runId: string; limit: number }> = [];
  private running = 0;

  constructor(private readonly task: RunTask) {
    super();
  }

  start(runId: string, limit: number): void {
    if (this.runs.has(runId)) return;
    this.runs.set(runId, { events: [], listeners: new Set(), abort: new AbortController(), state: "queued" });
    this.queue.push({ runId, limit });
    this.pump();
  }

  cancel(runId: string): void {
    const live = this.runs.get(runId);
    if (!live || live.state === "done") return;
    live.abort.abort(new Error("已停止"));
    // 排队中的不用等名额:直接执行,执行时看到已停止就收尾
    const i = this.queue.findIndex((q) => q.runId === runId);
    if (i >= 0) {
      this.queue.splice(i, 1);
      this.execute(runId, false);
    }
  }

  async subscribe(runId: string, after: number, listener: (event: AssistantEvent) => void): Promise<EventSubscription | null> {
    const live = this.runs.get(runId);
    if (!live) return null;
    const replay = live.events.filter((e) => e.seq > after);
    const done = live.state === "done";
    if (!done) live.listeners.add(listener);
    return { replay, done, unsubscribe: () => live.listeners.delete(listener) };
  }

  liveRunIds(): string[] {
    return [...this.runs.entries()].filter(([, r]) => r.state !== "done").map(([id]) => id);
  }

  /** 名额够就从队首开始执行;上限按排在队首那一轮发起时的设置 */
  private pump(): void {
    while (this.queue.length && this.running < this.queue[0]!.limit) {
      const next = this.queue.shift()!;
      this.execute(next.runId, true);
    }
  }

  private execute(runId: string, counted: boolean): void {
    const live = this.runs.get(runId);
    if (!live) return;
    live.state = "running";
    if (counted) this.running++;
    const emit = (body: AssistantEventBody) => {
      const event = { ...body, seq: live.events.length + 1 } as AssistantEvent;
      live.events.push(event);
      for (const listener of [...live.listeners]) {
        try { listener(event); } catch (err) { log.warn(`小秘书事件推送失败: ${String(err)}`); }
      }
    };
    void this.task(runId, { signal: live.abort.signal, emit })
      .catch((err) => log.error(`小秘书运行 ${runId} 意外中止: ${err instanceof Error ? err.stack ?? err.message : String(err)}`))
      .finally(() => {
        live.state = "done";
        live.listeners.clear();
        if (counted) this.running--;
        setTimeout(() => this.runs.delete(runId), KEEP_AFTER_END_MS).unref();
        this.pump();
      });
  }
}

/** 一个订阅者:收到通知就读它 last 之后的事件(同一时间只读一次,读的时候又来了通知就再读一遍) */
interface QueueSub {
  runId: string;
  last: number;
  listener: (event: AssistantEvent) => void;
  reading: boolean;
  again: boolean;
  closed: boolean;
}

/** 通知丢了(连接重连之类)时的兜底:每隔这么久把所有订阅者都读一遍 */
const QUEUE_POLL_MS = 1_000;

export interface QueueIo {
  readEvents(runId: string, after: number): Promise<AssistantEvent[]>;
  notify(channel: "runs" | "cancel", runId: string): Promise<void>;
  /** 收事件通知(内容是运行 id);返回时已在收 */
  listenEvents(onRunId: (runId: string) => void): Promise<{ unlisten(): Promise<void> }>;
}

/** worker 形态的对话接口这一头:排队靠运行记录的状态 + 通知,事件从事件表读 */
export class QueueAssistantExecutor extends AssistantExecutor {
  readonly mode = "worker" as const;
  private readonly subs = new Map<string, Set<QueueSub>>();
  private listening: Promise<{ unlisten(): Promise<void> } | null> | null = null;
  private poller: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly io: QueueIo) {
    super();
  }

  start(runId: string): void {
    void this.io.notify("runs", runId);
  }

  cancel(runId: string): void {
    void this.io.notify("cancel", runId);
  }

  liveRunIds(): string[] {
    return [];
  }

  async subscribe(runId: string, after: number, listener: (event: AssistantEvent) => void): Promise<EventSubscription | null> {
    await this.ensureListening();
    // 先登记(读回放期间来的通知记成 again),再读回放
    const sub: QueueSub = { runId, last: after, listener, reading: true, again: false, closed: false };
    const set = this.subs.get(runId) ?? new Set<QueueSub>();
    set.add(sub);
    this.subs.set(runId, set);
    let replay: AssistantEvent[] = [];
    try {
      replay = await this.io.readEvents(runId, after);
    } catch (err) {
      log.warn(`小秘书事件回放没读到: ${String(err)}`, { runId });
    }
    if (replay.length) sub.last = replay.at(-1)!.seq;
    const done = replay.some((e) => e.type === "end");
    const unsubscribe = () => {
      sub.closed = true;
      const s = this.subs.get(runId);
      s?.delete(sub);
      if (s && s.size === 0) this.subs.delete(runId);
    };
    if (done) unsubscribe();
    else {
      // 回放交给调用方之后再接着读(调用方先处理回放,顺序不乱)
      setImmediate(() => {
        sub.reading = false;
        if (sub.again) void this.read(sub);
      });
    }
    return { replay, done, unsubscribe };
  }

  /** 对话接口停机时(Nest 的生命周期钩子) */
  async onModuleDestroy(): Promise<void> {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
    this.subs.clear();
    const handle = await this.listening?.catch(() => null);
    this.listening = null;
    await handle?.unlisten().catch(() => undefined);
  }

  private async ensureListening(): Promise<void> {
    if (!this.listening) {
      this.listening = this.io.listenEvents((runId) => {
        for (const sub of this.subs.get(runId) ?? []) void this.read(sub);
      }).catch((err) => {
        // 收不到通知也能用(定时兜底),下次订阅时再试
        this.listening = null;
        log.warn(`小秘书事件通知没订上,先靠定时读: ${String(err)}`);
        return null;
      });
    }
    if (!this.poller) {
      this.poller = setInterval(() => {
        for (const set of this.subs.values()) for (const sub of set) void this.read(sub);
      }, QUEUE_POLL_MS);
      this.poller.unref();
    }
    await this.listening;
  }

  private async read(sub: QueueSub): Promise<void> {
    if (sub.closed) return;
    if (sub.reading) {
      sub.again = true;
      return;
    }
    sub.reading = true;
    try {
      do {
        sub.again = false;
        const events = await this.io.readEvents(sub.runId, sub.last);
        for (const event of events) {
          if (sub.closed) break;
          sub.last = event.seq;
          try { sub.listener(event); } catch (err) { log.warn(`小秘书事件推送失败: ${String(err)}`); }
          if (event.type === "end") {
            sub.closed = true;
            const s = this.subs.get(sub.runId);
            s?.delete(sub);
            if (s && s.size === 0) this.subs.delete(sub.runId);
          }
        }
      } while (sub.again && !sub.closed);
    } catch (err) {
      log.warn(`小秘书事件没读到(下次再读): ${String(err)}`, { runId: sub.runId });
    } finally {
      sub.reading = false;
    }
  }
}
