/**
 * 内容迁移的开放闸门(ADR-079):server、agent、导出服务、迁移脚本和 seed 共用的判断。
 *
 * 完成记录表 content_migrations(表名和含义随服务器上部署脚本的那次重装定下,之后不改)里一行 = 一次已经提交的内容迁移;
 * opened_at 是开放标记。这一版代码认识的内容迁移列在 KNOWN_CONTENT_MIGRATIONS。四种情况:
 *  - pending:有认识的迁移还没跑(表还不存在也算:首批上线之前的库就是这样)
 *  - unknown:库里有这版代码不认识的已完成迁移(库比代码新,比如把旧版本部署到了转过的库上)
 *  - sealed:都跑过了,但还没写开放标记(切换脚本确认三个服务正常之后才写)
 *  - open:都跑过并已开放
 * 只有 open 时 server 接请求、agent 和导出服务领任务;其余情况都不接、不领,也不退出(退出会被重启策略反复拉起)。
 * 只读,不拿锁;表在不在用一条明确的查询判断,不从报错文字里推断,查询出错原样抛出。
 */

/** 完成记录表的名字(随重装定下,不改) */
export const CONTENT_MIGRATIONS_TABLE = "content_migrations";

/**
 * 这一版代码认识的内容迁移,按先后排;实现在 apps/server/src/content-migration/。
 * 首批上线之前,首批那一条可以随各期加步骤(生产上还没跑过);上线之后改内容形状就在末尾另加一条。
 * 部署前的检查脚本(bash,在同步源码之前读上传的源码)按下面两行标记之间的文字取这份列表:
 * 每行一个用双引号括起的 id,只能用小写字母、数字和连字符;格式由单测锁住,改格式要一起改检查脚本。
 */
export const KNOWN_CONTENT_MIGRATIONS: readonly string[] = [
  // known-content-migrations:start
  "2026-12-storyboard-rework",
  "2026-12-billing-layers",
  // known-content-migrations:end
];

export type ContentGate =
  | { state: "open" }
  | { state: "pending"; ids: string[] }
  | { state: "unknown"; ids: string[] }
  | { state: "sealed"; ids: string[] };

/** postgres.js 的连接(sql)或 drizzle 的 db.$client:只用到 unsafe(不带参数) */
export interface GateSqlClient {
  unsafe(query: string): PromiseLike<unknown>;
}

const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? (r as Array<Record<string, unknown>>) : []);

/** 完成记录表在不在(明确问这张表,不靠报错) */
export async function contentMigrationsTableExists(client: GateSqlClient): Promise<boolean> {
  const [row] = rowsOf(await client.unsafe(`select to_regclass('public.${CONTENT_MIGRATIONS_TABLE}') is not null as present`));
  return row?.present === true;
}

/** 读完成记录:{ id, opened } 列表;表不存在时为空 */
export async function readContentMigrations(client: GateSqlClient): Promise<Array<{ id: string; opened: boolean }>> {
  if (!(await contentMigrationsTableExists(client))) return [];
  return rowsOf(await client.unsafe(`select id, opened_at is not null as opened from ${CONTENT_MIGRATIONS_TABLE} order by completed_at, id`)).map((r) => ({
    id: String(r.id),
    opened: r.opened === true,
  }));
}

/** 按完成记录和这版代码认识的迁移,算出闸门状态(纯函数,单测用) */
export function contentGateOf(records: ReadonlyArray<{ id: string; opened: boolean }>, known: readonly string[] = KNOWN_CONTENT_MIGRATIONS): ContentGate {
  const done = new Set(records.map((r) => r.id));
  const unknown = records.filter((r) => !known.includes(r.id)).map((r) => r.id);
  if (unknown.length) return { state: "unknown", ids: unknown };
  const pending = known.filter((id) => !done.has(id));
  if (pending.length) return { state: "pending", ids: pending };
  const unopened = records.filter((r) => !r.opened).map((r) => r.id);
  if (unopened.length) return { state: "sealed", ids: unopened };
  return { state: "open" };
}

export async function readContentGate(client: GateSqlClient, known: readonly string[] = KNOWN_CONTENT_MIGRATIONS): Promise<ContentGate> {
  return contentGateOf(await readContentMigrations(client), known);
}

/** 给日志和报错用的一句话 */
export function describeContentGate(gate: ContentGate): string {
  switch (gate.state) {
    case "open":
      return "内容迁移都已完成并开放";
    case "pending":
      return `有内容迁移还没跑(${gate.ids.join("、")}):先由部署脚本的切换步骤运行它,或者在开发环境用 db:migrate(带 --content)`;
    case "unknown":
      return `库里有这版代码不认识的已完成内容迁移(${gate.ids.join("、")}):库比代码新,不要把旧版本放到转过的库上`;
    case "sealed":
      return `内容迁移已完成但还没开放(${gate.ids.join("、")}):等切换脚本确认服务正常后写开放标记`;
  }
}

/** 心跳里的启动状态(service_heartbeats.state) */
export type ServiceStartState = "starting" | "waiting" | "open";

/**
 * agent 和导出服务用:每秒查一次闸门,开放了才返回;onWaiting 在第一次看到「还没开放」时调用一次(写心跳「等待开放」)。
 * 查询出错只记一笔、下一秒再查(数据库暂时连不上时不退出)。stopped() 为真时放弃等待并返回 false(收到退出信号)。
 */
export async function waitForContentGate(
  client: GateSqlClient,
  opts: { onWaiting?: (gate: ContentGate) => void | Promise<void>; onError?: (error: unknown) => void; stopped?: () => boolean; intervalMs?: number },
): Promise<boolean> {
  let announced = false;
  for (;;) {
    if (opts.stopped?.()) return false;
    try {
      const gate = await readContentGate(client);
      if (gate.state === "open") return true;
      if (!announced) {
        announced = true;
        await opts.onWaiting?.(gate);
      }
    } catch (error) {
      opts.onError?.(error);
    }
    await new Promise((resolve) => setTimeout(resolve, opts.intervalMs ?? 1000));
  }
}
