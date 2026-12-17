/**
 * 执行 drizzle 迁移(用 drizzle-orm 自带 migrator,不依赖 drizzle-kit,
 * 因此生产镜像无需携带 devDependencies)。本地与容器通用。
 *
 * 内容迁移(ADR-079)和 SQL 迁移分开跑,所以这个脚本按参数分三种用法:
 *   (不带参数)   只在内容迁移都已完成并开放时执行 SQL 迁移,否则报错、什么都不动。
 *                服务器上旧版的部署脚本就是这样调用的:脚本没重装就上线,在这里停下(旧服务还没停)。
 *   --sql-only   只跑 SQL 迁移;待跑的内容迁移留给部署切换脚本在停服之后运行(重装后的部署脚本用)。
 *   --content    SQL 迁移之后接着跑待跑的内容迁移并写开放标记(开发、测试、本地全栈、手动部署;
 *                pnpm --filter @actiwave/server db:migrate 就是它)。要先 build(读 dist/)。
 * 库里有这版代码不认识的已完成内容迁移(库比代码新)时,三种用法都拒绝。
 */
import { join } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { describeContentGate, readContentGate } from "@actiwave/db/content-gate";

try {
  process.loadEnvFile?.(join(import.meta.dirname, "..", ".env"));
} catch {
  // 无 .env 时依赖环境变量(容器场景)
}

const MODES = { "": "default", "--sql-only": "sql-only", "--content": "content" };
const args = process.argv.slice(2);
const mode = args.length <= 1 ? MODES[args[0] ?? ""] : undefined;
if (!mode) {
  console.error(`[migrate] 不认识的参数:${args.join(" ")}。用法:migrate.mjs [--sql-only | --content]`);
  process.exit(2);
}

const url =
  process.env.DATABASE_URL ??
  "postgres://actiwave:actiwave@localhost:5432/actiwave";

/** 内容迁移的实现在 server 的编译产物里(含 dsl 校验);只有 --content 用到 */
async function loadContentMigration() {
  try {
    const mod = await import("../dist/content-migration/index.js");
    return mod.default ?? mod;
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") {
      throw new Error("找不到 server 的编译产物(dist/content-migration):先 pnpm build 再跑 --content");
    }
    throw error;
  }
}

const client = postgres(url, { max: 1 });
try {
  const before = await readContentGate(client);
  if (before.state === "unknown") throw new Error(describeContentGate(before));
  if (mode === "default" && before.state !== "open") {
    throw new Error(
      `${describeContentGate(before)}。不带参数时只在内容迁移都已完成并开放时执行,这次什么都没动。` +
        "开发环境用 pnpm --filter @actiwave/server db:migrate;生产上这一步由重装后的部署脚本带参数调用," +
        "服务器上的部署脚本还是旧版时,先按运维文档重装它再 Deploy",
    );
  }
  const contentMigration = mode === "content" ? await loadContentMigration() : null;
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
  console.log("[migrate] SQL 迁移已应用");
  if (contentMigration) {
    const { ran } = await contentMigration.runContentMigrations(client, {
      open: true,
      log: (line) => console.log(`[migrate] ${line}`),
    });
    console.log(ran.length ? `[migrate] 内容迁移已完成并开放:${ran.join("、")}` : "[migrate] 没有待跑的内容迁移");
  }
  const after = await readContentGate(client);
  if (after.state !== "open") console.log(`[migrate] ${describeContentGate(after)}`);
} catch (error) {
  console.error(`[migrate] 失败:${error instanceof Error ? error.message : String(error)}`);
  for (const f of error?.failures ?? []) console.error(`[migrate]   ${f}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
