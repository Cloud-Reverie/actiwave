/**
 * 执行 drizzle 迁移(用 drizzle-orm 自带 migrator,不依赖 drizzle-kit,
 * 因此生产镜像无需携带 devDependencies)。本地与容器通用。
 */
import { join } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

try {
  process.loadEnvFile?.(join(import.meta.dirname, "..", ".env"));
} catch {
  // 无 .env 时依赖环境变量(容器场景)
}

const url =
  process.env.DATABASE_URL ??
  "postgres://actiwave:actiwave@localhost:5432/actiwave";

const client = postgres(url, { max: 1 });
// 迁移文件随表定义住在 packages/db(单一源);相对路径本地与容器几何一致
await migrate(drizzle(client), {
  migrationsFolder: join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "packages",
    "db",
    "drizzle",
  ),
});
await client.end();
console.log("[migrate] 迁移已应用");
