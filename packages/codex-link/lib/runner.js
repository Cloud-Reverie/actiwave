// 后台服务的主循环:启动 Codex、定时心跳、长轮询领任务、跑完交结果。
// 平台说这台电脑已作废(410)时卸掉后台服务、删掉凭证后退出;连接器版本太旧(426)时只心跳不领任务。
// 平台有新版本时(心跳回应里的 latestVersion)不再领新任务,手上的做完后自动更新并重启(update.js)。
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { ApiError, api, rawApi } from './api.js';
import { Codex, CodexError, codexVersion, globalAgentsMdBytes } from './codex.js';
import { info, warn } from './log.js';
import { CONFIG, LAUNCHER, REFS, STATE, WORK, ensureDirs, readJson, writeJson } from './paths.js';
import { uninstall } from './service.js';
import { confirmTrial, stageUpdate, wantsUpdate } from './update.js';

/** 一个版本更新失败后隔多久再试 */
const UPDATE_RETRY_MS = 6 * 3600_000;

const sleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

export class Runner {
  constructor({ config, version, inService = false }) {
    this.config = config;
    this.version = version;
    this.inService = inService;
    this.call = api(config.server, config.deviceToken);
    this.raw = rawApi(config.server, config.deviceToken);
    this.settings = { textLanes: 2, imageLanes: 1, heartbeatSec: 30, pollSec: 25, minVersion: '0.0.0', latestVersion: version };
    this.running = new Map(); // 任务 id → { kind, abort }
    this.stopping = new AbortController();
    this.outdated = false;
    this.codex = null;
    this.codexInfo = { codexVersion: '', planType: null, models: [] };
    this.wakeLoop = null;
    /** 自动更新:要装的版本(在等手上的任务做完)、各版本上次失败的时间 */
    this.updating = null;
    this.updateFailed = new Map();
    /** 自动更新成功后怎么重启(测试里换掉) */
    this.restart = restartService;
  }

  stop() { this.stopping.abort(); this.codex?.stop(); }

  /** 启动(或重启)Codex,读账号和模型 */
  async ensureCodex() {
    if (this.codex && !this.codex.exited) return this.codex;
    this.codex = await new Codex({ bin: this.config.codexPath, cwd: WORK, clientVersion: this.version }).start();
    const [account, models] = await Promise.all([this.codex.account().catch(() => ({ planType: null })), this.codex.models().catch(() => [])]);
    this.codexInfo = { codexVersion: codexVersion(this.config.codexPath), planType: account.planType, models, agentsMdBytes: globalAgentsMdBytes() };
    if (this.codex.liveMcp.length) warn(`Codex 里有关不掉的 MCP 服务:${this.codex.liveMcp.join('、')};不接任务`);
    info(`Codex 已启动(${this.codexInfo.codexVersion},${models.length} 个模型)`);
    return this.codex;
  }

  /** 平台的回应里说这台电脑作废了:卸掉后台服务,删掉凭证,退出 */
  async handleGone(err) {
    if (!(err instanceof ApiError) || (err.status !== 410 && err.status !== 401)) return false;
    warn(`平台说这台电脑已经断开(${err.message}),卸掉后台服务并退出`);
    this.stop();
    rmSync(CONFIG, { force: true });
    writeJson(STATE, { state: 'disconnected', reason: err.body?.reason ?? null, at: new Date().toISOString() });
    if (this.inService) uninstall({ inService: true });
    return true;
  }

  async heartbeat(full = false) {
    const body = { running: [...this.running.keys()], linkVersion: this.version };
    if (full) Object.assign(body, this.codexInfo, { agentsMdBytes: globalAgentsMdBytes() });
    const r = await this.call('POST', '/api/codex-link/heartbeat', body);
    this.settings = r.settings;
    for (const id of r.cancel ?? []) this.running.get(id)?.abort.abort();
    if (this.inService && confirmTrial(this.version)) info(`已更新到 ${this.version}`);
    writeJson(STATE, { state: this.outdated ? 'outdated' : 'connected', server: this.config.server, device: this.config.deviceName ?? hostname(), at: new Date().toISOString(), running: this.running.size });
    await this.maybeUpdate();
  }

  /** 平台有新版本:先不领新任务,手上的做完后下载、核对、切换,然后重启自己 */
  async maybeUpdate() {
    if (!this.inService) return;
    const latest = this.settings.latestVersion;
    if (!this.updating) {
      if (!wantsUpdate(this.version, this.settings)) return;
      if (Date.now() - (this.updateFailed.get(latest) ?? 0) < UPDATE_RETRY_MS) return;
      this.updating = latest;
      info(`凌波有新版本连接器 ${latest},手上的任务做完后自动更新`);
    }
    if (this.running.size) return;
    const version = this.updating;
    try {
      await stageUpdate({ raw: this.raw, current: this.version, version, sha256: this.settings.latestSha256, signal: this.stopping.signal });
    } catch (e) {
      this.updating = null;
      this.updateFailed.set(version, Date.now());
      warn(`自动更新到 ${version} 没成功(6 小时后再试,先继续用 ${this.version}):${e.message}`);
      this.wakeLoop?.();
      return;
    }
    info(`已换上 ${version},重启连接器`);
    this.stop();
    this.restart();
  }

  free() {
    if (this.updating) return { text: 0, step: 0, image: 0 }; // 要更新了:不领新任务
    const count = (kinds) => [...this.running.values()].filter((j) => kinds.includes(j.kind)).length;
    const textLeft = Math.max(0, this.settings.textLanes - count(['text', 'step']));
    // 这台电脑登录的 ChatGPT 是免费套餐时不领出图任务(平台那边也不会派)
    const imageLeft = this.codexInfo.planType === 'free' ? 0 : Math.max(0, this.settings.imageLanes - count(['image']));
    return { text: textLeft, step: textLeft, image: imageLeft };
  }

  async runJob(job) {
    const abort = new AbortController();
    this.running.set(job.id, { kind: job.kind, abort });
    const t0 = Date.now();
    let body;
    try {
      const codex = await this.ensureCodex();
      const known = this.codexInfo.models.some((m) => m.id === job.model);
      const model = known ? job.model : null; // 不在这台电脑的列表里:用 Codex 自己的默认模型
      const supported = known ? this.codexInfo.models.find((m) => m.id === job.model).efforts : null;
      const effort = job.effort && (!supported || supported.includes(job.effort)) ? job.effort : null;
      const timeoutMs = Math.max(5_000, new Date(job.deadlineAt).getTime() - Date.now() - 2_000);
      if (job.kind === 'image') {
        await this.runImage(codex, job, { model, effort, timeoutMs, signal: abort.signal });
        info(`任务 ${job.id.slice(0, 8)} 完成(image,${Date.now() - t0} ms)`);
        return;
      }
      const r = await codex.runText({ ...job.payload, model, effort, timeoutMs, signal: abort.signal });
      body = { ok: true, text: r.text, model: r.model || model || '', effort: r.effort, usage: r.usage, ms: r.ms };
      info(`任务 ${job.id.slice(0, 8)} 完成(${job.kind},${Date.now() - t0} ms)`);
    } catch (e) {
      const code = e instanceof CodexError ? e.code : 'codex';
      body = { ok: false, code: abort.signal.aborted ? 'cancelled' : code, message: String(e.message ?? e).slice(0, 2000) };
      warn(`任务 ${job.id.slice(0, 8)} 失败(${body.code}):${body.message.slice(0, 200)}`);
    } finally {
      this.running.delete(job.id);
      this.wakeLoop?.();
      if (this.updating && !this.running.size) void this.maybeUpdate();
    }
    if (abort.signal.aborted) return; // 平台已经不要了
    try {
      await this.call('POST', `/api/codex-link/jobs/${job.id}/result`, body);
    } catch (e) {
      if (!(await this.handleGone(e))) warn(`交结果失败:${e.message}`);
    }
  }

  /**
   * 出图:参考图下载到连接器自己的目录(不放进 Codex 的工作目录),让 Codex 出一张,图片字节原样交给平台;
   * 平台那边认格式、量尺寸,不合格的不收。参考图用完就删;Codex 自己在 ~/.codex/generated_images 留的副本不动。
   */
  async runImage(codex, job, { model, effort, timeoutMs, signal }) {
    const dir = join(REFS, job.id);
    const refPaths = [];
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (let n = 0; n < (job.payload.refs ?? 0); n++) {
        const ref = await this.raw('GET', `/api/codex-link/jobs/${job.id}/refs/${n}`, { signal, timeoutMs: 60_000 });
        const ext = ref.mime === 'image/png' ? 'png' : ref.mime === 'image/webp' ? 'webp' : 'jpg';
        const file = join(dir, `ref-${n + 1}.${ext}`);
        writeFileSync(file, ref.bytes, { mode: 0o600 });
        refPaths.push(file);
      }
      const r = await codex.runImage({ prompt: job.payload.prompt, width: job.payload.width, height: job.payload.height, refPaths, model, effort, timeoutMs, signal });
      if (signal.aborted) return;
      try {
        await this.raw('POST', `/api/codex-link/jobs/${job.id}/image`, {
          body: r.bytes, mime: r.mime, signal, timeoutMs: 180_000,
          headers: { 'x-codex-model': r.model || model || '', 'x-codex-effort': r.effort ?? '', 'x-codex-ms': String(r.ms) },
        });
      } catch (e) {
        if (e instanceof ApiError && (e.status === 413 || e.status === 415)) throw new CodexError('rejected', e.status === 413 ? '图片太大，平台没有收' : `图片格式平台不收(${r.mime})`);
        throw e;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async heartbeatLoop() {
    let n = 0;
    while (!this.stopping.signal.aborted) {
      try {
        await this.heartbeat(n % 20 === 0); // 每 10 分钟左右把模型列表也报一次
        n++;
      } catch (e) {
        if (await this.handleGone(e)) return;
        warn(`心跳失败:${e.message}`);
      }
      await sleep(this.settings.heartbeatSec * 1000, this.stopping.signal);
    }
  }

  async pollLoop() {
    let backoff = 2_000;
    while (!this.stopping.signal.aborted) {
      const free = this.free();
      if (this.outdated || (free.text === 0 && free.image === 0 && free.step === 0)) {
        await new Promise((resolve) => { this.wakeLoop = resolve; setTimeout(resolve, this.outdated ? 600_000 : 30_000); });
        this.wakeLoop = null;
        this.outdated = false;
        continue;
      }
      try {
        if (this.codex?.liveMcp?.length) { await sleep(60_000, this.stopping.signal); await this.ensureCodex(); continue; }
        const r = await this.call('POST', '/api/codex-link/jobs/next', { free }, { timeoutMs: (this.settings.pollSec + 15) * 1000, signal: this.stopping.signal });
        backoff = 2_000;
        if (r?.job) void this.runJob(r.job);
      } catch (e) {
        if (this.stopping.signal.aborted) return;
        if (await this.handleGone(e)) return;
        if (e instanceof ApiError && e.status === 426) {
          this.outdated = true;
          warn(`连接器版本太旧,领不到任务:${e.message}`);
          continue;
        }
        warn(`领任务失败(${backoff / 1000} 秒后重试):${e.message}`);
        await sleep(backoff, this.stopping.signal);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  async run() {
    ensureDirs();
    try {
      await this.ensureCodex();
    } catch (e) {
      warn(`Codex 启动失败:${e.message}(之后领到任务时再试)`);
    }
    await Promise.all([this.heartbeatLoop(), this.pollLoop()]);
  }
}

/**
 * 换上新版本后重启:macOS 和 Linux 的后台服务在进程非正常退出时自动拉起(launchd KeepAlive、systemd Restart=on-failure),
 * 退出码 75 就行;Windows 的计划任务不会拉起,先用启动器另起一个,再退出。
 */
function restartService() {
  if (process.platform === 'win32') {
    spawn(process.execPath, [LAUNCHER, 'run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => process.exit(0), 500);
    return;
  }
  setTimeout(() => process.exit(75), 500);
}

export function loadConfig() {
  return readJson(CONFIG);
}
