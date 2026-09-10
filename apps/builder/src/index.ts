/**
 * apps/builder 入口:构建域 worker(ADR-034)。
 * 与 agent(AI 生成域)分治——本进程跑产物构建(mac app 打包/将来 Steam 上传/
 * 平台构建),必须在构建机上运行(macos-app job 需要 macOS + Xcode + Flutter)。
 * 纯常驻进程,无 HTTP 面;通信只走队列(入队方 server)+ 共享 DB(状态回写),
 * 禁止与 server 互调 REST。
 *
 * env:DATABASE_URL 必填;STORAGE_DIR 可选(默认 monorepo 根 var/storage,与 server 同机共享)。
 */
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createDb } from "@actiwave/db/node";
import { createQueue } from "@actiwave/queue";
import { createStorage } from "@actiwave/storage";
import { registerExportMacApp } from "./jobs/export-macos-app";

// dev 兜底:本地共享 .env 放 apps/server/.env(DATABASE_URL 一处配置);
// 生产构建机由环境注入,无文件,catch 跳过。
try {
  process.loadEnvFile?.(join(import.meta.dirname, "..", "..", "server", ".env"));
} catch {
  // 无 .env(生产/CI):依赖进程环境变量
}

function requiredEnv(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`缺少环境变量 ${key}`);
  return v;
}

const connectionString = requiredEnv("DATABASE_URL");
const storage = createStorage(process.env);
const db = createDb(connectionString, 5); // 小池:worker 逐条消费
const queue = createQueue(connectionString);

await queue.start();
await registerExportMacApp({ db, queue, storage });
console.log(`[builder] workers 就绪:export.macos-app · storage=${storage.name}`);
// flutter 是 macos-app job 的硬依赖;缺失不阻止启动(其他 job 不需要),job 内给出中文失败
const hasFlutter = await new Promise<boolean>((resolve) => {
  const p = spawn("zsh", ["-ic", "command -v flutter >/dev/null"], { stdio: "ignore" });
  p.on("error", () => resolve(false));
  p.on("exit", (code) => resolve(code === 0));
});
if (!hasFlutter) {
  console.warn("[builder] ⚠️ PATH 中未找到可用的 flutter:export.macos-app 任务将失败(本机仅限非构建 job)");
}

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[builder] ${signal} → 优雅退出(等待在途任务,至多 30s)…`);
  try {
    await queue.stop();
  } finally {
    await db.$client.end({ timeout: 5 }).catch(() => undefined);
    process.exit(0);
  }
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => {
  // worker handler 内部已自管任务状态;这里的拒绝只打日志,不让进程带崩在途任务
  console.error("[builder] unhandledRejection:", err);
});
