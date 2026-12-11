import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { Injectable } from "@nestjs/common";
import { cPlayEvents, cProjects } from "@actiwave/db";
import type { PlayEventBatch } from "@actiwave/api";
import { db } from "../../infra/db/client";

/** 每个来源每分钟至多上报这么多次(播放页 10 秒或 20 条才发一次,正常远低于此;同一出口 IP 下多人也够) */
export const PLAY_EVENTS_RATE_PER_MIN = 120;
/** 请求体上限(20 条事件 × 短参数,正常 2 KB 以内) */
export const PLAY_EVENTS_MAX_BYTES = 8 * 1024;
/** 作品是否已发布的内存缓存时长:下线后至多这么久还会收事件 */
const PUBLISHED_TTL_MS = 60_000;
const MAP_LIMIT = 20_000;

/**
 * 游玩埋点接收(ADR-062)。匿名:不记账号、IP、设备指纹。
 * - 限频按来源 IP 的摘要在进程内存里计数(固定一分钟窗口),不落库、不进日志。
 * - 不属于已发布作品或已发布版本的事件静默丢弃(仍回 204,不向调用方透露作品状态)。
 * - 多实例部署时限频按实例各自计数,上限相应放大;当前 server 单实例。
 */
@Injectable()
export class PlayEventsService {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private readonly published = new Map<string, { until: number; maxVersion: number }>();

  /** 来源限频;true = 放行 */
  allow(ip: string, now = Date.now()): boolean {
    const source = createHash("sha256").update(ip).digest("base64url").slice(0, 16);
    const cur = this.windows.get(source);
    if (!cur || now - cur.start >= 60_000) {
      if (this.windows.size >= MAP_LIMIT) this.prune(now);
      this.windows.set(source, { start: now, count: 1 });
      return true;
    }
    cur.count += 1;
    return cur.count <= PLAY_EVENTS_RATE_PER_MIN;
  }

  private prune(now: number) {
    for (const [k, v] of this.windows) if (now - v.start >= 60_000) this.windows.delete(k);
    if (this.windows.size >= MAP_LIMIT) this.windows.clear();
  }

  /** 公开且已发布的作品的最新发布版本;不可见时为 0 */
  private async publishedVersion(projectId: string, now: number): Promise<number> {
    const hit = this.published.get(projectId);
    if (hit && hit.until > now) return hit.maxVersion;
    const [row] = await db
      .select({ status: cProjects.status, visibility: cProjects.visibility, publishedVersion: cProjects.publishedVersion })
      .from(cProjects)
      .where(eq(cProjects.id, projectId));
    const maxVersion = row && row.status === "published" && row.visibility !== "private" ? row.publishedVersion : 0;
    if (this.published.size >= MAP_LIMIT) this.published.clear();
    this.published.set(projectId, { until: now + PUBLISHED_TTL_MS, maxVersion });
    return maxVersion;
  }

  /** 写入一批事件;返回写入条数(丢弃时为 0) */
  async ingest(projectId: string, batch: PlayEventBatch, now = Date.now()): Promise<number> {
    const max = await this.publishedVersion(projectId, now);
    if (batch.version > max) return 0;
    const rows = batch.events.map((e) => ({
      projectId,
      version: batch.version,
      type: e.type,
      key: e.key ?? "",
      ms: e.ms ?? null,
      platform: batch.platform,
      lang: e.lang ?? "",
      session: batch.session,
    }));
    await db.insert(cPlayEvents).values(rows);
    return rows.length;
  }

  /** 测试用:清空内存里的限频与发布状态缓存 */
  resetForTest(): void {
    this.windows.clear();
    this.published.clear();
  }
}
