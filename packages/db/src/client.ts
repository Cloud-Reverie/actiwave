/**
 * drizzle client 工厂(server/agent 共用):postgres-js 驱动 + 全量 schema。
 * 单独子路径 `@actiwave/db/node` 导出:postgres 驱动只在服务端进程引,
 * api/web 走主入口(纯 schema)不受牵连;只提供 ESM 条件(postgres 的 exports 无
 * require 条件,CJS 侧有解析形态坑,见 apps/server/src/infra/db/client.ts 注释)。
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type ActiwaveDb = ReturnType<typeof createDb>;

/** max = 连接池上限;agent 默认小池(任务消费不需要大并发)。返回类型自 drizzle 推断,别名倒挂引用 */
export function createDb(connectionString: string, max = 10) {
  return drizzle(postgres(connectionString, { max }), { schema });
}
