#!/usr/bin/env node
// 凌波本机连接器:codex-link install --server <地址> --token <连接口令> | uninstall | run | status
// 由创作者自己的 Codex 按凌波给的那段话运行;装好后作为登录后自动运行的后台服务。
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { arch, hostname, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from '../lib/api.js';
import { Codex, codexVersion, findCodex, globalAgentsMdBytes } from '../lib/codex.js';
import { info, logToConsole, warn } from '../lib/log.js';
import { CONFIG, HOME, STATE, WORK, ensureDirs, readJson, writeJson } from '../lib/paths.js';
import { Runner, loadConfig } from '../lib/runner.js';
import * as service from '../lib/service.js';
import { installApp } from '../lib/update.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
// 第一版只开放 macOS(Windows、Linux 的部分写好了,实机测过后再放开;平台兑换口令时也只收这些系统)
const SUPPORTED = ['darwin'];

function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    out[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

function fail(message) {
  console.error(`连接没有完成：${message}`);
  console.log(`ACTIWAVE_CODEX_LINK_FAILED ${message}`);
  process.exit(1);
}

async function install(opts) {
  if (!SUPPORTED.includes(platform())) fail('目前只支持 macOS 电脑，Windows 和 Linux 稍后开放');
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) fail(`需要 Node.js 20 或更高版本，这台电脑上是 ${process.versions.node}`);
  const server = String(opts.server ?? '').replace(/\/+$/, '');
  const token = String(opts.token ?? '');
  if (!/^https?:\/\//.test(server) || !token.startsWith('cxt_')) fail('缺少 --server 或 --token，请回到凌波重新复制那段话');
  const codexPath = findCodex(typeof opts.codex === 'string' ? opts.codex : undefined);
  if (!codexPath) fail('没有找到 Codex。请先安装 Codex（或 ChatGPT 桌面版）并登录，再回到凌波重新点「连接我的 Codex」');
  ensureDirs();
  console.error('正在检查这台电脑上的 Codex…');
  let probe;
  try {
    const codex = await new Codex({ bin: codexPath, cwd: WORK, clientVersion: VERSION }).start();
    const [account, models] = await Promise.all([codex.account(), codex.models()]);
    codex.stop();
    probe = { account, models };
  } catch (e) {
    fail(`Codex 启动失败：${e.message}`);
  }
  if (!probe.account.type) fail('Codex 还没有登录。请先在 Codex 里登录你的 ChatGPT 账号，再回到凌波重新点「连接我的 Codex」');
  console.error('正在连接凌波…');
  let redeemed;
  try {
    redeemed = await api(server)('POST', '/api/codex-link/redeem', {
      token, device: { name: hostname().replace(/\.local$/, '').slice(0, 100) || '我的电脑', os: platform(), arch: arch() },
      codexVersion: codexVersion(codexPath), linkVersion: VERSION, planType: probe.account.planType, models: probe.models,
      agentsMdBytes: globalAgentsMdBytes(),
    });
  } catch (e) {
    fail(e.message);
  }
  // 把连接器自己复制到 ~/.actiwave/codex-link/app/<版本>(npx 的缓存目录随时会被清掉),后台服务跑启动器
  const launcher = installApp(ROOT, VERSION);
  const deviceName = hostname().replace(/\.local$/, '');
  writeJson(CONFIG, { server, deviceId: redeemed.deviceId, deviceToken: redeemed.deviceToken, deviceName, codexPath, node: process.execPath, version: VERSION, installedAt: new Date().toISOString() });
  const startedAt = Date.now();
  let how;
  try {
    how = service.install({ node: process.execPath, entry: launcher });
  } catch (e) {
    fail(`后台服务没装上：${e.message}`);
  }
  // 等后台服务第一次心跳(最多 30 秒)
  let ok = false;
  for (let i = 0; i < 30 && !ok; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = readJson(STATE);
    ok = s?.state === 'connected' && new Date(s.at).getTime() >= startedAt - 1000;
  }
  const host = new URL(server).host;
  if (!ok) {
    console.error(`后台服务(${how})已安装,但 30 秒内还没连上凌波;它会自动重试,日志在 ${join(HOME, 'logs')}`);
  }
  console.log(`ACTIWAVE_CODEX_LINK_OK 这台电脑「${deviceName}」已接入凌波（${host}）${redeemed.userName ? `，账号 ${redeemed.userName}` : ''}。回到凌波页面就能看到。`);
}

async function uninstall() {
  const config = loadConfig();
  if (config) {
    try { await api(config.server, config.deviceToken)('DELETE', '/api/codex-link/device'); } catch (e) { warn(`通知凌波断开时出错(不影响卸载):${e.message}`); }
  }
  service.uninstall();
  rmSync(CONFIG, { force: true });
  writeJson(STATE, { state: 'uninstalled', at: new Date().toISOString() });
  console.log('ACTIWAVE_CODEX_LINK_REMOVED 已断开并卸载凌波本机连接器。');
}

async function run() {
  logToConsole(!!process.stdout.isTTY);
  const config = loadConfig();
  if (!config) {
    info('没有连接信息(已断开或还没安装),退出');
    return;
  }
  ensureDirs();
  const runner = new Runner({ config, version: VERSION, inService: true });
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { runner.stop(); process.exit(0); });
  info(`连接器 ${VERSION} 启动,连到 ${config.server}`);
  await runner.run();
}

function status() {
  const config = loadConfig();
  const state = readJson(STATE);
  console.log(JSON.stringify({
    version: VERSION, connected: !!config, server: config?.server ?? null, device: config?.deviceName ?? null,
    service: service.installed(), state: state?.state ?? null, lastSeen: state?.at ?? null, home: HOME, configFile: existsSync(CONFIG) ? CONFIG : null,
  }, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
const opts = parse(rest);
const commands = { install: () => install(opts), uninstall, run, status: async () => status(), version: async () => console.log(VERSION) };
if (!commands[cmd]) {
  console.log('用法:codex-link install --server <凌波地址> --token <连接口令> | uninstall | status | run');
  process.exit(cmd ? 1 : 0);
}
commands[cmd]().catch((e) => { console.error(e?.stack ?? String(e)); process.exit(1); });
