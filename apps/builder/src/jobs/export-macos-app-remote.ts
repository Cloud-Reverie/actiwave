import { Readable } from 'node:stream';
import { saveStream } from '../export/stream-file';
import type { FileManifestEntry } from "@actiwave/db";
import { verifyPublishedFile } from "../export/verify-file";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, writeFile, readdir, cp, rm, stat } from "node:fs/promises";
import { buildManifest, dataPathOf, rewriteBundleUrls, scanBundleUrls, storageKeyOf } from "../export/awpkg";
import { buildPlayerEngine } from "../export/build-engine";
import { resolvePlayerDir } from "../player-path";
import { run, zipDirectory, templateFilter } from "./shared";

/**
 * 远程模式的 Mac 应用导出(ADR-034):bundle/资产从线上 server 读(HTTP),
 * 构建产物 zip 路径返回给 remote.ts 交产物。与本地模式共享打包逻辑,
 * 差异只在「bundle/资产来源(HTTP)/产物落点(交线上,不直接写 storage)」。
 */

export interface RemoteJobResult {
  fileCount: number;
  totalBytes: number;
}

const GENERATOR = "actiwave-builder 0.1";

export async function runJobRemote(
  task: { jobId: string; projectId: string; version: number; leaseToken: string },
  zipPath: string,
): Promise<RemoteJobResult> {
  const baseUrl = process.env.BUILDER_REMOTE_URL!;
  const token = process.env.BUILDER_TOKEN!;
  // bundle 来源:线上 builder 接口(发布快照,带鉴权;作品可 private——builder 视为可信构建机)
  const bundleRes = await fetch(`${baseUrl}/api/builder/tasks/${task.jobId}/bundle?leaseToken=${encodeURIComponent(task.leaseToken)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!bundleRes.ok) throw new Error(`取 bundle 失败 ${bundleRes.status}: ${await bundleRes.text()}`);
  const { bundle, title, fileManifest } = (await bundleRes.json()) as { bundle: Record<string, unknown>; title: string; fileManifest: FileManifestEntry[] | null };

  const workdir = await mkdtemp(join(tmpdir(), "aw-remote-build-"));
  try {
    // ---- 1) 组装 content/(manifest + bundle + data/*) ----
    const contentDir = join(workdir, "content");
    await mkdir(contentDir, { recursive: true });
    const files: { key: string; size: number; sha256: string }[] = [];
    for (const url of scanBundleUrls(bundle)) {
      const key = storageKeyOf(url);
      // 资产来源:线上 server /api/files(公共只读,产物与线上存储同源)
      const fileRes = await fetch(`${baseUrl}/api/files/${key}`);
      if (!fileRes.ok) throw new Error(`拉资产失败 ${key} ${fileRes.status}`);
      if (!fileRes.body) throw new Error(`资产响应没有文件流 ${key}`);
      const filePath = join(contentDir, dataPathOf(key));
      await mkdir(join(filePath, ".."), { recursive: true });
      const metadata = await saveStream(Readable.fromWeb(fileRes.body as any), filePath);
      verifyPublishedFile(fileManifest, key, metadata.sha256, metadata.size);
      files.push({ key, ...metadata });
    }
    const manifest = buildManifest({
      projectId: task.projectId,
      version: task.version,
      title,
      files,
      generator: GENERATOR,
    });
    await writeFile(join(contentDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    await writeFile(join(contentDir, "bundle.json"), JSON.stringify(rewriteBundleUrls(bundle), null, 2));

    // ---- 2) player 模板副本 + 引擎产物 ----
    const playerDir = join(workdir, "player");
    await cp(resolvePlayerDir(), playerDir, { recursive: true, filter: templateFilter });
    await buildPlayerEngine(join(playerDir, "assets", "engine", "engine.js"));

    // ---- 3) flutter build macos --release ----
    await run("flutter", ["build", "macos", "--release"], playerDir);

    // ---- 4) 注入 content 到 .app Resources ----
    const productsDir = join(playerDir, "build", "macos", "Build", "Products", "Release");
    const app = (await readdir(productsDir)).find((n) => n.endsWith(".app"));
    if (!app) throw new Error(`flutter 构建完成但未找到 .app 产物(${productsDir})`);
    const appDir = join(productsDir, app);
    await cp(contentDir, join(appDir, "Contents", "Resources", "content"), { recursive: true });
    await run("codesign", ["--force", "--sign", "-", appDir], playerDir);

    // ---- 5) zip(store 不压缩)→ 交产物(remote.ts 负责 POST 回线上) ----
    await zipDirectory(appDir, app, zipPath);
    // totalBytes=产物 zip 实际大小(不是资产合计;与本地模式一致)
    const zipStat = await stat(zipPath);
    return { fileCount: files.length, totalBytes: zipStat.size };
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}
