/**
 * 媒体自检:在每个平台的 WebView 里逐个加载作品的图片/视频,验证
 *   协议可达、解码、Range 拖动、无手势有声自动播放、A/B 双缓冲交替播放。
 * 结果打到 console(移动端经 Tauri 日志进 logcat / 系统日志)并回传 Rust 打印到 stdout。
 */
import { invoke } from "@tauri-apps/api/core";
import { collectMedia } from "./media";

export interface MediaResult {
  url: string;
  kind: "image" | "video" | "audio";
  ok: boolean;
  ms: number;
  detail: string;
}

export interface SelfTestReport {
  userAgent: string;
  media: MediaResult[];
  autoplayWithSound: string;
  autoplayMuted: string;
  abSwap: string;
  totalMs: number;
}

const timeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} 超时 ${ms}ms`)), ms))]);

function loadImage(url: string): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(`${img.naturalWidth}x${img.naturalHeight}`);
    img.onerror = () => rej(new Error("image error"));
    img.src = url;
  });
}

function once(el: HTMLMediaElement, ev: string): Promise<void> {
  return new Promise((res, rej) => {
    const ok = () => { cleanup(); res(); };
    const bad = () => { cleanup(); rej(new Error(`media error code=${el.error?.code} ${el.error?.message ?? ""}`)); };
    const cleanup = () => { el.removeEventListener(ev, ok); el.removeEventListener("error", bad); };
    el.addEventListener(ev, ok);
    el.addEventListener("error", bad);
  });
}

async function probeVideo(url: string): Promise<string> {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(v);
  v.src = url;
  // 1) 仅预加载(播放器预取下一拍依赖它):iOS 不播放就不取数据,这里单独记一笔
  let preload = "是";
  try {
    await timeout(once(v, "loadeddata"), 3000, "preload");
  } catch {
    preload = "否";
    // 2) 静音播放触发加载,再暂停
    await timeout(v.play(), 10000, "play");
    v.pause();
    if (v.readyState < 2) await timeout(once(v, "loadeddata"), 10000, "loadeddata");
  }
  const dur = v.duration;
  // Range:跳到中段,能 seeked 说明协议的 206 分段生效
  v.currentTime = Math.max(0, dur / 2);
  await timeout(once(v, "seeked"), 10000, "seek");
  const res = `${v.videoWidth}x${v.videoHeight} ${dur.toFixed(1)}s seek→${v.currentTime.toFixed(1)}s 预加载:${preload}`;
  v.removeAttribute("src");
  v.load();
  v.remove();
  return res;
}

async function tryAutoplay(url: string, muted: boolean): Promise<string> {
  const v = document.createElement("video");
  v.muted = muted;
  v.playsInline = true;
  v.src = url;
  document.body.appendChild(v);
  v.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
  try {
    await timeout(v.play(), 10000, "play");
    await new Promise((r) => setTimeout(r, 600));
    return `允许(播放到 ${v.currentTime.toFixed(2)}s)`;
  } catch (e) {
    return `拒绝:${(e as Error).name} ${(e as Error).message}`;
  } finally {
    v.pause();
    v.remove();
  }
}

/** 模拟播放器的 A/B 双缓冲:两个元素交替各播一段,第二段由程序触发(无手势) */
async function abSwap(urls: string[]): Promise<string> {
  if (urls.length < 2) return "跳过(视频少于 2 段)";
  const [a, b] = [document.createElement("video"), document.createElement("video")];
  for (const v of [a, b]) {
    v.playsInline = true;
    v.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.appendChild(v);
  }
  const log: string[] = [];
  try {
    for (let i = 0; i < 4; i++) {
      const v = i % 2 ? b : a;
      v.src = urls[i % urls.length]!;
      try {
        await timeout(v.play(), 10000, "play");
        await new Promise((r) => setTimeout(r, 400));
        log.push(`#${i}:${v.muted ? "静音" : "有声"}✓`);
      } catch (e) {
        log.push(`#${i}:✗${(e as Error).name}`);
      }
      v.pause();
    }
  } finally {
    a.remove();
    b.remove();
  }
  return log.join(" ");
}

export async function runSelfTest(bundle: unknown): Promise<SelfTestReport> {
  const t0 = performance.now();
  const urls = collectMedia(bundle);
  const media: MediaResult[] = [];
  for (const url of urls) {
    const kind: MediaResult["kind"] = /\.(mp4|webm|m4v)/i.test(decodeURIComponent(url)) ? "video" : /\.(mp3|m4a|ogg|wav)/i.test(url) ? "audio" : "image";
    const s = performance.now();
    try {
      const detail = kind === "image" ? await timeout(loadImage(url), 10000, "image") : await probeVideo(url);
      media.push({ url, kind, ok: true, ms: Math.round(performance.now() - s), detail });
    } catch (e) {
      media.push({ url, kind, ok: false, ms: Math.round(performance.now() - s), detail: (e as Error).message });
    }
  }
  const videos = urls.filter((u) => /\.(mp4|webm|m4v)/i.test(decodeURIComponent(u)));
  const report: SelfTestReport = {
    userAgent: navigator.userAgent,
    media,
    autoplayWithSound: videos[0] ? await tryAutoplay(videos[0], false) : "无视频",
    autoplayMuted: videos[0] ? await tryAutoplay(videos[0], true) : "无视频",
    abSwap: await abSwap(videos),
    totalMs: Math.round(performance.now() - t0),
  };
  const ok = media.filter((m) => m.ok).length;
  const summary = `[selftest] ${ok}/${media.length} 媒体可用;有声自动播放=${report.autoplayWithSound};静音自动播放=${report.autoplayMuted};AB=${report.abSwap};${report.totalMs}ms`;
  console.log(summary);
  await invoke("report", { text: JSON.stringify(report) }).catch(() => undefined);
  return report;
}
