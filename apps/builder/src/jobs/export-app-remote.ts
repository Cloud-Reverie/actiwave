import { Readable } from "node:stream";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExportTarget } from "@actiwave/api";
import type { FileManifestEntry } from "@actiwave/db";
import { assembleContent } from "../export/content";
import { packageApp } from "../export/package-app";

/**
 * 远程模式的应用导出:bundle/资产从线上 server 读(HTTP),产物交给 remote.ts 回传。
 * 与本地模式共用 content 组装与通用壳注入(ADR-047)。
 */

export interface RemoteJobResult {
  fileCount: number;
  totalBytes: number;
}

export async function runJobRemote(
  task: { jobId: string; projectId: string; version: number; leaseToken: string; target?: ExportTarget },
  outPath: string,
): Promise<RemoteJobResult> {
  const baseUrl = process.env.BUILDER_REMOTE_URL!;
  const token = process.env.BUILDER_TOKEN!;
  // 旧版 server 不返回 target:只会有 Mac 任务
  const target: ExportTarget = task.target ?? "macos-app";
  const bundleRes = await fetch(
    `${baseUrl}/api/builder/tasks/${task.jobId}/bundle?leaseToken=${encodeURIComponent(task.leaseToken)}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!bundleRes.ok) throw new Error(`取 bundle 失败 ${bundleRes.status}: ${await bundleRes.text()}`);
  const { bundle, title, fileManifest } = (await bundleRes.json()) as {
    bundle: Record<string, unknown>;
    title: string;
    fileManifest: FileManifestEntry[] | null;
  };

  const workdir = await mkdtemp(join(tmpdir(), "aw-remote-build-"));
  try {
    const contentDir = join(workdir, "content");
    const { fileCount } = await assembleContent({
      contentDir,
      bundle,
      fileManifest,
      projectId: task.projectId,
      version: task.version,
      title,
      // 资产来源:线上 /api/files(公共只读,与线上存储同源)
      open: async (key) => {
        const res = await fetch(`${baseUrl}/api/files/${key}`);
        if (!res.ok || !res.body) throw new Error(`拉资产失败 ${key} ${res.status}`);
        return Readable.fromWeb(res.body as never);
      },
    });
    await packageApp(target, { contentDir, bundle, title, projectId: task.projectId, version: task.version, workdir, outPath });
    return { fileCount, totalBytes: (await stat(outPath)).size };
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}
