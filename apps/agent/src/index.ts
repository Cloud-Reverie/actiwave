/**
 * apps/agent 入口:编排 worker(ADR-019 / docs/architecture/generation.md)。
 * 纯常驻进程,无 HTTP 面;通信只走队列(入队方 server)+ 共享 DB(状态回写),
 * 禁止与 server 互调 REST。启动 = 连 DB → 起队列 → 注册 workers;
 * SIGINT/SIGTERM 优雅退出:停止取新任务,等待在途任务完成后关闭连接。
 *
 * env:DATABASE_URL / APP_SECRET(解渠道密钥)必填;STORAGE_DIR 可选
 * (默认 monorepo 根 var/storage,与 server 同一物理目录,dev 同机共享)。
 */
import { log } from "./log";
import { join } from "node:path";
import { createDb } from "@actiwave/db/node";
import { createQueue } from "@actiwave/queue";
import { createStorage } from "@actiwave/storage";
import { registerAssetGenerate } from "./jobs/asset-generate";
import { registerAssetVideo } from "./jobs/asset-video";
import { startPlayRollup } from "./jobs/play-rollup";
import { startRecovery } from "./jobs/recovery";
import { startHeartbeat } from "./heartbeat";

// dev 兜底:本地共享 .env 放 apps/server/.env(DATABASE_URL/APP_SECRET 一处配置);
// 生产容器由 compose 注入 env,无文件,catch 跳过。
try {
  process.loadEnvFile?.(join(import.meta.dirname, "..", "..", "..", "apps", "server", ".env"));
} catch {
  // 无 .env(生产/CI):依赖进程环境变量
}

function requiredEnv(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`缺少环境变量 ${key}`);
  return v;
}

const connectionString = requiredEnv("DATABASE_URL");
const appSecret = requiredEnv("APP_SECRET");
// 存储后端与 server 同配(ADR-025 工厂);cwd = apps/agent(dev)或 /repo/apps/agent(容器)
// → 默认仓库根 var/storage,与 server 默认一致,dev 同机共享
const storage = createStorage(process.env);

/** 正整数环境变量;缺省或非法时取默认值 */
function intEnv(key: string, fallback: number): number {
  const v = Number(process.env[key]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}
// 渠道并发配额(整改计划 2.1):同时处理的图片任务数 × 每个图组内并发的槽位数 ≈ 同时在途的生图请求数
const imageTeamSize = intEnv("AGENT_IMAGE_TEAM_SIZE", 2);
const slotConcurrency = intEnv("AGENT_IMAGE_SLOT_CONCURRENCY", 3);

const db = createDb(connectionString, 10); // 小池:图片任务 × 槽位并发 + 视频 + 恢复,单条执行内的写都是串行的
const queue = createQueue(connectionString);

await queue.start();
await registerAssetGenerate({ db, queue, appSecret, storage, slotConcurrency }, imageTeamSize);
// 只收公网图片链接的视频渠道(AICloud)用站点域名拼 /api/files 地址(ADR-078)
const publicOrigin = process.env.PUBLIC_ORIGIN?.trim() || undefined;
await registerAssetVideo({ db, queue, appSecret, storage, publicOrigin });
const stopRecovery = startRecovery({ db, queue });
const stopPlayRollup = startPlayRollup({ db });
const stopHeartbeat = startHeartbeat(db.$client); // 服务监控心跳(ADR-036):30s upsert 共享 DB
log.info(`workers 就绪:asset.generate(任务×${imageTeamSize},槽位×${slotConcurrency})· asset.video · storage=${storage.name}`);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info(`${signal} → 优雅退出(等待在途任务,至多 30s)…`);
  stopHeartbeat();
  await stopRecovery();
  await stopPlayRollup();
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
  // worker handler 内部已自管资产状态;这里的拒绝只打日志,不让进程带崩在途任务
  log.error("unhandledRejection", { err: err instanceof Error ? err.message : String(err) });
});
