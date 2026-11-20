import type { Readable } from "node:stream";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FileManifestEntry } from "@actiwave/db";
import { buildManifest, dataPathOf, rewriteBundleUrls, scanBundleUrls, storageKeyOf } from "./awpkg";
import { saveStream } from "./stream-file";
import { verifyPublishedFile } from "./verify-file";

export const GENERATOR = "actiwave-builder 0.2";

/**
 * 组装 .awpkg content/ 目录(manifest + bundle + data/*),本地与远程模式共用;
 * 差异只在资产流的来源(本地 storage / 线上 /api/files)。每个文件按发布清单核对 SHA-256 与大小。
 */
export async function assembleContent(input: {
  contentDir: string;
  bundle: Record<string, unknown>;
  fileManifest: FileManifestEntry[] | null;
  projectId: string;
  version: number;
  title: string;
  open: (key: string) => Promise<Readable> | Readable;
}): Promise<{ fileCount: number }> {
  await mkdir(input.contentDir, { recursive: true });
  const files: { key: string; size: number; sha256: string }[] = [];
  for (const url of scanBundleUrls(input.bundle)) {
    const key = storageKeyOf(url);
    const filePath = join(input.contentDir, dataPathOf(key));
    await mkdir(dirname(filePath), { recursive: true });
    const metadata = await saveStream(await input.open(key), filePath);
    verifyPublishedFile(input.fileManifest, key, metadata.sha256, metadata.size);
    files.push({ key, ...metadata });
  }
  const manifest = buildManifest({
    projectId: input.projectId,
    version: input.version,
    title: input.title,
    files,
    generator: GENERATOR,
  });
  await writeFile(join(input.contentDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  await writeFile(join(input.contentDir, "bundle.json"), JSON.stringify(rewriteBundleUrls(input.bundle), null, 2));
  return { fileCount: files.length };
}
