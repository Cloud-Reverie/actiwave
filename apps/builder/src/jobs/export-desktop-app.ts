import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { cExportJobs, cProjectVersions } from "@actiwave/db";
import { claimExport, finishExport, heartbeatExport } from "@actiwave/db/jobs";
import type { ActiwaveDb } from "@actiwave/db/node";
import { exportDesktopAppJob, type QueueAdapter } from "@actiwave/queue";
import type { StorageAdapter } from "@actiwave/storage";
import { assembleContent } from "../export/content";
import { artifactSuffix, packageDesktop } from "../export/package-desktop";
import type { DesktopTarget } from "../export/shell";
import { log } from "../log";

/**
 * 本地模式的电脑端导出(ADR-034 构建域 + ADR-047 壳层):
 * 发布快照 → content/ → 通用壳注入(Mac .app / Windows 便携目录)→ zip → storage。
 * 远程模式见 export-desktop-app-remote.ts,打包逻辑共用。
 */

interface Ctx {
  db: ActiwaveDb;
  queue: QueueAdapter;
  storage: StorageAdapter;
}

export async function registerExportDesktopApp(ctx: Ctx): Promise<void> {
  // v10:未声明的队列 send/消费都不生效,worker 自持声明
  await ctx.queue.ensure(exportDesktopAppJob);
  await ctx.queue.on(exportDesktopAppJob, async ({ jobId }) => {
    const claimed = await claimExport(ctx.db, jobId);
    if (!claimed) return;
    const token = claimed.leaseToken!;
    const heartbeat = setInterval(() => {
      void heartbeatExport(ctx.db, jobId, token).catch((error) => log.warn("构建心跳失败", { jobId, error: String(error) }));
    }, 30_000);
    try {
      await runJob(ctx, jobId, token);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`导出失败 ${jobId}: ${message}`);
      await finishExport(ctx.db, jobId, token, { status: "failed", error: message.slice(0, 2000) });
    } finally {
      clearInterval(heartbeat);
    }
  });
}

async function runJob(ctx: Ctx, jobId: string, token: string): Promise<void> {
  const { db, storage } = ctx;
  const [row] = await db
    .select({ job: cExportJobs, bundle: cProjectVersions.bundle, fileManifest: cProjectVersions.fileManifest })
    .from(cExportJobs)
    .innerJoin(
      cProjectVersions,
      and(eq(cProjectVersions.projectId, cExportJobs.projectId), eq(cProjectVersions.version, cExportJobs.version)),
    )
    .where(eq(cExportJobs.id, jobId));
  if (!row) throw new Error("导出任务不存在(或发布版本已丢失)");
  if (row.job.status !== "pending" && row.job.status !== "running") {
    throw new Error(`导出任务状态异常:${row.job.status},仅 pending/running 可执行`);
  }
  const target = row.job.target as DesktopTarget;
  log.info(`导出开始 ${row.job.projectId} v${row.job.version} → ${target}`);

  const workdir = await mkdtemp(join(tmpdir(), "aw-export-"));
  try {
    const bundle = row.bundle as Record<string, unknown>;
    const title = ((bundle.meta ?? {}) as { title?: string }).title ?? "未命名作品";
    const contentDir = join(workdir, "content");
    const { fileCount } = await assembleContent({
      contentDir,
      bundle,
      fileManifest: row.fileManifest,
      projectId: row.job.projectId,
      version: row.job.version,
      title,
      open: (key) => storage.readStream(key),
    });
    const zipPath = join(workdir, "artifact.zip");
    await packageDesktop(target, { contentDir, title, projectId: row.job.projectId, workdir, zipPath });

    const storageKey = `${row.job.projectId}/exports/${jobId}/${token}${artifactSuffix(target)}`;
    const zip = await storage.putStream(storageKey, createReadStream(zipPath));
    const finished = await finishExport(db, jobId, token, {
      status: "done",
      storageKey,
      file: zip,
      fileCount,
      totalBytes: zip.size, // 产物大小(不是资产合计)
    });
    if (!finished) throw new Error("构建租约已失效,产物未采纳");
    log.info(`导出完成: ${fileCount} 个资产, zip ${(zip.size / 1048576).toFixed(1)}MB → ${storageKey}`, { jobId, target });
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}
