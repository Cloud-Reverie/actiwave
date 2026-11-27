/**
 * 网页播放页的游玩埋点(ADR-062):攒批上报,匿名。
 * - 会话 id 每次打开播放页随机生成一份,只在内存里,不落本地存储、不跨作品。
 * - 浏览器开了「请勿追踪」或全局隐私控制(GPC)时完全不上报。
 * - 满 PLAY_EVENT_BATCH_MAX 条或 10 秒发一次;页面隐藏或关闭时把剩下的发出去(keepalive)。
 * - 上报失败静默丢弃,不重试,不影响游玩。
 * - 首屏加载时长每个实例只记一次(trackLoad),开发模式重复挂载不会记两次。
 */
import { PLAY_EVENT_BATCH_MAX, type PlayEvent, type PlayEventBatch } from "@actiwave/api";

export const PLAY_FLUSH_MS = 10_000;

export interface PlayTelemetry {
  track: (event: PlayEvent) => void;
  trackLoad: (ms: number) => void;
  flush: () => void;
  dispose: () => void;
}

type Send = (workId: string, batch: PlayEventBatch) => Promise<void> | void;

interface Env {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

/** 浏览器是否要求不追踪 */
export function trackingRefused(env: Env | undefined): boolean {
  return env?.doNotTrack === "1" || env?.globalPrivacyControl === true;
}

const NOOP: PlayTelemetry = { track: () => undefined, trackLoad: () => undefined, flush: () => undefined, dispose: () => undefined };

export function createPlayTelemetry(opts: {
  workId: string;
  version: number;
  send: Send;
  env?: Env;
  session?: string;
  /** 监听页面隐藏与关闭(测试传 null) */
  target?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
}): PlayTelemetry {
  if (trackingRefused(opts.env)) return NOOP;
  const session = opts.session ?? crypto.randomUUID();
  let queue: PlayEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let listening = false;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    while (queue.length) {
      const events = queue.slice(0, PLAY_EVENT_BATCH_MAX);
      queue = queue.slice(PLAY_EVENT_BATCH_MAX);
      try {
        void Promise.resolve(opts.send(opts.workId, { version: opts.version, session, platform: "web", events })).catch(() => undefined);
      } catch {
        // 丢了就丢了
      }
    }
  };
  const onHide = () => {
    if (typeof document === "undefined" || document.visibilityState === "hidden") flush();
  };
  const target = opts.target === undefined ? (typeof window === "undefined" ? null : window) : opts.target;
  const listen = (on: boolean) => {
    if (!target || listening === on) return;
    listening = on;
    target[on ? "addEventListener" : "removeEventListener"]("pagehide", flush);
    target[on ? "addEventListener" : "removeEventListener"]("visibilitychange", onHide);
  };

  let loadSent = false;
  return {
    trackLoad(ms) {
      if (loadSent) return;
      loadSent = true;
      this.track({ type: "load", ms: Math.max(0, Math.round(ms)) });
    },
    track(event) {
      listen(true);
      queue.push(event);
      if (queue.length >= PLAY_EVENT_BATCH_MAX) flush();
      else if (!timer) timer = setTimeout(flush, PLAY_FLUSH_MS);
    },
    flush,
    /** 发出剩余事件并摘掉页面监听;之后再 track 会重新挂上(React 开发模式会卸载再挂载一次) */
    dispose() {
      flush();
      listen(false);
    },
  };
}
