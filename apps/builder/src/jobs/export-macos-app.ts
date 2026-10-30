import { verifyPublishedFile } from "../export/verify-file";
import { log } from "../log";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { and, eq } from "drizzle-orm";
import { cExportJobs, cProjectVersions } from "@actiwave/db";
import { claimExport, finishExport, heartbeatExport } from "@actiwave/db/jobs";
import type { ActiwaveDb } from "@actiwave/db/node";
import { exportMacAppJob, type QueueAdapter } from "@actiwave/queue";
import type { StorageAdapter } from "@actiwave/storage";
import {
  buildManifest,
  dataPathOf,
  rewriteBundleUrls,
  scanBundleUrls,
  sha256Hex,
  storageKeyOf,
} from "../export/awpkg";
import { buildPlayerEngine } from "../export/build-engine";
import { resolvePlayerDir } from "../player-path";
import { run, zipDirectory, templateFilter } from "./shared";

/**
 * Mac 应用导出(ADR-034 构建域):发布快照 → awpkg content 目录 → apps/player 模板
 * → flutter build macos → 注入 Resources/content → ad-hoc 重签 → zip → storage。
 * 必须跑在 macOS 构建机(flutter + Xcode);任何步骤失败 → 任务 failed(中文原因)。
 */

const GENERATOR = "actiwave-builder 0.1";

interface Ctx {
  db: ActiwaveDb;
  queue: QueueAdapter;
  storage: StorageAdapter;
}

export async function registerExportMacApp(ctx: Ctx): Promise<void> {
  // v10:未声明的队列 send/消费都不生效,worker 自持声明
  await ctx.queue.ensure(exportMacAppJob);
  await ctx.queue.on(exportMacAppJob, async ({ jobId }) => {
    const claimed = await claimExport(ctx.db, jobId);
    if (!claimed) return;
    const token = claimed.leaseToken!;
    const heartbeat = setInterval(() => { void heartbeatExport(ctx.db, jobId, token).catch(error => log.warn('构建心跳失败', { jobId, error: String(error) })); }, 30_000);
    try {
      await runJob(ctx, jobId, token);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`导出失败 ${jobId}: ${message}`);
      await finishExport(ctx.db, jobId, token, { status: 'failed', error: message.slice(0, 2000) });
    } finally {
      clearInterval(heartbeat);
    }
  });
}

async function runJob(ctx: Ctx, jobId: string, token: string): Promise<void> {
  const { db, storage } = ctx;
  const [row] = await db
    .select({
      job: cExportJobs,
      bundle: cProjectVersions.bundle, fileManifest: cProjectVersions.fileManifest,
    })
    .from(cExportJobs)
    .innerJoin(
      cProjectVersions,
      and(
        eq(cProjectVersions.projectId, cExportJobs.projectId),
        eq(cProjectVersions.version, cExportJobs.version),
      ),
    )
    .where(eq(cExportJobs.id, jobId));
  if (!row) throw new Error("导出任务不存在(或发布版本已丢失)");
  if (row.job.status !== "pending" && row.job.status !== "running") {
    throw new Error(`导出任务状态异常:${row.job.status},仅 pending/running 可执行`);
  }

  log.info(`导出开始 ${row.job.projectId} v${row.job.version} → macOS app`);

  const workdir = await mkdtemp(join(tmpdir(), "aw-export-"));
  try {
    // ---- 1) 组装 content/(manifest + bundle + data/*) ----
    const bundle = row.bundle as Record<string, unknown>;
    const meta = (bundle.meta ?? {}) as { title?: string };
    const contentDir = join(workdir, "content");
    await mkdir(contentDir, { recursive: true });
    const files: { key: string; size: number; sha256: string }[] = [];
    for (const url of scanBundleUrls(bundle)) {
      const key = storageKeyOf(url);
      const body = await storage.get(key); // buffer 模式(与全仓一致;超大项目再扩流式)
      verifyPublishedFile(row.fileManifest, key, sha256Hex(body), body.byteLength);
      const filePath = join(contentDir, dataPathOf(key));
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, body);
      files.push({ key, size: body.byteLength, sha256: sha256Hex(body) });
    }
    const manifest = buildManifest({
      projectId: row.job.projectId,
      version: row.job.version,
      title: meta.title ?? "未命名作品",
      files,
      generator: GENERATOR,
    });
    await writeFile(join(contentDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    await writeFile(
      join(contentDir, "bundle.json"),
      JSON.stringify(rewriteBundleUrls(bundle), null, 2),
    );

    // ---- 2) player 模板副本 + 引擎产物 ----
    const playerSrc = resolvePlayerDir();
    const playerDir = join(workdir, "player");
    await cp(playerSrc, playerDir, { recursive: true, filter: templateFilter });
    await buildPlayerEngine(join(playerDir, "assets", "engine", "engine.js"));

    // ---- 3) flutter build macos --release ----
    await run("flutter", ["build", "macos", "--release"], playerDir);

    // ---- 4) 注入 content 到 .app Resources(dev 网络模式之外,release 读本地内容包) ----
    const productsDir = join(playerDir, "build", "macos", "Build", "Products", "Release");
    const app = (await readdir(productsDir)).find((n) => n.endsWith(".app"));
    if (!app) throw new Error(`flutter 构建完成但未找到 .app 产物(${productsDir})`);
    const appDir = join(productsDir, app);
    await cp(contentDir, join(appDir, "Contents", "Resources", "content"), { recursive: true });

    // 注入 Resources 后 ad-hoc 重签(无开发者账号:用户侧右键打开过 Gatekeeper)
    await run("codesign", ["--force", "--sign", "-", appDir], playerDir);

    // ---- 5) zip(store 不压缩:可执行已是二进制)→ storage ----
    const zipPath = join(workdir, "app.zip");
    await zipDirectory(appDir, app, zipPath);
    const zipBody = new Uint8Array(await readFile(zipPath));
    const storageKey = `${row.job.projectId}/exports/${jobId}/${token}.app.zip`;
    await storage.put(storageKey, zipBody, "application/zip");

    const finished = await finishExport(db, jobId, token, {
      status: "done",
      storageKey,
      file: { sha256: sha256Hex(zipBody), size: zipBody.length, mime: "application/zip" },
      fileCount: files.length,
      totalBytes: zipBody.byteLength, // 产物大小(不是资产合计)
    });
    if (!finished) throw new Error("构建租约已失效,产物未采纳");
    log.info(
      `导出完成: ${files.length} 个资产, zip ${(zipBody.byteLength / 1048576).toFixed(1)}MB → ${storageKey}`,
      { jobId, fileCount: files.length },
    );
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}
