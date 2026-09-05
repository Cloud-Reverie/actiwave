import { drizzle } from "drizzle-orm/postgres-js";
import * as postgresModule from "postgres";
import * as schema from "@actiwave/db";
import { env } from "../../config";

// postgres 包的 exports 无 require 条件:Node ≤23.2 的 require() 经 import 条件拿到 ESM
// 命名空间(带 default);Node 23.3+/22.13+ 只认 default 条件,拿到裸 CJS 函数。
// 此处兼容两种解析形态(编译产物按 .default 取值,前者命中、后者回落)。
type PostgresFactory = typeof postgresModule.default;
const postgres: PostgresFactory =
  (postgresModule as { default?: PostgresFactory }).default ??
  (postgresModule as unknown as PostgresFactory);

export const postgresClient = postgres(env.DATABASE_URL, {
  max: 10,
});

export const db = drizzle(postgresClient, { schema });
