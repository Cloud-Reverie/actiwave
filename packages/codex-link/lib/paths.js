// 连接器在本机的文件:都在 ~/.actiwave/codex-link 下(只有本人可读写)。
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const HOME = process.env.CODEX_LINK_HOME ?? join(homedir(), '.actiwave', 'codex-link');
export const CONFIG = join(HOME, 'config.json');
export const STATE = join(HOME, 'state.json');
export const LOGS = join(HOME, 'logs');
export const APP = join(HOME, 'app');
/** 启动器:后台服务跑它,它再跑 app/current 记的版本(自动更新只改 current) */
export const LAUNCHER = join(HOME, 'codex-link.mjs');
/** 给 Codex 用的空工作目录:Codex 只在这里「看得到」文件,而这里什么都没有 */
export const WORK = join(HOME, 'work');
/** 出图任务的参考图临时放这里(每个任务一个子目录,用完就删) */
export const REFS = join(HOME, 'refs');

export function ensureDirs() {
  for (const dir of [HOME, LOGS, APP, WORK, REFS]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* Windows 不支持 */ }
  }
}

/** 写 JSON:先写临时文件再改名,只有本人可读 */
export function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

export function readJson(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}
