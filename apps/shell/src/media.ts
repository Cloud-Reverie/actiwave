import { convertFileSrc } from "@tauri-apps/api/core";

const AWPKG = "awpkg://";

/** 不在 Tauri 里(浏览器预览,开发调播放器用):内容包目录由静态服务器提供,地址见 ?content= */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const previewBase = new URLSearchParams(typeof location !== "undefined" ? location.search : "").get("content") ?? "http://localhost:8099";

/** 内容包里的 awpkg://{key} → 本平台可加载的协议地址(macOS/iOS: awpkg://localhost/…;Windows/Android: http://awpkg.localhost/…) */
export function awpkgToPlatform(url: string): string {
  const key = url.slice(AWPKG.length);
  return inTauri ? convertFileSrc(key, "awpkg") : `${previewBase}/data/${key}`;
}

/** 深遍历 bundle,把所有 awpkg:// 地址换成本平台地址 */
export function rewriteBundle<T>(node: T): T {
  const walk = (n: unknown): unknown => {
    if (typeof n === "string") return n.startsWith(AWPKG) ? awpkgToPlatform(n) : n;
    if (Array.isArray(n)) return n.map(walk);
    if (n && typeof n === "object") return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, walk(v)]));
    return n;
  };
  return walk(node) as T;
}

export function collectMedia(bundle: unknown): string[] {
  const out = new Set<string>();
  const walk = (n: unknown): void => {
    if (typeof n === "string") {
      // 只收地址：纹样包声明里有素材的相对文件名（skin.pack.player.backdrop），不是播放器要加载的东西
      if (/^(https?:|awpkg:|asset:)/i.test(n) && /\.(mp4|webm|m4v|jpe?g|png|webp|mp3|m4a|ogg|wav)(\?|$)/i.test(decodeURIComponent(n))) out.add(n);
    } else if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") Object.values(n).forEach(walk);
  };
  walk(bundle);
  return [...out];
}
