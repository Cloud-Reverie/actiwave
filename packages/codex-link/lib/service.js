// 装成登录后自动运行的后台服务:macOS 用 launchd(LaunchAgent),Linux 用 systemd 用户服务,Windows 用登录时运行的计划任务。
// 都只在当前用户范围,不需要管理员权限。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { HOME, LOGS } from './paths.js';

const LABEL = 'ai.actiwave.codex-link';
const UNIT = 'actiwave-codex-link.service';
const TASK = 'Actiwave Codex Link';

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plistPath = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const unitPath = () => join(homedir(), '.config', 'systemd', 'user', UNIT);

/** 后台服务跑的命令:本机 node + 复制到 ~/.actiwave/codex-link/app/<版本> 的连接器 */
export function install({ node, entry }) {
  if (process.platform === 'darwin') {
    const file = plistPath();
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(entry)}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(join(LOGS, 'service.out.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(LOGS, 'service.err.log'))}</string>
</dict>
</plist>
`, { mode: 0o644 });
    const domain = `gui/${userInfo().uid}`;
    spawnSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' });
    execFileSync('launchctl', ['bootstrap', domain, file], { stdio: 'pipe' });
    return `LaunchAgent ${LABEL}`;
  }
  if (process.platform === 'linux') {
    const file = unitPath();
    mkdirSync(join(homedir(), '.config', 'systemd', 'user'), { recursive: true });
    writeFileSync(file, `[Unit]
Description=Actiwave Codex Link
After=network-online.target

[Service]
ExecStart="${node}" "${entry}" run
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`, { mode: 0o644 });
    execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'pipe' });
    execFileSync('systemctl', ['--user', 'enable', '--now', UNIT], { stdio: 'pipe' });
    return `systemd 用户服务 ${UNIT}`;
  }
  if (process.platform === 'win32') {
    // 用 wscript 跑一个隐藏窗口的小脚本,登录时启动,不弹黑框
    const vbs = join(HOME, 'run-hidden.vbs');
    writeFileSync(vbs, `CreateObject("WScript.Shell").Run """${node}"" ""${entry}"" run", 0, False\r\n`);
    execFileSync('schtasks', ['/Create', '/TN', TASK, '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F', '/TR', `wscript.exe "${vbs}"`], { stdio: 'pipe' });
    spawnSync('schtasks', ['/Run', '/TN', TASK], { stdio: 'ignore' });
    return `计划任务「${TASK}」`;
  }
  throw new Error(`不支持的系统:${process.platform}`);
}

/** 卸掉后台服务(不存在也不报错);inService = 从服务进程自己里面调用 */
export function uninstall({ inService = false } = {}) {
  if (process.platform === 'darwin') {
    const file = plistPath();
    if (existsSync(file)) rmSync(file, { force: true });
    // 服务自己卸自己时 bootout 会把自己杀掉,放到最后
    spawnSync('launchctl', ['bootout', `gui/${userInfo().uid}/${LABEL}`], { stdio: 'ignore' });
  } else if (process.platform === 'linux') {
    spawnSync('systemctl', ['--user', 'disable', ...(inService ? [] : ['--now']), UNIT], { stdio: 'ignore' });
    if (existsSync(unitPath())) rmSync(unitPath(), { force: true });
    spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
  } else if (process.platform === 'win32') {
    spawnSync('schtasks', ['/Delete', '/TN', TASK, '/F'], { stdio: 'ignore' });
    if (!inService) spawnSync('taskkill', ['/F', '/FI', `WINDOWTITLE eq ${TASK}`], { stdio: 'ignore' });
  }
}

/** 后台服务在不在(装没装) */
export function installed() {
  if (process.platform === 'darwin') return existsSync(plistPath());
  if (process.platform === 'linux') return existsSync(unitPath());
  if (process.platform === 'win32') return spawnSync('schtasks', ['/Query', '/TN', TASK], { stdio: 'ignore' }).status === 0;
  return false;
}
