import { log } from "./log";
import { openAsBlob } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import type { BuilderTask } from "@actiwave/api";
import { runJobRemote } from "./jobs/export-desktop-app-remote";
import { createPingThrottle } from "./heartbeat";

/**
 * 远程模式:builder 纯出站轮询线上 server 领任务/交产物(ADR-034)。
 * 不连 DB 不开端口;构建机偶尔在线时任务在线上堆着,上线后自动续跑。
 */

export interface RemoteConfig {
  baseUrl: string; // 如 https://actiwave.ai
  token: string; // BUILDER_TOKEN
  pollIntervalMs?: number; // 空闲轮询间隔(默认 10s)
  /** 产物上传直连源站(绕过 CF ~100MB 上传限制);缺省同 baseUrl */
  uploadUrl?: string;
}

const DEFAULT_POLL_MS = 10_000;
const HEARTBEAT_MS = 30_000; // 构建中每 30s 心跳(防线上僵尸清理误杀)

export async function runRemoteLoop(cfg: RemoteConfig): Promise<void> {
  const pollMs = cfg.pollIntervalMs ?? DEFAULT_POLL_MS;
  const uploadBase = (cfg.uploadUrl ?? cfg.baseUrl).replace(/\/$/, "");
  const maybePing = createPingThrottle(); // 监控心跳(ADR-036):空闲轮询循环内 30s 节流上报
  log.info(`远程轮询启动(${pollMs / 1000}s;心跳 ${HEARTBEAT_MS / 1000}s;上传经 ${uploadBase})`);
  let stopping = false;
  process.on("SIGTERM", () => { stopping = true; });
  process.on("SIGINT", () => { stopping = true; });

  for (;;) {
    if (stopping) break;
    void maybePing(cfg); // 不 await:监控上报不阻塞领任务
    try {
      const task = await claimTask(cfg);
      if (!task) {
        await sleep(pollMs);
        continue;
      }
      log.info(`领取任务 ${task.jobId}(项目 ${task.projectId} v${task.version})`);
      await executeTask(cfg, task);
    } catch (err) {
      log.error(`轮询异常`, { err: err instanceof Error ? err.message : String(err) });
      await sleep(pollMs * 2); // 出错退避,不打爆线上
    }
  }
  log.info("[builder] 远程轮询退出");
}

async function claimTask(cfg: RemoteConfig): Promise<BuilderTask | null> {
  const res = await fetch(`${cfg.baseUrl}/api/builder/tasks/next`, {
    headers: { authorization: `Bearer ${cfg.token}` },
  });
  if (!res.ok) throw new Error(`领任务失败 ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { task: BuilderTask | null };
  return data.task;
}

async function executeTask(cfg: RemoteConfig, task: BuilderTask): Promise<void> {
  if (!task.leaseToken) throw new Error("server 缺少租约协议,请先升级 server");
  const workdir = await mkdtemp(join(tmpdir(), "aw-remote-"));
  const zipPath = join(workdir, "app.zip");
  const heartbeat = setInterval(() => {
    void heartbeatOnce(cfg, task).catch(error => log.warn("构建心跳失败", { jobId: task.jobId, error: String(error) }));
  }, HEARTBEAT_MS);
  try {
    await heartbeatOnce(cfg, task);
    let result;
    try {
      result = await runJobRemote(task, zipPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await submitResult(cfg, task, "failed", null, { error: message.slice(0, 2000) });
      await rm(workdir, { recursive: true, force: true });
      return;
    }
    // 交付失败不能冒充构建失败,尤其不能在成功响应丢失后再发 failed。
    await deliverResult(cfg, task, zipPath, result);
    await rm(workdir, { recursive: true, force: true });
    log.info(`任务 ${task.jobId} 完成`, { ...result });
  } catch (error) {
    log.error("构建/交付尚未确认,保留本地产物等待核对", { jobId: task.jobId, workdir, error: String(error) });
  } finally {
    clearInterval(heartbeat);
  }
}

export async function deliverResult(cfg: RemoteConfig, task: BuilderTask, zipPath: string, extra: { fileCount: number; totalBytes: number }): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await submitResult(cfg, task, "done", zipPath, extra);
      return;
    } catch (error) {
      const status = await fetch(`${cfg.baseUrl}/api/builder/tasks/${task.jobId}/status?leaseToken=${encodeURIComponent(task.leaseToken)}`, {
        headers: { authorization: `Bearer ${cfg.token}` },
      });
      if (!status.ok) throw new Error(`交付状态无法确认或租约失效 ${status.status}: ${String(error)}`);
      const data = await status.json() as { status: string };
      if (data.status === 'done') return;
      if (data.status !== 'running') throw new Error(`交付任务已变为 ${data.status}`);
      if (attempt === 2) throw error;
    }
  }
}

async function heartbeatOnce(cfg: RemoteConfig, task: BuilderTask): Promise<void> {
  const res = await fetch(`${cfg.baseUrl}/api/builder/tasks/heartbeat`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
    body: JSON.stringify({ jobId: task.jobId, leaseToken: task.leaseToken }),
  });
  if (!res.ok) throw new Error(`心跳 ${res.status}: ${await res.text()}`);
}

async function submitResult(
  cfg: RemoteConfig,
  task: BuilderTask,
  status: "done" | "failed",
  zipPath: string | null,
  extra: { fileCount?: number; totalBytes?: number; error?: string },
): Promise<void> {
  const form = new FormData();
  form.append("jobId", task.jobId);
  form.append("leaseToken", task.leaseToken);
  form.append("status", status);
  if (extra.fileCount !== undefined) form.append("fileCount", String(extra.fileCount));
  if (extra.totalBytes !== undefined) form.append("totalBytes", String(extra.totalBytes));
  if (extra.error) form.append("error", extra.error);
  if (zipPath) {
    const body = await openAsBlob(zipPath, { type: "application/zip" });
    form.append("file", body, "app.zip");
    // zip 大小=产物文件实际字节(totalBytes 语义=产物大小,不是资产合计)
    if (extra.totalBytes === undefined) form.append("totalBytes", String(body.size));
  }
  const res = await fetch(`${(cfg.uploadUrl ?? cfg.baseUrl).replace(/\/$/, "")}/api/builder/tasks/result`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}` },
    body: form,
  });
  if (!res.ok) throw new Error(`交产物 ${res.status}: ${await res.text()}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
