import { readdir, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
/** 保留交付结果不明的本地产物7天;仅处理builder自有前缀,不扫描其他临时目录。 */
export async function cleanupWorkdirs(root = tmpdir(), now = Date.now()): Promise<number> {
  let count = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^aw-(?:export|remote-build|remote)-/.test(entry.name)) continue;
    const path = join(root, entry.name);
    if (now - (await stat(path)).mtimeMs > 7 * 86400_000) { await rm(path, { recursive: true }); count++; }
  }
  return count;
}
