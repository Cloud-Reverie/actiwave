"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { alpha, getOrnament } from "@actiwave/theme";
import { plaquePath } from "../scroll/shapes";
import { useSkinInfo } from "../styles-context";
import { glyphPaint, PlayerGlyph } from "./glyph";
import { usePlayerKit } from "./registry";

/** 按钮状态：normal 常态、active 悬停或键盘焦点、primary 主按钮（常驻强调填充）、locked 条件未满足 */
export type ButtonState = "normal" | "active" | "primary" | "locked";

export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** 量出按钮的像素尺寸，形状路径按真实尺寸画，端饰不被拉伸 */
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((cur) => (cur && cur.w === w && cur.h === h ? cur : { w, h }));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, size };
}

/** 名牌端饰按 26 px 高设计（长卷名牌），按钮按自身高度等比缩放 */
const CAP_DESIGN_H = 26;
/** 端饰从名牌端点向外伸出约半个高度，形状要向内让出这一段 */
const CAP_REACH = 0.5;

export interface PlayerButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> {
  state: ButtonState;
  /** rounded（现状圆角按钮）时用的整套样式；形状按钮只取其中的尺寸与排版 */
  roundedStyle: CSSProperties;
  /** 形状按钮的布局样式（宽高、字号）；不含颜色与边框。须写明 height，否则会被压成细条（P-104） */
  shapedStyle: CSSProperties;
  children: ReactNode;
}

/**
 * 播放器按钮（ADR-061 player.button）：rounded 原样输出现状按钮；其余取值复用长卷名牌的外形，
 * 纹样包追加的名牌带端饰（如唐·宫阙的如意云头）。常态半透明面板底＋强调色描边，悬停与焦点为强调色填充，
 * 条件未满足时虚线描边、文字置灰。bar 例外：只有上下两道线、不填底，主操作只加粗描边，字色不变。
 */
export function PlayerButton({ state, roundedStyle, shapedStyle, children, ...rest }: PlayerButtonProps) {
  const value = usePlayerKit().button;
  if (value === "rounded") {
    return (
      <button type="button" {...rest} style={roundedStyle}>
        {children}
      </button>
    );
  }
  return (
    <ShapedButton plaque={value} state={state} style={shapedStyle} {...rest}>
      {children}
    </ShapedButton>
  );
}

/** 名牌外形：量出元素尺寸后画名牌路径与端饰（形状按钮与提示牌共用） */
function usePlaqueShape<T extends HTMLElement>(value: string, state: ButtonState) {
  const { tokens: t, ornament } = useSkinInfo();
  const { ref, size } = useBoxSize<T>();
  const packPlaque = getOrnament(ornament)?.plaques?.[value];
  const base = packPlaque?.base ?? value;
  const cap = packPlaque?.cap;
  const locked = state === "locked";
  const active = state === "active" || state === "primary";
  // bar 只画上下两道线、不填底（同长卷 bar 名牌）：字始终压在面板底上，用 ink；主次靠加粗描边区分（P-119）
  const bar = base === "bar";
  const ground = active ? t.accent : alpha(t.surface, Math.min(1, (locked ? 0.55 : 0.8) + t.surfaceBoost));
  const line = locked ? alpha(t.hl, 0.55) : t.hl;
  const ink = locked ? t.inkMute : active && !bar ? t.onAccent : t.ink;
  const paint = glyphPaint(t, { ground, line, muted: locked });

  let shape: ReactNode = null;
  if (size && size.w > 0 && size.h > 0) {
    const { w, h } = size;
    const inset = cap ? h * CAP_REACH : 1;
    const pw = Math.max(0, w - inset * 2);
    const ph = h - 2;
    const scale = ph / CAP_DESIGN_H;
    const d = plaquePath(base, w / 2, 1, pw, ph);
    shape = (
      <svg aria-hidden="true" width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}>
        {/* bar 的底板常直接压在成片上（选项、结局页）：不透明度不低于配色推导的下限，亮画面上字仍读得出 */}
        {bar && <rect x={inset} y={1} width={pw} height={ph} fill={alpha(t.surface, Math.max(0.55, t.overlayAlpha))} />}
        <path d={d} fill={bar ? "none" : ground} stroke={line} strokeWidth={active ? 1.6 : 1.2} strokeDasharray={locked ? "4 3" : undefined} />
        {cap && (
          <>
            <PlayerGlyph glyph={cap} paint={paint} transform={`translate(${inset},${h / 2}) scale(${scale})`} />
            <PlayerGlyph glyph={cap} paint={paint} transform={`translate(${w - inset},${h / 2}) scale(${-scale},${scale})`} />
          </>
        )}
      </svg>
    );
  }
  return { ref, shape, ink, locked };
}

/**
 * 不可点的名牌（ADR-063 出场卡上的名字、收录提示）：外形同 PlayerButton 的当前取值；
 * rounded 时用调用方给的圆角样式。
 */
export function PlayerPlate({ roundedStyle, shapedStyle, children, ...rest }: Omit<HTMLAttributes<HTMLDivElement>, "style"> & { roundedStyle: CSSProperties; shapedStyle: CSSProperties; children: ReactNode }) {
  const value = usePlayerKit().button;
  if (value === "rounded") {
    return (
      <div {...rest} style={roundedStyle}>
        {children}
      </div>
    );
  }
  return (
    <ShapedPlate plaque={value} style={shapedStyle} {...rest}>
      {children}
    </ShapedPlate>
  );
}

function ShapedPlate({ plaque, style, children, ...rest }: Omit<HTMLAttributes<HTMLDivElement>, "style"> & { plaque: string; style: CSSProperties; children: ReactNode }) {
  const { ref, shape, ink } = usePlaqueShape<HTMLDivElement>(plaque, "normal");
  return (
    <div ref={ref} {...rest} style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, color: ink, ...style }}>
      {shape}
      <span style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 8 }}>{children}</span>
    </div>
  );
}

function ShapedButton({
  plaque: value,
  state,
  style,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> & { plaque: string; state: ButtonState; style: CSSProperties; children: ReactNode }) {
  const { ref, shape, ink, locked } = usePlaqueShape<HTMLButtonElement>(value, state);

  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        padding: 0,
        border: 0,
        background: "none",
        color: ink,
        fontFamily: "inherit",
        cursor: locked ? "not-allowed" : "pointer",
        ...style,
      }}
    >
      {shape}
      <span style={{ position: "relative", display: "inline-flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>{children}</span>
    </button>
  );
}
