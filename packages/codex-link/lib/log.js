// 日志:写到 ~/.actiwave/codex-link/logs/codex-link.log(超过 2 MB 换一个),前台运行时也打到终端。
// 不记任务内容、凭证和账号信息。
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LOGS } from './paths.js';

const FILE = join(LOGS, 'codex-link.log');
let toConsole = process.stdout.isTTY;

export function logToConsole(on) { toConsole = on; }

export function log(level, message) {
  const line = `${new Date().toISOString()} ${level} ${message}\n`;
  try {
    if (existsSync(FILE) && statSync(FILE).size > 2 * 1024 * 1024) renameSync(FILE, `${FILE}.1`);
    appendFileSync(FILE, line, { mode: 0o600 });
  } catch { /* 日志写不了不影响干活 */ }
  if (toConsole) process.stderr.write(line);
}
export const info = (m) => log('INFO', m);
export const warn = (m) => log('WARN', m);
