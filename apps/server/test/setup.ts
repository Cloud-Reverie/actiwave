/**
 * 测试环境(vitest setupFiles):在加载任何 src 模块(它们 import config.ts 读 env)之前
 * 指向独立的 actiwave_test 库;每 worker 首次运行时重建库 + 迁移 + 种角色。
 */
import { join } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { roles } from "@actiwave/db";

process.env.DATABASE_URL = "postgres://actiwave:actiwave@localhost:5432/actiwave_test";
process.env.JWT_SECRET = "test-secret";
process.env.NODE_ENV = "test";

declare global {
  // eslint-disable-next-line no-var
  var __actiwaveTestDbReady: boolean | undefined;
}

async function prepareTestDb(): Promise<void> {
  const admin = postgres("postgres://actiwave:actiwave@localhost:5432/postgres", {
    max: 1,
  });
  await admin`DROP DATABASE IF EXISTS actiwave_test WITH (FORCE)`;
  await admin`CREATE DATABASE actiwave_test`;
  await admin.end();

  const client = postgres(process.env.DATABASE_URL, { max: 1 });
  const db = drizzle(client);
  await migrate(db, {
    migrationsFolder: join(import.meta.dirname, "..", "..", "..", "packages", "db", "drizzle"),
  });

  // 种角色(register 依赖 roles 表有 user;become-creator 依赖 creator;系统角色标记 is_system)
  for (const def of [
    { key: "user", name: "普通用户" },
    { key: "creator", name: "创作者" },
    { key: "admin", name: "管理员" },
  ]) {
    await db.insert(roles).values({ ...def, isSystem: true }).onConflictDoNothing();
  }
  await client.end();

  globalThis.__actiwaveTestDbReady = true;
}

if (!globalThis.__actiwaveTestDbReady) {
  await prepareTestDb();
}
