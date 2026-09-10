import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { resolvePlayerDir } from "../player-path";
import { readdir } from "node:fs/promises";
import archiver from "archiver";
import { createWriteStream } from "node:fs";
import { and, eq } from "drizzle-orm";
import { cExportJobs, cProjects, cProjectVersions } from "@actiwave/db";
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
    try {
      await runJob(ctx, jobId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[builder] 导出失败 ${jobId}: ${message}`);
      await setJob(ctx.db, jobId, { status: "failed", error: message.slice(0, 2000) });
    }
  });
}

async function runJob(ctx: Ctx, jobId: string): Promise<void> {
  const { db, storage } = ctx;
  const [row] = await db
    .select({
      job: cExportJobs,
      bundle: cProjectVersions.bundle,
      title: cProjects.title,
    })
    .from(cExportJobs)
    .innerJoin(
      cProjectVersions,
      and(
        eq(cProjectVersions.projectId, cExportJobs.projectId),
        eq(cProjectVersions.version, cExportJobs.version),
      ),
    )
    .innerJoin(cProjects, eq(cProjects.id, cExportJobs.projectId))
    .where(eq(cExportJobs.id, jobId));
  if (!row) throw new Error("导出任务不存在(或发布版本已丢失)");
  if (row.job.status !== "pending" && row.job.status !== "running") {
    throw new Error(`导出任务状态异常:${row.job.status},仅 pending/running 可执行`);
  }

  await setJob(db, jobId, { status: "running" });
  console.log(`[builder] 导出开始 ${row.job.projectId} v${row.job.version} → macOS app`);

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
      const filePath = join(contentDir, dataPathOf(key));
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, body);
      files.push({ key, size: body.byteLength, sha256: sha256Hex(body) });
    }
    const manifest = buildManifest({
      projectId: row.job.projectId,
      version: row.job.version,
      title: meta.title ?? row.title,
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
    const storageKey = `${row.job.projectId}/exports/${jobId}.app.zip`;
    await storage.put(storageKey, zipBody, "application/zip");

    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    await setJob(db, jobId, {
      status: "done",
      storageKey,
      fileCount: files.length,
      totalBytes,
    });
    console.log(
      `[builder] 导出完成 ${jobId}: ${files.length} 个资产, zip ${(zipBody.byteLength / 1048576).toFixed(1)}MB → ${storageKey}`,
    );
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function setJob(
  db: ActiwaveDb,
  jobId: string,
  fields: Partial<{
    status: "pending" | "running" | "done" | "failed";
    storageKey: string;
    error: string | null;
    fileCount: number;
    totalBytes: number;
  }>,
): Promise<void> {
  await db
    .update(cExportJobs)
    .set({ ...fields, error: fields.error ?? null, updatedAt: new Date() })
    .where(eq(cExportJobs.id, jobId));
}

/** player 模板复制过滤:本机构建产物/依赖缓存不进副本 */
function templateFilter(src: string): boolean {
  const exclude = ["/.dart_tool", "/build", "/.git", "/Pods", "/ephemeral", "/.flutter-plugins"];
  return !exclude.some((seg) => src.includes(seg));
}

function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // login+interactive zsh 取全量 PATH(flutter/brew 在 ~/.zshrc;-l 只读 .zprofile 不含)
    // 命令与参数拼成一行(cmd 来自代码常量;args 为平台参数,内部安全)
    const line = [cmd, ...args].join(" ");
    const child = spawn("zsh", ["-ic", line], {
      cwd,
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${cmd} 构建失败(退出码 ${code});确认构建机已装 ${cmd === "flutter" ? "Flutter+Xcode" : cmd}`)),
    );
  });
}

/** 目录打 zip(store 不压缩),顶层保留目录名(解压即得 XXX.app) */
function zipDirectory(dir: string, topName: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = createWriteStream(outPath);
    const archive = archiver("zip", { store: true });
    output.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(output);
    archive.directory(dir, topName);
    void archive.finalize();
  });
}
