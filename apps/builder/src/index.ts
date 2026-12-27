/**
 * apps/builder 入口:构建域 worker(ADR-034)。
 * 两种模式:
 *  · 本地(默认):连本机 Postgres + storage,pg-boss 直消费——dev 全链路验证
 *  · 远程(BUILDER_REMOTE_URL):纯出站 HTTP 轮询线上 server 领任务/交产物——
 *    构建机(mac/win/linux)与线上服务解耦,不开端口不连 DB
 * 与 agent(AI 生成域)分治:应用导出 = 通用壳(ADR-047、ADR-099,CI 发布)+ 注入作品内容;生产以容器跑在服务器上(ADR-048)。
 */
import { log } from "./log";
import { hostname } from "node:os";
import { serviceHeartbeats } from "@actiwave/db";
import { collectHost, collectProc } from "./heartbeat";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createDb } from "@actiwave/db/node";
import { createQueue, exportAppJob } from "@actiwave/queue";
import { describeContentGate, waitForContentGate, type ServiceStartState } from "@actiwave/db/content-gate";
import { createStorage } from "@actiwave/storage";
import { registerExportApp } from "./jobs/export-app";
import { runRemoteLoop } from "./remote";
import { cleanupWorkdirs } from './cleanup';
import { androidSigningKeyFromEnv, certificateFingerprint } from "./export/android/sign";
import { checkMacSigningFiles, macSigningFromEnv } from "./export/mac-signing";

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

// 应用导出依赖 rcodesign(Mac 包签名)、安卓签名密钥与通用壳(镜像内置,或经 gh 下载);缺失不阻止启动,任务内给出中文失败
const hasTool = (cmd: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const p = spawn(cmd, args, { stdio: "ignore", env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin:/usr/local/bin` } });
    p.on("error", () => resolve(false));
    p.on("exit", (code) => resolve(code === 0));
  });
if (!(await hasTool(process.env.RCODESIGN_BIN ?? "rcodesign", ["--version"]))) {
  log.warn("[builder] ⚠️ 未找到 rcodesign:Mac 导出将失败(容器镜像已内置;本机可设 RCODESIGN_BIN)");
}
try {
  const signing = macSigningFromEnv();
  if (signing.mode === "ad-hoc") {
    log.warn("[builder] Mac 导出为 ad-hoc 签名:玩家下载后 macOS 会提示「已损坏」,需自行清除隔离属性(配置 Developer ID 见 ADR-069)");
  } else {
    const problems = await checkMacSigningFiles(signing);
    if (problems.length) log.warn(`[builder] ⚠️ Mac 正式签名文件有问题,Mac 导出将失败:${problems.join(";")}`);
    else log.info("[builder] Mac 导出使用 Developer ID 签名 + 公证");
  }
} catch (error) {
  log.warn(`[builder] ⚠️ ${String(error instanceof Error ? error.message : error)}`);
}
try {
  const { certificate } = await androidSigningKeyFromEnv();
  log.info(`[builder] 安卓导出签名证书 SHA-256 ${certificateFingerprint(certificate)}`);
} catch (error) {
  log.warn(`[builder] ⚠️ ${error instanceof Error ? error.message : String(error)}`);
}
if (!process.env.SHELL_BUNDLED_DIR && !process.env.SHELL_MACOS_APP && !(await hasTool("gh", ["--version"]))) {
  log.warn("[builder] ⚠️ 未找到 gh CLI 且未内置通用壳:导出将失败");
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

  // 监控心跳(ADR-036):本地模式直接写心跳表,形状与远程 ping 相同;容器里 hostname 固定为 builder。
  // 启动状态(ADR-079):一起来就跳 starting,队列起好、等内容迁移开放时 waiting,开放后 open,状态一变立即补跳
  let state: ServiceStartState = "starting";
  const beat = async () => {
    const values = { app: "builder", instance: hostname(), host: await collectHost(), proc: collectProc(), state };
    await db.insert(serviceHeartbeats).values(values).onConflictDoUpdate({
      target: [serviceHeartbeats.app, serviceHeartbeats.instance],
      set: { host: values.host, proc: values.proc, state: values.state, seenAt: new Date(), updatedAt: new Date() },
    });
  };
  const setState = async (next: ServiceStartState) => {
    state = next;
    await beat().catch(() => undefined);
  };
  void beat().catch(() => undefined);
  const beatTimer = setInterval(() => void beat().catch(() => undefined), 30_000);

  await queue.start();
  // v10:未声明的队列 send/消费都不生效;声明在开放之前做,处理函数等开放后再挂
  await queue.ensure(exportAppJob);
  let stopping = false;
  // 内容迁移闸门(ADR-079):开放之前不领导出任务,心跳写「等待开放」
  void (async () => {
    const opened = await waitForContentGate(db.$client, {
      onWaiting: async (gate) => {
        log.warn(`等内容迁移开放后再领导出任务:${describeContentGate(gate)}`);
        await setState("waiting");
      },
      onError: (err) => log.warn("查内容迁移闸门失败(下一秒再查)", { err: err instanceof Error ? err.message : String(err) }),
      stopped: () => stopping,
    });
    if (!opened || stopping) return;
    await setState("open");
    await registerExportApp({ db, queue, storage });
    log.info(`本地模式 · workers 就绪:export.macos-app(Mac / Windows / 安卓)· storage=${storage.name}`);
  })().catch((err) => {
    log.error("挂导出处理函数失败,退出", { err: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });

  async function shutdown(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    clearInterval(beatTimer);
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
