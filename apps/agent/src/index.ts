/**
 * apps/agent 入口:编排 worker(ADR-019 / docs/architecture/generation.md)。
 * 纯常驻进程,无 HTTP 面;通信只走队列(入队方 server)+ 共享 DB(状态回写),
 * 禁止与 server 互调 REST。启动 = 连 DB → 心跳(starting)→ 起队列并声明 → 等内容迁移开放(心跳 waiting,ADR-079)
 * → 心跳 open → 注册 workers、恢复扫描、播放汇总;开放之前不领任务。
 * SIGINT/SIGTERM 优雅退出:停止取新任务,等待在途任务完成后关闭连接。
 *
 * env:DATABASE_URL / APP_SECRET(解渠道密钥)必填;STORAGE_DIR 可选
 * (默认 monorepo 根 var/storage,与 server 同一物理目录,dev 同机共享)。
 */
import { log } from "./log";
import { join } from "node:path";
import { createDb } from "@actiwave/db/node";
import { assetGenerateJob, assetVideoJob, createQueue } from "@actiwave/queue";
import { describeContentGate, waitForContentGate } from "@actiwave/db/content-gate";
import { createStorage } from "@actiwave/storage";
import { registerAssetGenerate } from "./jobs/asset-generate";
import { registerAssetVideo } from "./jobs/asset-video";
import { startPlayRollup } from "./jobs/play-rollup";
import { startAiRollup } from "./jobs/ai-rollup";
import { startRecovery } from "./jobs/recovery";
import { relayFromEnv } from "./jobs/artifact-download";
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

const heartbeat = startHeartbeat(db.$client); // 服务监控心跳(ADR-036):30s upsert 共享 DB;一起来就跳(starting)
let stopping = false;
let stopRecovery: (() => Promise<void>) | undefined;
let stopPlayRollup: (() => Promise<void>) | undefined;
let stopAiRollup: (() => Promise<void>) | undefined;

async function start(): Promise<void> {
  await queue.start();
  // 队列声明在开放之前做:server 开放后马上可能入队
  await queue.ensure(assetGenerateJob);
  await queue.ensure(assetVideoJob);
  // 内容迁移闸门(ADR-079):开放之前不挂处理函数、不做恢复扫描和播放汇总,心跳写「等待开放」
  const opened = await waitForContentGate(db.$client, {
    onWaiting: async (gate) => {
      log.warn(`等内容迁移开放后再领任务:${describeContentGate(gate)}`);
      await heartbeat.setState("waiting");
    },
    onError: (err) => log.warn("查内容迁移闸门失败(下一秒再查)", { err: err instanceof Error ? err.message : String(err) }),
    stopped: () => stopping,
  });
  if (!opened || stopping) return;
  await heartbeat.setState("open");
  await registerAssetGenerate({ db, queue, appSecret, storage, slotConcurrency }, imageTeamSize);
  // 只收公网图片链接的视频渠道(AICloud)用站点域名拼 /api/files 地址(ADR-078)
  const publicOrigin = process.env.PUBLIC_ORIGIN?.trim() || undefined;
  await registerAssetVideo({ db, queue, appSecret, storage, publicOrigin });
  const relay = relayFromEnv(process.env);
  log.info(relay ? `产物下载中转:${relay.hosts.join(",")} 走中转(ADR-081)` : "产物下载中转:未配置,一律直连");
  stopRecovery = startRecovery({ db, queue });
  stopPlayRollup = startPlayRollup({ db });
  stopAiRollup = startAiRollup({ db, appSecret });
  log.info(`workers 就绪:asset.generate(任务×${imageTeamSize},槽位×${slotConcurrency})· asset.video · storage=${storage.name}`);
}

async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info(`${signal} → 优雅退出(等待在途任务,至多 30s)…`);
  heartbeat.stop();
  await stopRecovery?.();
  await stopPlayRollup?.();
  await stopAiRollup?.();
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

await start();
