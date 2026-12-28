"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { BeatTransition } from "../view";

/**
 * 舞台部件（各版式共用）：背景过渡、立绘淡入、回廊图标。
 */

// ---------- 画面过渡(拍的 transition:fade 交叉淡化 / cut 硬切 / black 黑场,黑场由舞台层盖黑处理) ----------

export const FADE_MS = 500;
export const BLACK_MS = 600;

/**
 * 背景图层:换图时新图在旧图之上加载,加载完成后淡入,淡入结束再移除旧图(不闪黑、不露底)。
 * 首次挂载直接显示(开局/读档不做过渡);cut/black 直接替换(black 的渐亮由舞台盖黑完成)。
 */
export function Backdrop({ url, mode, style }: { url: string; mode: BeatTransition; style: CSSProperties }) {
  const seq = useRef(0);
  const [layers, setLayers] = useState<{ id: number; url: string; shown: boolean }[]>(() => [{ id: 0, url, shown: true }]);
  useEffect(() => {
    setLayers((ls) => {
      const top = ls[ls.length - 1];
      if (top?.url === url) return ls;
      const id = ++seq.current;
      if (mode !== "fade") return [{ id, url, shown: true }];
      return [...ls.filter((l) => l.shown).slice(-1), { id, url, shown: false }];
    });
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在换图时安排
  // 缓存命中时 onLoad 早于首帧绘制:隔两帧再显示,保证透明起点被画出、过渡真的发生;
  // 淡入结束(transitionend)后清掉旧层;后台标签页里它可能不触发,计时器兜底
  const settle = (id: number) => setLayers((ls) => (ls[ls.length - 1]?.id === id && ls.length > 1 ? ls.filter((l) => l.id === id) : ls));
  const reveal = (id: number) =>
    afterPaint(() => {
      setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, shown: true } : l)));
      setTimeout(() => settle(id), FADE_MS + 400);
    });
  return (
    <>
      {layers.map((l) => (
        <img
          key={l.id}
          src={l.url}
          alt=""
          style={{ ...style, opacity: l.shown ? 1 : 0, transition: `opacity ${FADE_MS}ms ease` }}
          onLoad={() => !l.shown && reveal(l.id)}
          onError={() => !l.shown && reveal(l.id)}
          onTransitionEnd={() => l.shown && settle(l.id)}
        />
      ))}
    </>
  );
}

/**
 * 两帧之后执行:让元素的初始状态先被绘制,CSS 过渡才会生效。
 * 页面在后台时 requestAnimationFrame 不运行,用计时器兜底,两者先到者执行一次。
 */
export function afterPaint(fn: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => requestAnimationFrame(run));
  setTimeout(run, 60);
}

/** 立绘:进场淡入(加载完成后开始);硬切时直接显示 */
export function FadeInImg({ src, alt, style, instant }: { src: string; alt: string; style: CSSProperties; instant: boolean }) {
  const [shown, setShown] = useState(instant);
  return (
    <img
      src={src}
      alt={alt}
      style={{ ...style, opacity: shown ? 1 : 0, transition: instant ? "none" : "opacity 300ms ease" }}
      onLoad={() => !shown && afterPaint(() => setShown(true))}
      onError={() => !shown && afterPaint(() => setShown(true))}
    />
  );
}

/** 游戏内菜单的回廊图标:一段展开的长卷 */
export function GalleryIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d="M2,4h3v8H2zM11,4h3v8h-3zM5,8h6" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinejoin: "round" }} />
    </svg>
  );
}

/** 图鉴图标（HUD，ADR-063）：一本翻开的书，与回廊图标同规格 */
export function CodexIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d="M8,4.6C6.4,3.4 4,3.1 2,3.6v8.8c2,-0.5 4.4,-0.2 6,1c1.6,-1.2 4,-1.5 6,-1V3.6c-2,-0.5 -4.4,-0.2 -6,1zM8,4.6v8.8" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinejoin: "round" }} />
    </svg>
  );
}

/**
 * 声音图标（游戏内控件）：喇叭加两道声波，静音时声波换成一道斜线。
 * 与回廊图标同规格、跟随文字色；不用 emoji（各平台字形与颜色不一，也不随主题变色）。
 */
export function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d="M2,6.2h2.2l3.3,-2.6v8.8l-3.3,-2.6H2z" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinejoin: "round" }} />
      <path d={muted ? "M10.2,5.8l4,4.4M14.2,5.8l-4,4.4" : "M10,6a2.8,2.8 0 0 1 0,4M11.9,4.2a5.4,5.4 0 0 1 0,7.6"} style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }} />
    </svg>
  );
}

/** 关闭 / 结束图标：两道交叉线，与回廊图标同规格；替代随字体变形的「✕」字符 */
export function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d="M3.5,3.5l9,9M12.5,3.5l-9,9" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }} />
    </svg>
  );
}

/** 游戏内控件的开关图标（ADR-100）：收起时三道横线，展开时一个朝右的尖角（往右收回去）；与关闭叉分得开，不会当成结束游戏 */
export function ControlsToggleIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d={open ? "M6,3.2l4.8,4.8L6,12.8" : "M2.5,4h11M2.5,8h11M2.5,12h11"} style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" }} />
    </svg>
  );
}

/** 设置图标（HUD，A8）：与回廊图标同规格 */
export function SettingsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <circle cx="8" cy="8" r="2.2" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4 }} />
      <path d="M8,1.5v2M8,12.5v2M1.5,8h2M12.5,8h2M3.4,3.4l1.4,1.4M11.2,11.2l1.4,1.4M3.4,12.6l1.4,-1.4M11.2,4.8l1.4,-1.4" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }} />
    </svg>
  );
}
