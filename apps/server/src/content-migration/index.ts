/**
 * 内容迁移的运行器(ADR-079)。迁移脚本 scripts/migrate.mjs(--content)、scripts/content-migrate.mjs(部署切换用)
 * 和测试建库共用。
 *
 * 内容迁移改的是 JSON 内容的形状(分镜、源快照、发布包),SQL 迁移管不到;它和 SQL 迁移分开跑:
 * 生产上 SQL 迁移在停服之前跑(只增不删),内容迁移由部署切换脚本在旧服务停掉之后跑,
 * 待跑的全部放进一个事务,同一个事务里写完成记录。开放标记由切换脚本确认新服务正常后另写;
 * 开发、测试和手动部署用 --content 时一次做完。
 */
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type * as Postgres from "postgres";
import { GENERATION_IN_FLIGHT } from "@actiwave/db/jobs";
import {
  CONTENT_MIGRATIONS_TABLE,
  KNOWN_CONTENT_MIGRATIONS,
  contentGateOf,
  contentMigrationsTableExists,
  describeContentGate,
  readContentMigrations,
  type ContentGate,
} from "@actiwave/db/content-gate";
import { migrateStoryboardRework, type MigrationTx, type StepReport } from "./storyboard-rework";
import { migrateBillingLayers } from "./billing-layers";

export type { StepReport } from "./storyboard-rework";

export interface ContentMigration {
  /** 完成记录里的 id;和 KNOWN_CONTENT_MIGRATIONS 一一对应、顺序相同 */
  id: string;
  /** 一句话说明(日志用) */
  summary: string;
  run(tx: MigrationTx, opts: { write: boolean }): Promise<StepReport>;
}

/** 这一版代码的内容迁移实现,按先后排 */
export const CONTENT_MIGRATIONS: readonly ContentMigration[] = [
  {
    id: "2026-12-storyboard-rework",
    summary: "分镜改版首批上线:分镜补 id 并严格校验、存内容的列改名、源快照升到第 2 版、发布包去掉视频提示词",
    run: migrateStoryboardRework,
  },
  {
    id: "2026-12-billing-layers",
    summary: "计费改造:渠道与模型搬到新表、作品里的模型选择改存模型标识、路由和提示词覆盖搬进技能设置、旧账搬进账本、旧限额换成套餐与额度池",
    run: migrateBillingLayers,
  },
];

export class ContentMigrationError extends Error {
  constructor(
    message: string,
    readonly failures: string[] = [],
  ) {
    super(message);
    this.name = "ContentMigrationError";
  }
}

export interface MigrationLog {
  (line: string): void;
}

const quiet: MigrationLog = () => {};

/** 读闸门;完成记录表不存在时说明 SQL 迁移还没跑到建表那一条 */
export async function contentGate(sql: Postgres.Sql): Promise<ContentGate> {
  return contentGateOf(await readContentMigrations(sql));
}

function implementationsOf(ids: readonly string[]): ContentMigration[] {
  return ids.map((id) => {
    const found = CONTENT_MIGRATIONS.find((m) => m.id === id);
    if (!found) throw new ContentMigrationError(`内容迁移「${id}」在代码里没有实现(KNOWN_CONTENT_MIGRATIONS 和 CONTENT_MIGRATIONS 对不上)`);
    return found;
  });
}

/** 待跑的内容迁移;库里有不认识的已完成迁移时报错(库比代码新) */
async function pendingMigrations(sql: Postgres.Sql | MigrationTx): Promise<ContentMigration[]> {
  const gate = contentGateOf(await readContentMigrations(sql));
  if (gate.state === "unknown") throw new ContentMigrationError(describeContentGate(gate));
  return gate.state === "pending" ? implementationsOf(gate.ids) : [];
}

/** 用时(秒,两位小数):副本试跑记下迁移要多久,健康检查的宽限和停服时长按它定 */
const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(2);

function logReport(log: MigrationLog, id: string, report: StepReport): void {
  for (const [rule, n] of Object.entries(report.counts)) log(`  [${id}] ${rule}:${n}`);
  for (const n of report.notes ?? []) log(`  [${id}] ${n}`);
  for (const f of report.failures) log(`  [${id}] 失败:${f}`);
}

/**
 * 只读试转:待跑的每一条在一个只读事务里读出数据、在内存里转换并严格校验,不写库、不改名、不拿锁以外的东西。
 * 停服之前由切换脚本调用;旧服务这时还在读写,只读事务不挡它们。
 * 有几条同时待跑时,每条都按库的现状试转(后一条看不到前一条的结果);这种情况一次上线只发一条更稳。
 */
export async function dryRunContentMigrations(
  sql: Postgres.Sql,
  log: MigrationLog = quiet,
): Promise<{ ok: boolean; ids: string[]; failures: string[] }> {
  if (!(await contentMigrationsTableExists(sql))) {
    throw new ContentMigrationError(`完成记录表 ${CONTENT_MIGRATIONS_TABLE} 不存在:先跑 SQL 迁移`);
  }
  const pending = await pendingMigrations(sql);
  if (!pending.length) {
    log("没有待跑的内容迁移");
    return { ok: true, ids: [], failures: [] };
  }
  const failures: string[] = [];
  for (const m of pending) {
    log(`试转「${m.id}」:${m.summary}`);
    const started = Date.now();
    const report = await sql.begin("read only", (tx) => m.run(tx, { write: false }));
    logReport(log, m.id, report);
    log(`  [${m.id}] 用时 ${seconds(started)} 秒`);
    failures.push(...report.failures.map((f) => `[${m.id}] ${f}`));
  }
  return { ok: failures.length === 0, ids: pending.map((m) => m.id), failures };
}

/**
 * 正式迁移:待跑的全部放进一个事务,逐条转换、写回、全量严格校验,同一个事务里写完成记录(open=true 时连开放标记一起写)。
 * 有一条失败就整体回滚、抛错,库保持原样。用咨询锁串行,两处同时调用时后到的等前一个提交后发现已经做完。
 * 生产上只由切换脚本在旧服务停掉之后调用(不带 open);它和旧服务同时运行会改掉旧服务正在读的列。
 */
export async function runContentMigrations(
  sql: Postgres.Sql,
  opts: { open: boolean; log?: MigrationLog },
): Promise<{ ran: string[] }> {
  const log = opts.log ?? quiet;
  if (!(await contentMigrationsTableExists(sql))) {
    throw new ContentMigrationError(`完成记录表 ${CONTENT_MIGRATIONS_TABLE} 不存在:先跑 SQL 迁移`);
  }
  const ran = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${CONTENT_MIGRATIONS_TABLE}))`;
    const pending = await pendingMigrations(tx);
    const failures: string[] = [];
    for (const m of pending) {
      log(`迁移「${m.id}」:${m.summary}`);
      const started = Date.now();
      const report = await m.run(tx, { write: true });
      logReport(log, m.id, report);
      log(`  [${m.id}] 用时 ${seconds(started)} 秒(转换、写回、全量校验)`);
      failures.push(...report.failures.map((f) => `[${m.id}] ${f}`));
      if (failures.length) break;
      // 时间用库里的 now():drizzle 包过的连接不再序列化 JS 日期
      await tx`insert into ${tx(CONTENT_MIGRATIONS_TABLE)} (id, opened_at) values (${m.id}, case when ${opts.open} then now() end)`;
    }
    if (failures.length) throw new ContentMigrationError("内容迁移没有通过,整个事务已回滚,库保持原样", failures);
    return pending.map((m) => m.id);
  });
  if (opts.open) await openContentMigrations(sql);
  return { ran };
}

/** 写开放标记:已完成、还没开放的都标上。返回这次标上的 id */
export async function openContentMigrations(sql: Postgres.Sql): Promise<string[]> {
  const gate = await contentGate(sql);
  if (gate.state === "unknown" || gate.state === "pending") throw new ContentMigrationError(`不能开放:${describeContentGate(gate)}`);
  const rows = await sql<{ id: string }[]>`
    update ${sql(CONTENT_MIGRATIONS_TABLE)} set opened_at = now() where opened_at is null returning id`;
  return rows.map((r) => r.id);
}

/**
 * SQL 迁移记录的行数是否等于迁移日志的条数,且日志里每一条的时间戳都有对应的记录(P-42:时间戳比前一条小的迁移会被静默跳过)。
 * 停服之前由切换脚本调用;对不上说明有 SQL 迁移被跳过了。
 */
export async function checkMigrationJournal(
  sql: Postgres.Sql,
  journalPath: string,
): Promise<{ ok: boolean; applied: number; expected: number; missing: string[] }> {
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ tag: string; when: number }> };
  const [present] = await sql<{ present: boolean }[]>`select to_regclass('drizzle.__drizzle_migrations') is not null as present`;
  const rows = present?.present
    ? await sql<{ created_at: string | number }[]>`select created_at from drizzle.__drizzle_migrations`
    : [];
  const appliedAt = new Set(rows.map((r) => Number(r.created_at)));
  const missing = journal.entries.filter((e) => !appliedAt.has(e.when)).map((e) => e.tag);
  return { ok: rows.length === journal.entries.length && missing.length === 0, applied: rows.length, expected: journal.entries.length, missing };
}

/** 在途的生成执行(还需要 worker 推进的,和恢复扫描、运维文档的查询同一组状态),P-87 */
export async function countGenerationsInFlight(sql: Postgres.Sql): Promise<number> {
  const [present] = await sql<{ present: boolean }[]>`select to_regclass('public.c_generation_executions') is not null as present`;
  if (!present?.present) return 0;
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from c_generation_executions where status in ${sql([...GENERATION_IN_FLIGHT])}`;
  return row?.n ?? 0;
}

/**
 * 等在途的生成跑完(停服之前、停掉 server 之后各等一次)。每 everyMs 查一次,超过 limitMs 还有就返回 false。
 * 等待时每 30 秒说一句,免得跟日志的 SSH 连接长时间没有输出被断开。
 */
export async function waitForGenerationsInFlight(
  sql: Postgres.Sql,
  opts: { limitMs: number; everyMs?: number; log?: MigrationLog },
): Promise<boolean> {
  const every = opts.everyMs ?? 5_000;
  const deadline = Date.now() + opts.limitMs;
  let lastSaid = 0;
  for (;;) {
    const n = await countGenerationsInFlight(sql);
    if (n === 0) {
      opts.log?.("没有在途的生成");
      return true;
    }
    if (Date.now() >= deadline) {
      opts.log?.(`还有 ${n} 个在途的生成,等到上限也没结束`);
      return false;
    }
    if (Date.now() - lastSaid >= 30_000) {
      opts.log?.(`还有 ${n} 个在途的生成,接着等`);
      lastSaid = Date.now();
    }
    await delay(Math.min(every, Math.max(0, deadline - Date.now())));
  }
}

/** 代码里的实现和 KNOWN_CONTENT_MIGRATIONS 是否一一对应(单测和启动自检用) */
export function implementationsMatchKnownList(): boolean {
  return CONTENT_MIGRATIONS.length === KNOWN_CONTENT_MIGRATIONS.length && CONTENT_MIGRATIONS.every((m, i) => m.id === KNOWN_CONTENT_MIGRATIONS[i]);
}
