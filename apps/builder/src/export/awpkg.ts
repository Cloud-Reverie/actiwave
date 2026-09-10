import { createHash } from "node:crypto";

/**
 * .awpkg v1 内容包格式(ADR-034)——平台核心资产,不绑定任何生成后端。
 *
 *   content/
 *     manifest.json   { format:"awpkg", schemaVersion, projectId, version, title, createdAt,
 *                       generator, files:[{key, path, size, sha256}] }
 *     bundle.json     PlayBundle(runtime-core),所有 /api/files/{key} 已重写为 awpkg://{key}
 *     data/{key}      资产按 storage key 原样落盘(key 自带 {projectId}/ 前缀)
 *
 * 分发形态:目录(Mac app Resources/content 内嵌,零解压)或同目录 zip(.awpkg,
 * Steam depot/热更单元)。播放器按 manifest.files 的 key→path 映射解析 awpkg://{key}。
 */

export const AWPKG_FORMAT = "awpkg";
export const AWPKG_SCHEMA_VERSION = 1;
/** bundle 内站内资产 URL 前缀(storage.publicUrl 的 local 形态) */
export const FILES_URL_PREFIX = "/api/files/";
/** 内容包内资产引用协议:awpkg://{key} → manifest.files[].path */
export const AWPKG_URL_PREFIX = "awpkg://";

export interface AwpkgManifestFile {
  /** storage key(data/ 下相对路径去前缀) */
  key: string;
  /** 内容包内路径(如 data/{projectId}/xxx.mp4) */
  path: string;
  size: number;
  sha256: string;
}

export interface AwpkgManifest {
  format: typeof AWPKG_FORMAT;
  schemaVersion: typeof AWPKG_SCHEMA_VERSION;
  projectId: string;
  version: number;
  title: string;
  createdAt: string;
  generator: string;
  bundle: "bundle.json";
  files: AwpkgManifestFile[];
}

export function isFilesUrl(value: string): boolean {
  return typeof value === "string" && value.startsWith(FILES_URL_PREFIX);
}

export function storageKeyOf(filesUrl: string): string {
  return filesUrl.slice(FILES_URL_PREFIX.length);
}

export function awpkgUrlOf(key: string): string {
  return `${AWPKG_URL_PREFIX}${key}`;
}

export function dataPathOf(key: string): string {
  return `data/${key}`;
}

/**
 * 深遍历 bundle 收集全部站内资产 URL(去重,稳定序=首次出现序)。
 * 按前缀扫描而非手写字段清单(coverUrl/portraitUrl/videoUrl…):
 * bundle 将来加字段自动覆盖,不会漏资产。
 */
export function scanBundleUrls(bundle: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      if (isFilesUrl(node) && !seen.has(node)) {
        seen.add(node);
        out.push(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) walk(value);
    }
  };
  walk(bundle);
  return out;
}

/** 深遍历把 /api/files/{key} 重写为 awpkg://{key}(返回新对象,不改入参) */
export function rewriteBundleUrls<T>(bundle: T): T {
  const rewrite = (node: unknown): unknown => {
    if (typeof node === "string") {
      return isFilesUrl(node) ? awpkgUrlOf(storageKeyOf(node)) : node;
    }
    if (Array.isArray(node)) return node.map(rewrite);
    if (node !== null && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node)) out[key] = rewrite(value);
      return out;
    }
    return node;
  };
  return rewrite(bundle) as T;
}

export function sha256Hex(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

export function buildManifest(input: {
  projectId: string;
  version: number;
  title: string;
  files: { key: string; size: number; sha256: string }[];
  generator: string;
  createdAt?: Date;
}): AwpkgManifest {
  return {
    format: AWPKG_FORMAT,
    schemaVersion: AWPKG_SCHEMA_VERSION,
    projectId: input.projectId,
    version: input.version,
    title: input.title,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    generator: input.generator,
    bundle: "bundle.json",
    files: input.files.map((f) => ({ key: f.key, path: dataPathOf(f.key), size: f.size, sha256: f.sha256 })),
  };
}
