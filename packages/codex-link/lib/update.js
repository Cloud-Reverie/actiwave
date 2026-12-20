// 自动更新:平台的心跳回应里带着最新版本和安装包的 sha256。后台服务空闲时下载安装包、核对摘要、解开到
// app/<新版本>、试跑一次 `version`,然后改 app/current 并重启自己(启动器跑 app/current 记的版本)。
// 新版本记在 app/trial:启动器数它的启动次数,连续 3 次都没连上凌波(比如一启动就崩)就退回 app/previous,
// 并把这个版本记进 app/rejected,之后不再装它。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, LAUNCHER } from './paths.js';

const file = (name) => join(APP, name);
const read = (name) => { try { return readFileSync(file(name), 'utf8').trim(); } catch { return ''; } };
const write = (name, text) => {
  const tmp = `${file(name)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${text}\n`, { mode: 0o600 });
  renameSync(tmp, file(name));
};

/** a < b(只比 x.y.z 三段数字) */
export function versionLess(a, b) {
  const pa = String(a).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;

// 启动器:后台服务跑的就是它。只用 Node 自带的模块,内容固定,装和更新时整份重写
const LAUNCHER_SOURCE = `// 凌波本机连接器的启动器(后台服务跑的就是它):运行 app/current 里记的版本。
// 自动更新换上的新版本记在 app/trial:数它的启动次数,连续 3 次都没连上凌波就退回 app/previous。
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const app = join(dirname(fileURLToPath(import.meta.url)), 'app');
const read = (f) => { try { return readFileSync(join(app, f), 'utf8').trim(); } catch { return ''; } };
const entry = (v) => join(app, v, 'bin', 'codex-link.js');
let version = read('current');
const trial = read('trial');
if (trial && trial === version) {
  const boots = Number(read('trial-boots') || 0) + 1;
  const previous = read('previous');
  if (boots > 3 && previous && existsSync(entry(previous))) {
    writeFileSync(join(app, 'current'), previous + '\\n');
    writeFileSync(join(app, 'rejected'), trial + '\\n');
    rmSync(join(app, 'trial'), { force: true });
    rmSync(join(app, 'trial-boots'), { force: true });
    version = previous;
  } else {
    writeFileSync(join(app, 'trial-boots'), String(boots) + '\\n');
  }
}
if (!version || !existsSync(entry(version))) {
  console.error('凌波本机连接器的文件不完整,请回到凌波重新连接这台电脑');
  process.exit(1);
}
await import(pathToFileURL(entry(version)).href);
`;

/** 安装时:把连接器自己复制到 app/<版本>,写启动器,current 指向它(重新安装清掉试用和退回的记录) */
export function installApp(root, version) {
  mkdirSync(APP, { recursive: true, mode: 0o700 });
  const dir = file(version);
  if (join(root) !== dir) {
    rmSync(dir, { recursive: true, force: true });
    cpSync(root, dir, { recursive: true, filter: (src) => !/[\\/](node_modules|test)([\\/]|$)/.test(src) });
  }
  writeFileSync(LAUNCHER, LAUNCHER_SOURCE, { mode: 0o600 });
  const before = read('current');
  if (before && before !== version && VERSION_RE.test(before)) write('previous', before);
  write('current', version);
  for (const name of ['trial', 'trial-boots', 'rejected']) rmSync(file(name), { force: true });
  return LAUNCHER;
}

/** 平台给的最新版值不值得装:比现在新、平台有安装包、没被退回过 */
export function wantsUpdate(current, settings) {
  const latest = settings?.latestVersion;
  return !!latest && VERSION_RE.test(latest) && !!settings.latestSha256 && versionLess(current, latest) && read('rejected') !== latest;
}

/** 新版本连上凌波了:不再算试用 */
export function confirmTrial(version) {
  if (read('trial') !== version) return false;
  rmSync(file('trial'), { force: true });
  rmSync(file('trial-boots'), { force: true });
  return true;
}

/**
 * 下载、核对、解开、试跑新版本,成功后切过去(current 指向它,原来的记成 previous,新版本记成试用)。
 * raw 是连接器的 rawApi;任何一步不对都抛错,current 不动。
 */
export async function stageUpdate({ raw, current, version, sha256, node = process.execPath, signal }) {
  if (!VERSION_RE.test(version) || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('平台给的版本信息不对');
  const got = await raw('GET', `/api/codex-link/pkg/codex-link-${version}.tgz`, { timeoutMs: 120_000, signal });
  if (!got.bytes) throw new Error('平台没有给安装包');
  const digest = createHash('sha256').update(got.bytes).digest('hex');
  if (digest !== sha256) throw new Error('安装包的摘要对不上,不装');
  const staging = file(`.staging-${version}-${process.pid}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    const tgz = join(staging, 'pkg.tgz');
    writeFileSync(tgz, got.bytes, { mode: 0o600 });
    // macOS、Linux 和 Windows 10 起都自带 tar
    const untar = spawnSync('tar', ['-xzf', tgz, '-C', staging], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    if (untar.status !== 0) throw new Error(`解开安装包失败:${(untar.stderr || untar.error?.message || '').trim().slice(0, 200)}`);
    const unpacked = join(staging, 'package');
    const said = spawnSync(node, [join(unpacked, 'bin', 'codex-link.js'), 'version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    if (said.status !== 0 || said.stdout.trim() !== version) throw new Error(`新版本试跑不对:${(said.stdout + said.stderr).trim().slice(0, 200)}`);
    const dir = file(version);
    rmSync(dir, { recursive: true, force: true });
    renameSync(unpacked, dir);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  if (VERSION_RE.test(current) && existsSync(join(file(current), 'bin', 'codex-link.js'))) write('previous', current);
  write('trial', version);
  rmSync(file('trial-boots'), { force: true });
  write('current', version);
  // 只留现在的和上一版
  const keep = new Set([version, read('previous')]);
  for (const name of readdirSync(APP)) {
    if (VERSION_RE.test(name) && !keep.has(name)) rmSync(file(name), { recursive: true, force: true });
  }
  return version;
}
