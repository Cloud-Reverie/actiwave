/**
 * 事件表(第四期,ADR-090):worker 把一轮发给界面的事件按序号写进 c_assistant_events,对话接口从这里读、推给浏览器。
 * - 写:每轮一个 EventWriter。事件先进缓冲,50 毫秒内攒一批写一次;连续的文字片段(text、thinking)合成一条,
 *   序号在写入时按顺序编,接着库里已有的最大序号往下排(让出后重新领到的一轮接着编)。写完发一条
 *   pg_notify('assistant_events', 运行 id),对话接口那边收到就去读。
 * - 读:按序号读某一轮 after 之后的事件。
 * - 一轮结束 10 分钟后删掉它的事件(正文都在消息表里,界面断线太久就从对话详情里读)。
 */
import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { AssistantEvent } from "@actiwave/api";
import { cAssistantEvents } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { log } from "../../common/log";
import type { AssistantEventBody } from "./executor";

export const EVENTS_CHANNEL = "assistant_events";
export const RUNS_CHANNEL = "assistant_runs";
export const CANCEL_CHANNEL = "assistant_cancel";

const FLUSH_MS = 50;
/** 一轮结束多久之后删掉它的事件 */
export const EVENTS_KEEP_MS = 10 * 60_000;

/** 读一轮 after 之后的事件(按序号) */
export async function readEvents(runId: string, after: number): Promise<AssistantEvent[]> {
  const rows = await db.select({ seq: cAssistantEvents.seq, event: cAssistantEvents.event }).from(cAssistantEvents)
    .where(and(eq(cAssistantEvents.runId, runId), gt(cAssistantEvents.seq, after))).orderBy(asc(cAssistantEvents.seq));
  return rows.map((r) => ({ ...(r.event as AssistantEventBody), seq: r.seq }) as AssistantEvent);
}

/** 发一条通知(运行 id 作内容);通知丢了也不要紧,收的那头另有定时的兜底 */
export async function notify(channel: string, runId: string): Promise<void> {
  await db.execute(sql`select pg_notify(${channel}, ${runId})`).catch((err) => log.warn(`小秘书通知 ${channel} 没发出去: ${String(err)}`));
}

/** 直接追加几条事件(不经缓冲):对话接口给还没人领就被停止的一轮补结局用 */
export async function appendEvents(runId: string, bodies: AssistantEventBody[]): Promise<void> {
  if (!bodies.length) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant-events:${runId}`}))`);
    const [row] = await tx.select({ seq: sql<number>`coalesce(max(${cAssistantEvents.seq}), 0)::int` }).from(cAssistantEvents).where(eq(cAssistantEvents.runId, runId));
    let seq = row?.seq ?? 0;
    await tx.insert(cAssistantEvents).values(bodies.map((event) => ({ runId, seq: ++seq, event })));
  });
  await notify(EVENTS_CHANNEL, runId);
}

/** 删掉结束超过 EVENTS_KEEP_MS 的轮次的事件 */
export async function pruneEvents(): Promise<number> {
  const cutoff = new Date(Date.now() - EVENTS_KEEP_MS).toISOString();
  const rows = await db.execute(sql`
    delete from c_assistant_events e using c_assistant_runs r
    where e.run_id = r.id and r.finished_at is not null and r.finished_at < ${cutoff}::timestamptz
    returning 1`);
  return (rows as unknown as unknown[]).length;
}

/** 连续的同类文字片段合成一条 */
export function mergeDeltas(bodies: AssistantEventBody[]): AssistantEventBody[] {
  const out: AssistantEventBody[] = [];
  for (const body of bodies) {
    const prev = out.at(-1);
    if (prev && (body.type === "text" || body.type === "thinking") && prev.type === body.type) {
      out[out.length - 1] = { ...prev, delta: prev.delta + body.delta };
    } else {
      out.push(body);
    }
  }
  return out;
}

/**
 * 一轮的事件写入器(worker 用)。push 不等待;close 把缓冲里剩下的写完。
 * 写库出错只记一笔、丢掉这一批(界面靠消息表和结局兜底),不影响循环。
 */
export class EventWriter {
  private buffer: AssistantEventBody[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private seq: number | null = null;

  constructor(private readonly runId: string) {}

  push(body: AssistantEventBody): void {
    this.buffer.push(body);
    if (body.type === "end") this.flushNow();
    else if (!this.timer) this.timer = setTimeout(() => this.flushNow(), FLUSH_MS);
  }

  /** 写完缓冲里的(包括之前排着的批) */
  async close(): Promise<void> {
    this.flushNow();
    await this.chain;
  }

  private flushNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.buffer;
    this.buffer = [];
    if (batch.length) this.chain = this.chain.then(() => this.write(batch));
  }

  private async write(batch: AssistantEventBody[]): Promise<void> {
    try {
      if (this.seq === null) {
        const [row] = await db.select({ seq: sql<number>`coalesce(max(${cAssistantEvents.seq}), 0)::int` }).from(cAssistantEvents).where(eq(cAssistantEvents.runId, this.runId));
        this.seq = row?.seq ?? 0;
      }
      const merged = mergeDeltas(batch);
      const start = this.seq;
      await db.insert(cAssistantEvents).values(merged.map((event, i) => ({ runId: this.runId, seq: start + i + 1, event })));
      this.seq = start + merged.length;
      await notify(EVENTS_CHANNEL, this.runId);
    } catch (err) {
      // 序号可能和库里对不上了:下一批重新读最大序号
      this.seq = null;
      log.warn(`小秘书事件没写进去(这一批丢掉): ${String(err)}`, { runId: this.runId });
    }
  }
}
