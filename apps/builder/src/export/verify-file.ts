import type { FileManifestEntry } from '@actiwave/db';
/** 旧Bundle没有manifest时兼容;新版本每个实际打包文件必须匹配发布时的校验值。 */
export function verifyPublishedFile(manifest: FileManifestEntry[] | null, key: string, sha256: string, size: number): void {
  if (manifest === null) return;
  const expected = manifest.find(f => f.storageKey === key);
  if (!expected || expected.sha256 !== sha256 || expected.size !== size) throw new Error(`发布文件校验失败:${key}`);
}
