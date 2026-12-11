/**
 * 游玩埋点的聚合与清理(ADR-062)。纯数据库函数,agent 定时调用。
 * - 聚合只算已结束的整天(UTC),每次重算最近 ROLLUP_DAYS 天:先删后插、同一事务,重复执行结果相同,
 *   漏跑几次也能补上(原始事件保留期远长于重算窗口)。
 * - 原始事件超过 PLAY_EVENT_RETENTION_DAYS 天删除,聚合表长期保留。
 * - 事务级 advisory lock 防止多个进程同时重算。
 */
import { sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';

export const PLAY_EVENT_RETENTION_DAYS = 30;
export const PLAY_ROLLUP_DAYS = 3;
export const PLAY_ROLLUP_INTERVAL_MS = 60 * 60 * 1000;
/** advisory lock 键(任意固定数,只要全库唯一) */
const ROLLUP_LOCK = 620_062;

type Db = Pick<ActiwaveDb, 'transaction'>;

/** 重算 [today - days, today) 的日聚合,today 为 UTC 当天(测试可传入) */
export async function rollupPlayEvents(db: Db, opts: { now?: Date; days?: number } = {}): Promise<void> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? PLAY_ROLLUP_DAYS;
  const today = now.toISOString().slice(0, 10);
  await db.transaction(async (tx) => {
    const [lock] = (await tx.execute(sql`select pg_try_advisory_xact_lock(${ROLLUP_LOCK}) as locked`)) as unknown as { locked: boolean }[];
    if (!lock?.locked) return;
    await tx.execute(sql`
      delete from c_play_daily
      where day >= (${today}::date - ${days}::int) and day < ${today}::date`);
    await tx.execute(sql`
      insert into c_play_daily (day, project_id, version, type, key, platform, lang, events, sessions, ms_sum, ms_count)
      select (created_at at time zone 'UTC')::date, project_id, version, type, key, platform, lang,
             count(*)::int, count(distinct session)::int, coalesce(sum(ms), 0)::bigint, count(ms)::int
      from c_play_events
      where created_at >= (${today}::date - ${days}::int)::timestamp at time zone 'UTC'
        and created_at < ${today}::date::timestamp at time zone 'UTC'
      group by 1, 2, 3, 4, 5, 6, 7`);
  });
}

/** 删除超过保留期的原始事件,返回删除条数 */
export async function purgePlayEvents(db: Pick<ActiwaveDb, 'execute'>, opts: { now?: Date; retentionDays?: number } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.retentionDays ?? PLAY_EVENT_RETENTION_DAYS) * 86_400_000);
  const r = await db.execute(sql`delete from c_play_events where created_at < ${cutoff.toISOString()}::timestamptz`);
  return (r as unknown as { count?: number }).count ?? 0;
}
