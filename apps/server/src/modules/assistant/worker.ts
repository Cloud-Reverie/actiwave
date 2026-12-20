/**
 * 小秘书的 worker(第四期,ADR-090):同一份 server 代码以 worker 模式启动(dist/worker.js),只跑小秘书的循环。
 *
 * - 启动:心跳先报「启动中」;内容迁移没开放时报「等待开放」、不领活(和 agent 一样,部署切换脚本确认它起来了才开放);开放后报「已开放」。
 * - 领活:收到排队通知、或每 2 秒,在全平台同时在跑的上限之内(后台设置)领走最早排队、还没人领的一轮;
 *   领的时候在运行记录上写自己的实例名。多个 worker 同时领时用一把事务级的咨询锁排队,上限不会被绕过。
 * - 跑:循环和进程内形态是同一个(AssistantRunner);事件写进事件表(EventWriter),对话接口从那里读。
 *   每 10 秒给手上的轮次更新心跳;收到停止通知、或每 2 秒看到库里的停止标记,就打断那一轮。
 * - 停机(部署、重启):不再领新的;手上的轮次在这一步结束后让出(消息和工具结果都已落库),重新排队,
 *   下一个 worker 起来后从那里接着跑,界面上只是多显示一会儿「排队中」。等 40 秒还没让出的(一步特别长,
 *   或者是执行确认卡的动作轮)直接打断,记成「被打断」,用户可以接着跑。
 * - 另外两件随执行位置一起搬过来的事:小秘书发起的配音写回台词(ADR-089),删掉结束超过 10 分钟的轮次的事件。
 */
import { Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from "@nestjs/common";
import { hostname } from "node:os";
import { and, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { readSettings } from "@actiwave/assistant";
import { cAssistantControl, cAssistantRuns } from "@actiwave/db";
import { describeContentGate, waitForContentGate, type ServiceStartState } from "@actiwave/db/content-gate";
import { db, postgresClient } from "../../infra/db/client";
import { env } from "../../config";
import { log } from "../../common/log";
import { collectHostMetrics, collectProcMetrics } from "../monitor/metrics";
import { ActionService } from "./actions";
import { CANCEL_CHANNEL, EventWriter, pruneEvents, RUNS_CHANNEL } from "./event-log";
import { ShutdownAbort, type RunContext } from "./executor";
import { AssistantRunner } from "./runner";

/** 心跳表里的服务名 */
export const WORKER_APP = "assistant";
const CLAIM_POLL_MS = 2_000;
const RUN_HEARTBEAT_MS = 10_000;
const CANCEL_POLL_MS = 2_000;
const VOICE_FOLLOW_MS = 10_000;
const PRUNE_MS = 60_000;
const SERVICE_HEARTBEAT_MS = 30_000;
/** 停机时等手上的轮次让出的时长(编排里的停机宽限期是 60 秒) */
export const DRAIN_MS = 40_000;
/** 打断之后再等它们收尾的时长 */
const ABORT_GRACE_MS = 8_000;

interface Held {
  abort: AbortController;
  done: Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

@Injectable()
export class AssistantWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  /** 停机时等让出的时长(测试改短) */
  static drainMs = DRAIN_MS;
  readonly instance = env.ASSISTANT_WORKER_INSTANCE ?? hostname();
  private readonly held = new Map<string, Held>();
  private draining = false;
  private claiming = false;
  private again = false;
  private state: ServiceStartState = "starting";
  private timers: ReturnType<typeof setInterval>[] = [];
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private listens: Array<{ unlisten(): Promise<void> }> = [];
  /** 测试用:等到开放、订上通知 */
  ready: Promise<void> = Promise.resolve();

  constructor(
    private readonly runner: AssistantRunner,
    private readonly actions: ActionService,
  ) {}

  onApplicationBootstrap(): void {
    this.ready = this.boot().catch((err) => log.error(`小秘书 worker 没起来: ${err instanceof Error ? err.stack ?? err.message : String(err)}`));
  }

  /** 正在执行的轮次(测试和日志用) */
  heldRunIds(): string[] {
    return [...this.held.keys()];
  }

  private async boot(): Promise<void> {
    this.beatTimer = setInterval(() => void this.beat(), SERVICE_HEARTBEAT_MS);
    this.beatTimer.unref();
    await this.beat();
    const opened = await waitForContentGate(postgresClient, {
      onWaiting: async (gate) => {
        log.info(`小秘书 worker 等待开放:${describeContentGate(gate)}`);
        this.state = "waiting";
        await this.beat();
      },
      onError: (err) => log.warn(`小秘书 worker 查内容迁移失败(1 秒后再查): ${String(err)}`),
      stopped: () => this.draining,
    });
    if (!opened) return;
    this.state = "open";
    await this.beat();
    for (const [channel, fn] of [[RUNS_CHANNEL, () => this.kick()], [CANCEL_CHANNEL, (runId: string) => this.cancelHeld(runId)]] as const) {
      try {
        this.listens.push(await postgresClient.listen(channel, fn));
      } catch (err) {
        log.warn(`小秘书 worker 没订上通知 ${channel}(靠定时兜底): ${String(err)}`);
      }
    }
    const every = (ms: number, fn: () => Promise<unknown> | void) => {
      const t = setInterval(() => void Promise.resolve().then(fn).catch((err) => log.warn(`小秘书 worker 定时任务出错: ${String(err)}`)), ms);
      t.unref();
      this.timers.push(t);
    };
    every(CLAIM_POLL_MS, () => this.kick());
    every(RUN_HEARTBEAT_MS, () => this.heartbeatRuns());
    every(CANCEL_POLL_MS, () => this.pollCancels());
    // 小秘书发起的配音生成好之后写回台词(ADR-089)
    every(VOICE_FOLLOW_MS, () => this.actions.media.followVoices());
    every(PRUNE_MS, () => pruneEvents());
    log.info(`小秘书 worker ${this.instance} 已开放,开始领活`);
    this.kick();
  }

  /** 领活:名额够就一轮一轮领,直到没有排队的或名额满了 */
  kick(): void {
    if (this.draining || this.state !== "open") return;
    if (this.claiming) {
      this.again = true;
      return;
    }
    this.claiming = true;
    void (async () => {
      try {
        do {
          this.again = false;
          for (;;) {
            if (this.draining) return;
            const claimed = await this.claim();
            if (!claimed) break;
            this.execute(claimed.id, claimed.cancelRequested);
          }
        } while (this.again && !this.draining);
      } catch (err) {
        log.warn(`小秘书 worker 领活出错(稍后再领): ${String(err)}`);
      } finally {
        this.claiming = false;
      }
    })();
  }

  /** 在全平台的上限之内领最早排队、没人领的一轮 */
  private async claim(): Promise<{ id: string; cancelRequested: boolean } | null> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('assistant:claim'))`);
      const [ctl] = await tx.select({ settings: cAssistantControl.settings }).from(cAssistantControl).where(eq(cAssistantControl.id, "global"));
      const limit = readSettings(ctl?.settings).settings.platformConcurrency;
      const [{ n }] = await tx.select({ n: count() }).from(cAssistantRuns)
        .where(and(isNotNull(cAssistantRuns.worker), inArray(cAssistantRuns.status, ["queued", "running"]))) as [{ n: number }];
      if (n >= limit) return null;
      const rows = await tx.execute(sql`
        update c_assistant_runs set worker = ${this.instance}, heartbeat_at = now()
        where id = (select id from c_assistant_runs where status = 'queued' and worker is null order by created_at limit 1 for update skip locked)
        returning id, cancel_requested`) as unknown as Array<{ id: string; cancel_requested: boolean }>;
      const row = rows[0];
      return row ? { id: row.id, cancelRequested: row.cancel_requested } : null;
    });
  }

  private execute(runId: string, cancelled: boolean): void {
    const abort = new AbortController();
    if (cancelled) abort.abort(new Error("已停止"));
    const writer = new EventWriter(runId);
    const ctx: RunContext = { signal: abort.signal, emit: (event) => writer.push(event), yielding: () => this.draining };
    const done = this.runner.run(runId, ctx)
      .catch((err) => log.error(`小秘书运行 ${runId} 意外中止: ${err instanceof Error ? err.stack ?? err.message : String(err)}`))
      .then(() => writer.close())
      .finally(() => {
        this.held.delete(runId);
        this.kick();
      });
    this.held.set(runId, { abort, done });
  }

  private cancelHeld(runId: string): void {
    this.held.get(runId)?.abort.abort(new Error("已停止"));
  }

  /** 停止标记的兜底(通知丢了的时候) */
  private async pollCancels(): Promise<void> {
    const ids = [...this.held.keys()];
    if (!ids.length) return;
    const rows = await db.select({ id: cAssistantRuns.id }).from(cAssistantRuns)
      .where(and(inArray(cAssistantRuns.id, ids), eq(cAssistantRuns.cancelRequested, true)));
    for (const r of rows) this.cancelHeld(r.id);
  }

  private async heartbeatRuns(): Promise<void> {
    const ids = [...this.held.keys()];
    if (!ids.length) return;
    await db.update(cAssistantRuns).set({ heartbeatAt: new Date() })
      .where(and(inArray(cAssistantRuns.id, ids), inArray(cAssistantRuns.status, ["queued", "running", "waiting"])));
  }

  /** 服务心跳(service_heartbeats,一实例一行;监控页和部署切换脚本读它) */
  private async beat(): Promise<void> {
    try {
      const host = await collectHostMetrics();
      const proc = collectProcMetrics();
      await db.execute(sql`
        insert into service_heartbeats (id, app, instance, host, proc, state)
        values (gen_random_uuid(), ${WORKER_APP}, ${this.instance}, ${JSON.stringify(host)}::jsonb, ${JSON.stringify(proc)}::jsonb, ${this.state})
        on conflict (app, instance) do update
        set host = excluded.host, proc = excluded.proc, state = excluded.state, seen_at = now(), updated_at = now()`);
    } catch (err) {
      log.warn(`小秘书 worker 心跳失败(下次再跳): ${String(err)}`);
    }
  }

  /** 停机:不再领;手上的在这一步结束后让出,等不及的打断 */
  async beforeApplicationShutdown(): Promise<void> {
    this.draining = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    // 停止和心跳在等让出期间还要用
    const keep = [setInterval(() => void this.heartbeatRuns().catch(() => undefined), RUN_HEARTBEAT_MS), setInterval(() => void this.pollCancels().catch(() => undefined), CANCEL_POLL_MS)];
    try {
      const all = () => Promise.all([...this.held.values()].map((h) => h.done)).then(() => true);
      if (this.held.size) {
        log.info(`小秘书 worker 停机:等 ${this.held.size} 轮在这一步结束后让出`);
        const drained = await Promise.race([all(), sleep(AssistantWorker.drainMs).then(() => false)]);
        if (!drained) {
          log.warn(`小秘书 worker 停机:还有 ${this.held.size} 轮没让出,打断它们(可以接着跑)`);
          for (const h of this.held.values()) h.abort.abort(new ShutdownAbort());
          await Promise.race([all(), sleep(ABORT_GRACE_MS)]);
        }
      }
    } finally {
      for (const t of keep) clearInterval(t);
      if (this.beatTimer) clearInterval(this.beatTimer);
      for (const l of this.listens) await l.unlisten().catch(() => undefined);
      this.listens = [];
    }
  }
}
