/**
 * 运行执行器(ADR-086)。对话接口和循环之间只经数据库和这个接口往来:发起、停止、订阅事件,不共用别的进程内状态。
 * 第零期到第三期用进程内的实现(LocalAssistantExecutor);第四期换成 worker 进程,事件缓冲换成事件表,接口不变。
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
  /** 开始一轮(排队或立即执行);limit 是全平台同时在跑的上限 */
  abstract start(runId: string, limit: number): void;
  /** 停止一轮:排队中的立即结束,在跑的中断模型调用和工具 */
  abstract cancel(runId: string): void;
  /** 订阅一轮的事件;这里没有这一轮的缓冲(别的进程在跑、或早已结束)时返回 null,调用方从库里读 */
  abstract subscribe(runId: string, after: number, listener: (event: AssistantEvent) => void): EventSubscription | null;
  /** 这里正在排队或执行的轮次(心跳用) */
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

  subscribe(runId: string, after: number, listener: (event: AssistantEvent) => void): EventSubscription | null {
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
