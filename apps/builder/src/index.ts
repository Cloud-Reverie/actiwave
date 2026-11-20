/**
 * apps/builder 入口:构建域 worker(ADR-034)。
 * 两种模式:
 *  · 本地(默认):连本机 Postgres + storage,pg-boss 直消费——dev 全链路验证
 *  · 远程(BUILDER_REMOTE_URL):纯出站 HTTP 轮询线上 server 领任务/交产物——
 *    构建机(mac/win/linux)与线上服务解耦,不开端口不连 DB
 * 与 agent(AI 生成域)分治:电脑端导出 = 通用壳(ADR-047,CI 发布)+ 注入作品内容,需 macOS 的 codesign/ditto。
 */
import { log } from "./log";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createDb } from "@actiwave/db/node";
import { createQueue } from "@actiwave/queue";
import { createStorage } from "@actiwave/storage";
import { registerExportDesktopApp } from "./jobs/export-desktop-app";
import { runRemoteLoop } from "./remote";
import { cleanupWorkdirs } from './cleanup';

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

// 电脑端导出依赖 gh(下载通用壳)与 macOS 自带的 ditto / plutil / codesign;缺失不阻止启动,任务内给出中文失败
const hasGh = await new Promise<boolean>((resolve) => {
  const p = spawn("gh", ["--version"], { stdio: "ignore", env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin:/usr/local/bin` } });
  p.on("error", () => resolve(false));
  p.on("exit", (code) => resolve(code === 0));
});
if (!hasGh && !process.env.SHELL_MACOS_APP) {
  log.warn("[builder] ⚠️ 未找到 gh CLI:无法下载通用壳,电脑端导出将失败(可设 SHELL_MACOS_APP / SHELL_WINDOWS_EXE 指定本地壳)");
}

const remoteUrl = process.env.BUILDER_REMOTE_URL;
await cleanupWorkdirs().catch(error => log.warn('过期构建临时目录清理失败', { error: String(error) }));
if (remoteUrl) {
  // 远程模式:纯出站轮询线上 server;任务/产物都走 HTTP,不连本地 DB
  const token = requiredEnv("BUILDER_TOKEN");
  // 产物上传可直连源站(BUILDER_UPLOAD_URL)绕过 CF ~100MB 上传限制;缺省走域名
  const uploadUrl = process.env.BUILDER_UPLOAD_URL;
  log.info(`远程模式:轮询 ${remoteUrl}(token 已配置${uploadUrl ? `,产物上传直连 ${uploadUrl}` : ""})`);
  await runRemoteLoop({ baseUrl: remoteUrl, token, uploadUrl });
  // runRemoteLoop 是常驻循环,不返回;SIGTERM 由循环内部处理
} else {
  // 本地模式:dev 全链路(连本机 DB/queue/storage)
  const connectionString = requiredEnv("DATABASE_URL");
  const storage = createStorage(process.env);
  const db = createDb(connectionString, 5); // 小池:worker 逐条消费
  const queue = createQueue(connectionString);

  await queue.start();
  await registerExportDesktopApp({ db, queue, storage });
  log.info(`本地模式 · workers 就绪:export.macos-app · storage=${storage.name}`);

  let stopping = false;
  async function shutdown(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    log.info(`${signal} → 优雅退出(等待在途任务,至多 30s)…`);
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
    log.error("unhandledRejection", { err: err instanceof Error ? err.message : String(err) });
  });
}
