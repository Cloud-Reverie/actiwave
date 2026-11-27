"use client";
import { useEffect, useRef, type RefObject } from "react";
import { getOrnament } from "@actiwave/theme";
import { useSkinInfo } from "../styles-context";
import { glyphPaint, PlayerGlyph } from "./glyph";

/** 系统要求减少动效 */
export const prefersReducedMotion = () => typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/** 推近幅度与时长（A9）：20 秒内放大约 4% */
export const BREATH_SCALE = 1.04;
export const BREATH_MS = 20_000;

/**
 * 选择时画面「呼吸」：选择卡等待期间缓慢推近停帧画面。只对有主题的作品生效（无主题作品保持改版前的静止画面），
 * 减少动效时不做。target 是画面层（背景、视频、立绘），不含字幕、HUD 与选择卡。
 */
export function useBreath(target: RefObject<HTMLElement | null>, active: boolean) {
  const { theme } = useSkinInfo();
  const on = active && !!theme;
  useEffect(() => {
    const el = target.current;
    if (!on || !el || typeof el.animate !== "function" || prefersReducedMotion()) return;
    const anim = el.animate([{ transform: "scale(1)" }, { transform: `scale(${BREATH_SCALE})` }], { duration: BREATH_MS, easing: "ease-out", fill: "forwards" });
    return () => anim.cancel();
  }, [on, target]);
}

/** 确定的伪随机：同一序号总是同一位置，截图可复现 */
const unit = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * 纹样包的氛围动效层（唐·宫阙为飘升的灯火）：粒子图形按确定位置撒开，用 Web Animations 做缓慢的位移与明灭，
 * 只动 transform 与 opacity，交给合成层。减少动效时整层不显示。
 */
export function Ambience() {
  const { tokens, ornament } = useSkinInfo();
  const ambient = getOrnament(ornament)?.player?.ambient;
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = box.current;
    if (!root || !ambient) return;
    const anims = [...root.children].map((child, i) => {
      const el = child as HTMLElement;
      if (typeof el.animate !== "function") return null;
      const dur = 9000 + unit(i, 3) * 7000;
      const drift = ambient.motion === "rise" ? -18 : ambient.motion === "fall" ? 18 : 0;
      const frames: Keyframe[] =
        ambient.motion === "twinkle"
          ? [{ opacity: 0.2 }, { opacity: 1 }, { opacity: 0.2 }]
          : [
              { transform: "translate(0, 0)", opacity: 0 },
              { opacity: 1, offset: 0.2 },
              { opacity: 1, offset: 0.75 },
              { transform: `translate(${(unit(i, 5) - 0.5) * 6}vw, ${drift}vh)`, opacity: 0 },
            ];
      return el.animate(frames, { duration: dur, delay: -unit(i, 7) * dur, iterations: Infinity, easing: "linear" });
    });
    return () => anims.forEach((a) => a?.cancel());
  }, [ambient]);
  if (!ambient || prefersReducedMotion()) return null;
  const paint = glyphPaint(tokens, { ground: "none", line: tokens.hl });
  return (
    <div ref={box} aria-hidden="true" style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none", zIndex: 3 }}>
      {Array.from({ length: Math.min(ambient.count, 40) }, (_, i) => {
        const size = 14 + unit(i, 1) * 14;
        return (
          <svg
            key={i}
            width={size}
            height={size}
            viewBox="-8 -8 16 16"
            style={{ position: "absolute", left: `${unit(i, 2) * 100}%`, top: `${30 + unit(i, 4) * 65}%`, overflow: "visible", opacity: 0 }}
          >
            <PlayerGlyph glyph={ambient.glyph} paint={paint} />
          </svg>
        );
      })}
    </div>
  );
}
