// 驱动本机的 Codex:启动 `codex app-server`(JSON-RPC over stdio),只开写文字和出图要用的能力。
//
// 隔离措施(ADR-092):
// - 关掉命令执行和其他外部能力(--disable,见 DISABLE)。实测(2026-12-20,Codex 0.179):真正关掉命令执行的是 shell_tool,
//   unified_exec 那一项不生效;shell_snapshot 会在开对话时跑一次登录 shell 拍环境快照,也关掉;
// - 使用者在 config.toml 里配的 MCP 服务逐个关掉(-c mcp_servers.<名字>.enabled=false),启动后再查一遍,
//   还有带工具的服务、或者查不到状态,就拒绝接任务;
// - 使用者配的回合结束通知程序(notify)也关掉,不让 Codex 在这台电脑上跑别的程序;
// - 每个对话在空目录里、只读沙箱、approvalPolicy on-request,Codex 要执行命令、改文件、加权限一律拒绝;
// - Code Mode 宿主保留:这一版 Codex 的工具(包括出图)都要经过它,它本身是 V8 沙箱,不能读写文件或联网。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { warn } from './log.js';

export const DISABLE = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access',
  'computer_use', 'in_app_browser', 'hooks', 'multi_agent', 'multi_agent_v2', 'goals', 'view_image', 'sleep_tool', 'tool_suggest',
  'memories', 'skill_mcp_dependency_install', 'workspace_dependencies', 'shell_snapshot'];

/** 界面上不给选的思考强度(ultra 会并行开子代理,persistent 是长时间任务) */
const HIDDEN_EFFORTS = new Set(['ultra', 'persistent', 'none', 'minimal']);

/** 找 Codex:参数 > 环境变量 > PATH > 常见安装位置(ChatGPT 桌面版自带的、Codex 桌面版自带的) */
export function findCodex(explicit) {
  const candidates = [explicit, process.env.CODEX_LINK_CODEX].filter(Boolean);
  const names = process.platform === 'win32' ? ['codex.cmd', 'codex.exe', 'codex'] : ['codex'];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) for (const n of names) if (dir) candidates.push(join(dir, n));
  if (process.platform === 'darwin') {
    candidates.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex', '/Applications/Codex.app/Contents/Resources/codex',
      join(homedir(), 'Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex');
  }
  if (process.platform === 'win32' && process.env.APPDATA) candidates.push(join(process.env.APPDATA, 'npm', 'codex.cmd'));
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

export function codexVersion(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 15_000, shell: process.platform === 'win32' && bin.endsWith('.cmd') });
  return (r.stdout ?? '').trim().replace(/^codex-cli\s+/, '') || 'unknown';
}

/** 使用者 config.toml 里写了的 MCP 服务名(只读这个文件,不改它) */
export function configuredMcpServers() {
  const file = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml');
  if (!existsSync(file)) return [];
  const names = new Set();
  for (const m of readFileSync(file, 'utf8').matchAll(/^\s*\[\s*mcp_servers\.(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*\]\s*$/gm)) {
    names.add(m[1] ?? m[2] ?? m[3]);
  }
  return [...names];
}

/**
 * Codex 的全局说明(Codex 目录下的 AGENTS.override.md,没有就 AGENTS.md,只认第一个非空的)有多大。
 * app-server 没有跳过它的开关,它会混进每次写文字和出图的指令里;只报大小给平台,让「自带模型」页提示一句,不读不传内容。
 */
export function globalAgentsMdBytes() {
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex');
  for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
    try {
      const size = statSync(join(home, name)).size;
      if (size > 0 && readFileSync(join(home, name), 'utf8').trim()) return size;
    } catch { /* 没有这个文件 */ }
  }
  return null;
}

const tomlKey = (n) => (/^[A-Za-z0-9_-]+$/.test(n) ? n : JSON.stringify(n));

export class CodexError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** 一个 app-server 进程 */
export class Codex {
  constructor({ bin, cwd, clientVersion }) {
    this.bin = bin;
    this.cwd = cwd;
    this.clientVersion = clientVersion;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.approvalsDeclined = 0;
    this.exited = false;
    this.stderrTail = [];
    /** 不能接任务的原因(MCP 服务关不掉或查不到状态);null 表示可以接 */
    this.blocked = null;
  }

  async start() {
    const mcp = configuredMcpServers();
    const args = ['app-server', ...DISABLE.flatMap((f) => ['--disable', f]), '-c', 'mcp_servers={}', '-c', 'notify=[]',
      ...mcp.flatMap((n) => ['-c', `mcp_servers.${tomlKey(n)}.enabled=false`])];
    this.child = spawn(this.bin, args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: process.env.RUST_LOG ?? 'warn' },
      shell: process.platform === 'win32' && this.bin.endsWith('.cmd'), windowsHide: true });
    const exited = new Promise((resolve) => this.child.once('exit', (code, signal) => resolve({ code, signal })));
    this.child.once('error', (e) => this.fail(new CodexError('codex', `启动 Codex 失败:${e.message}`)));
    exited.then(({ code, signal }) => this.fail(new CodexError('codex', `Codex 退出了(${signal ?? code})`)));
    this.child.stderr.on('data', (d) => {
      this.stderrTail.push(...String(d).split('\n').filter(Boolean));
      this.stderrTail.splice(0, Math.max(0, this.stderrTail.length - 30));
    });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));
    const init = await this.request('initialize', { clientInfo: { name: 'actiwave_codex_link', title: 'Actiwave Codex Link', version: this.clientVersion }, capabilities: null }, 30_000);
    this.send({ method: 'initialized' });
    this.userAgent = init?.userAgent ?? null;
    // 再查一遍:还有带工具的 MCP 服务(没写在 config.toml 里的)就不接任务;查不到状态也不接(宁可不干活,不冒险)
    try {
      const status = await this.request('mcpServerStatus/list', {}, 30_000);
      this.liveMcp = (status?.data ?? []).filter((s) => Object.keys(s.tools ?? {}).length > 0).map((s) => s.name);
      if (this.liveMcp.length) this.blocked = `Codex 里有关不掉的 MCP 服务:${this.liveMcp.join('、')}`;
    } catch (e) {
      this.liveMcp = [];
      this.blocked = `查不到 Codex 里 MCP 服务的状态(${e.message})`;
    }
    return this;
  }

  fail(err) {
    if (this.exited) return;
    this.exited = true;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    for (const l of this.listeners) l({ method: '__exit__', params: { message: err.message } });
  }

  stop() {
    this.exited = true;
    try { this.child?.kill(); } catch { /* 已退出 */ }
  }

  onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined) && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new CodexError('codex', msg.error.message ?? JSON.stringify(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) return this.onServerRequest(msg);
    if (msg.method) for (const l of this.listeners) l(msg);
  }

  /** Codex 要执行命令、改文件、加权限、问问题:一律拒绝 */
  onServerRequest(msg) {
    this.approvalsDeclined++;
    const m = msg.method;
    if (m === 'item/commandExecution/requestApproval' || m === 'item/fileChange/requestApproval') return this.send({ id: msg.id, result: { decision: 'decline' } });
    if (m === 'execCommandApproval' || m === 'applyPatchApproval') return this.send({ id: msg.id, result: { decision: 'denied' } });
    warn(`拒绝了 Codex 的请求 ${m}`);
    this.send({ id: msg.id, error: { code: -32000, message: 'declined by actiwave codex-link' } });
  }

  send(obj) {
    if (this.exited) return;
    this.child.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  request(method, params, timeoutMs = 60_000) {
    if (this.exited) return Promise.reject(new CodexError('codex', 'Codex 没有在运行'));
    const id = this.nextId++;
    this.send({ id, method, params });
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new CodexError('timeout', `Codex 没有回应 ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    });
  }

  async account() {
    const r = await this.request('account/read', {});
    return { type: r?.account?.type ?? null, planType: r?.account?.planType ?? null };
  }

  /** 这个账号能用的模型(只留界面要用的;隐藏 ultra 这类强度) */
  async models() {
    const r = await this.request('model/list', { includeHidden: false });
    return (r?.data ?? []).filter((m) => !m.hidden).slice(0, 50).map((m) => {
      const efforts = (m.supportedReasoningEfforts ?? []).map((e) => (typeof e === 'string' ? e : e.reasoningEffort ?? e.effort)).filter((e) => e && !HIDDEN_EFFORTS.has(e));
      return { id: String(m.id ?? m.model), displayName: String(m.displayName ?? m.id), efforts, defaultEffort: HIDDEN_EFFORTS.has(m.defaultReasoningEffort) ? null : m.defaultReasoningEffort ?? null, isDefault: !!m.isDefault };
    });
  }

  /**
   * 跑一轮:新开一个临时对话(不存历史,只读沙箱,在空目录里),系统提示换成任务给的;input 是这一轮的输入项。
   * 收齐 agentMessage 的文字、imageGeneration 的结果和用量。signal 取消时中断这一轮。
   */
  async turn({ instructions, input, outputSchema, model, effort, timeoutMs, signal }) {
    if (this.blocked) throw new CodexError('unsupported', this.blocked);
    const t0 = Date.now();
    const started = await this.request('thread/start', {
      cwd: this.cwd, sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: true, baseInstructions: instructions,
      ...(model ? { model } : {}),
    });
    const threadId = started?.thread?.id ?? started?.threadId;
    if (!threadId) throw new CodexError('codex', 'Codex 没有返回对话');
    const texts = [];
    const images = [];
    let usage = null;
    let turnId = null;
    let listener;
    const done = new Promise((resolve, reject) => {
      listener = (msg) => {
        if (msg.method === '__exit__') return reject(new CodexError('codex', msg.params.message));
        const p = msg.params ?? {};
        if (p.threadId && p.threadId !== threadId) return;
        if (msg.method === 'item/completed' && p.item?.type === 'agentMessage') texts.push(p.item.text ?? '');
        if (msg.method === 'item/completed' && p.item?.type === 'imageGeneration') images.push(p.item);
        if (msg.method === 'thread/tokenUsage/updated') usage = p.tokenUsage?.total ?? null;
        if (msg.method === 'turn/completed') resolve(p.turn);
      };
      this.listeners.add(listener);
    });
    const interrupt = () => { if (turnId) this.request('turn/interrupt', { threadId, turnId }, 10_000).catch(() => undefined); };
    signal?.addEventListener('abort', interrupt, { once: true });
    let timer;
    try {
      const turn = await this.request('turn/start', {
        threadId, input, ...(effort ? { effort } : {}), ...(outputSchema ? { outputSchema } : {}),
      });
      turnId = turn?.turn?.id ?? null;
      if (signal?.aborted) interrupt();
      const result = await Promise.race([done, new Promise((_, reject) => {
        timer = setTimeout(() => { interrupt(); reject(new CodexError('timeout', 'Codex 没有在规定时间内完成')); }, timeoutMs);
      })]);
      if (signal?.aborted) throw new CodexError('cancelled', '已取消');
      if (result?.status !== 'completed') {
        const message = result?.error?.message ?? `这一轮没有完成(${result?.status ?? '未知'})`;
        throw new CodexError(/usage limit|rate limit|quota|额度/i.test(message) ? 'quota' : 'codex', message);
      }
      return {
        text: texts.join('\n'), images, model: started?.model ?? model ?? '', effort: effort ?? started?.reasoningEffort ?? null, ms: Date.now() - t0,
        usage: usage && { inputTokens: usage.inputTokens ?? 0, cachedInputTokens: usage.cachedInputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, reasoningTokens: usage.reasoningOutputTokens ?? 0 },
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', interrupt);
      this.listeners.delete(listener);
    }
  }

  /** 写文字:按 outputSchema 约束输出 */
  async runText({ instructions, input, outputSchema, model, effort, timeoutMs, signal }) {
    const r = await this.turn({ instructions, input: [{ type: 'text', text: input, text_elements: [] }], outputSchema, model, effort, timeoutMs, signal });
    return { text: r.text, model: r.model, effort: r.effort, ms: r.ms, usage: r.usage };
  }

  /**
   * 出图(第三期):让 Codex 调它自带的图片生成出一张;参考图按本机文件路径附上。
   * 图片字节从 imageGeneration 的 result(base64)取,没有时读 savedPath。返回字节和格式。
   */
  async runImage({ prompt, width, height, refPaths = [], model, effort, timeoutMs, signal }) {
    const shape = imageShape(width, height);
    const text = [
      prompt.trim(),
      '',
      `只出一张图。${shape}`,
      ...(refPaths.length ? ['附上的参考图是画面里人物的样子（脸、发型、服装），请保持人物一致；构图、场景和光线按上面的描述来，不要照搬参考图的背景。'] : []),
    ].join('\n');
    const r = await this.turn({
      instructions: IMAGE_INSTRUCTIONS, model, effort, timeoutMs, signal, outputSchema: null,
      input: [{ type: 'text', text, text_elements: [] }, ...refPaths.map((path) => ({ type: 'localImage', path }))],
    });
    for (const item of r.images) {
      const bytes = imageBytes(item);
      if (bytes?.length) return { bytes, mime: sniffMime(bytes), model: r.model, effort: r.effort, ms: r.ms };
    }
    const failed = r.images.find((i) => i.status === 'failed' || i.failure);
    const said = String(failed?.failure?.message ?? failed?.failure ?? r.text ?? '').trim().slice(0, 300);
    throw new CodexError('codex', said ? `Codex 没有出图:${said}` : 'Codex 没有出图');
  }
}

const IMAGE_INSTRUCTIONS = '你是凌波创作平台的出图器。收到要求后直接调用图片生成工具出一张图，不解释，不提问，不运行命令，不读写文件。';

/** 尺寸 → 给 Codex 的比例说明(它只认比例) */
export function imageShape(width, height) {
  if (!width || !height) return '';
  const r = width / height;
  const known = [[16 / 9, '16:9'], [3 / 2, '3:2'], [4 / 3, '4:3'], [1, '1:1'], [3 / 4, '3:4'], [2 / 3, '2:3'], [9 / 16, '9:16']];
  const [, ratio] = known.reduce((best, k) => (Math.abs(k[0] - r) < Math.abs(best[0] - r) ? k : best));
  return `画面比例 ${ratio}（${r > 1.05 ? '横幅' : r < 0.95 ? '竖幅' : '方形'}）。`;
}

/** imageGeneration 里的图片字节:result 是 base64(可能带 data: 前缀);没有时读 savedPath */
function imageBytes(item) {
  if (typeof item.result === 'string' && item.result) return Buffer.from(item.result.replace(/^data:[^,]+,/, ''), 'base64');
  if (typeof item.savedPath === 'string' && existsSync(item.savedPath)) return readFileSync(item.savedPath);
  return null;
}

export function sniffMime(bytes) {
  const head = bytes.subarray(0, 12);
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg';
  if (head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}
