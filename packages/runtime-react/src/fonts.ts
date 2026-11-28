"use client";
/**
 * 发布包自带的网页字体（A3b）：用 FontFace 注册第一款，返回可用的字体名。
 * 字体加载期间先用主题的系统字体栈（font-display: swap 等效），加载失败也只是退回系统字体。
 * 同一地址只注册一次（多次挂载、回廊切换不重复下载）。
 */
import { useEffect, useState } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";

const registered = new Map<string, Promise<boolean>>();

function register(family: string, url: string): Promise<boolean> {
  const key = `${family}|${url}`;
  let pending = registered.get(key);
  if (!pending) {
    pending =
      typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts
        ? Promise.resolve(false)
        : new FontFace(family, `url(${JSON.stringify(url)})`, { display: "swap" })
            .load()
            .then((face) => {
              document.fonts.add(face);
              return true;
            })
            .catch(() => false);
    registered.set(key, pending);
  }
  return pending;
}

export function useBundleFont(fonts: PlayBundle["fonts"]): string | null {
  const font = fonts?.[0];
  const family = font?.family ?? null;
  const url = font?.url ?? null;
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    if (!family || !url) return;
    let alive = true;
    void register(family, url).then((ok) => {
      if (alive && ok) setReady(family);
    });
    return () => {
      alive = false;
    };
  }, [family, url]);
  return ready && ready === family ? family : null;
}
