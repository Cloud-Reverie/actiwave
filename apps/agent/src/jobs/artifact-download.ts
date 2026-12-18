import { Agent, fetch } from 'undici';

/**
 * 渠道产物(图片/视频)的下载限时。
 *
 * 有的渠道把签名链接放在国内对象存储(例如 MiniMax-H3-Image 的 SenseCore OSS),
 * 从海外服务器建连常要 6~25 秒,还会丢包;Node 内置 fetch 的建连超时只有 10 秒,会一直失败到链接过期。
 * 所以产物下载用单独的连接池:建连 60 秒,等响应头、两段数据之间各 120 秒,整次下载 10 分钟封顶。
 * 失败只抛普通错误,由执行层每 30 秒重试下载,不会重新生成。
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

export function createArtifactDownloader(limits: ArtifactDownloadLimits = ARTIFACT_DOWNLOAD_LIMITS): ArtifactDownloader {
  const dispatcher = new Agent({ connect: { timeout: limits.connectMs }, headersTimeout: limits.idleMs, bodyTimeout: limits.idleMs });
  return async (url, signal) => {
    const total = AbortSignal.timeout(limits.totalMs);
    try {
      const response = await fetch(url, { dispatcher, signal: AbortSignal.any([signal, total]) });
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

export const downloadArtifact = createArtifactDownloader();
