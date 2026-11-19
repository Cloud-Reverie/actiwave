import { convertFileSrc } from "@tauri-apps/api/core";

const AWPKG = "awpkg://";

/** 内容包里的 awpkg://{key} → 本平台可加载的协议地址(macOS/iOS: awpkg://localhost/…;Windows/Android: http://awpkg.localhost/…) */
export function awpkgToPlatform(url: string): string {
  return convertFileSrc(url.slice(AWPKG.length), "awpkg");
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
      if (/\.(mp4|webm|m4v|jpe?g|png|webp|mp3|m4a|ogg|wav)(\?|$)/i.test(decodeURIComponent(n))) out.add(n);
    } else if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") Object.values(n).forEach(walk);
  };
  walk(bundle);
  return [...out];
}
