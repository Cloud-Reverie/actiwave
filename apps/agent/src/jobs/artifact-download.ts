import { Agent, fetch, type Response } from 'undici';
import { log } from '../log';

/**
 * 渠道产物(图片/视频)的下载限时。
 *
 * 有的渠道把签名链接放在国内对象存储(例如 MiniMax-H3-Image 的 SenseCore OSS),
 * 从海外服务器建连常要 6~25 秒,还会丢包;Node 内置 fetch 的建连超时只有 10 秒,会一直失败到链接过期。
 * 所以产物下载用单独的连接池:建连 60 秒,等响应头、两段数据之间各 120 秒,整次下载 10 分钟封顶。
 * 失败只抛普通错误,由执行层每 30 秒重试下载,不会重新生成。
 *
 * 放宽限时也救不回来的线路(2026-12-18 实测美国到 SenseCore OSS 握手 10 次全失败),配置了中转就走中转:
 * 名单里的域名先交给中转(apps/artifact-relay,部署在新加坡)代下;中转自己出错或连不上时退回直连。
 */
export interface ArtifactDownloadLimits {
  connectMs: number;
  idleMs: number;
  totalMs: number;
}

export const ARTIFACT_DOWNLOAD_LIMITS: ArtifactDownloadLimits = { connectMs: 60_000, idleMs: 120_000, totalMs: 10 * 60_000 };

export type ArtifactDownload =
  | { ok: true; body: Uint8Array; mime: string }
  | { ok: false; status: number };

export type ArtifactDownloader = (url: string, signal: AbortSignal) => Promise<ArtifactDownload>;

/** 下载中转:url = 中转根地址,token = 共享令牌,hosts = 走中转的域名(".a.cn" 表示它和它的子域) */
export interface ArtifactRelay {
  url: string;
  token: string;
  hosts: string[];
}

/** ARTIFACT_RELAY_URL / ARTIFACT_RELAY_TOKEN / ARTIFACT_RELAY_HOSTS 三项齐了才启用 */
export function relayFromEnv(env: Record<string, string | undefined>): ArtifactRelay | undefined {
  const url = env.ARTIFACT_RELAY_URL?.trim().replace(/\/+$/, '');
  const token = env.ARTIFACT_RELAY_TOKEN?.trim();
  const hosts = (env.ARTIFACT_RELAY_HOSTS ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
  return url && token && hosts.length > 0 ? { url, token, hosts } : undefined;
}

export function hostMatches(host: string, patterns: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return patterns.some(p => (p.startsWith('.') ? h === p.slice(1) || h.endsWith(p) : h === p));
}

function relayTarget(url: string, relay: ArtifactRelay | undefined): boolean {
  if (!relay) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hostMatches(parsed.hostname, relay.hosts);
  } catch {
    return false;
  }
}

export function createArtifactDownloader(limits: ArtifactDownloadLimits = ARTIFACT_DOWNLOAD_LIMITS, relay?: ArtifactRelay): ArtifactDownloader {
  const dispatcher = new Agent({ connect: { timeout: limits.connectMs }, headersTimeout: limits.idleMs, bodyTimeout: limits.idleMs });

  /** 中转回的是上游的响应(带 x-relay-upstream)就用它;中转自己出错、连不上返回 undefined,调用方退回直连 */
  async function viaRelay(url: string, relay: ArtifactRelay, signal: AbortSignal): Promise<Response | undefined> {
    const host = new URL(url).hostname;
    try {
      const response = await fetch(`${relay.url}/fetch`, {
        method: 'POST', dispatcher, signal,
        headers: { authorization: `Bearer ${relay.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (response.headers.get('x-relay-upstream') === '1') return response;
      await response.body?.cancel().catch(() => undefined);
      log.warn('产物下载中转出错,改为直连', { host, status: response.status, error: response.headers.get('x-relay-error') });
    } catch (error) {
      if (signal.aborted) throw error;
      log.warn('产物下载中转连不上,改为直连', { host, error: rootCause(error) });
    }
    return undefined;
  }

  return async (url, signal) => {
    const total = AbortSignal.timeout(limits.totalMs);
    try {
      const combined = AbortSignal.any([signal, total]);
      const relayed = relay && relayTarget(url, relay) ? await viaRelay(url, relay, combined) : undefined;
      const response = relayed ?? await fetch(url, { dispatcher, signal: combined });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, status: response.status };
      }
      const body = new Uint8Array(await response.arrayBuffer());
      return { ok: true, body, mime: response.headers.get('content-type')?.split(';')[0]?.trim() ?? '' };
    } catch (error) {
      // 租约失效等外部中止原样抛出,让执行层按原因处理
      if (signal.aborted) throw signal.reason ?? error;
      const reason = total.aborted ? `超过 ${limits.totalMs / 1000} 秒` : rootCause(error);
      throw new Error(`产物下载失败(${reason}),稍后自动重试,不会重新生成`);
    }
  };
}

/** undici 把真正原因放在 cause 链里("fetch failed" → ConnectTimeoutError 等):取错误码,没有就取最里层的信息 */
function rootCause(error: unknown): string {
  let current: unknown = error;
  let message = error instanceof Error ? error.message : String(error);
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
    if (current.message) message = current.message;
    current = current.cause;
  }
  return message;
}

let defaultDownloader: ArtifactDownloader | undefined;

/** 进程级下载器:第一次用时按环境变量建(agent 入口先加载 .env,再用到这里) */
export const downloadArtifact: ArtifactDownloader = (url, signal) =>
  (defaultDownloader ??= createArtifactDownloader(ARTIFACT_DOWNLOAD_LIMITS, relayFromEnv(process.env)))(url, signal);
