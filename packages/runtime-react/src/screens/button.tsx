"use client";
import { Children, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { alpha, getOrnament, packFileGroup, type OrnamentShape, type PlayerTokens } from "@actiwave/theme";
import { plaquePath } from "../scroll/shapes";
import { useSkinInfo } from "../styles-context";
import { glyphPaint, MetalGradient, metalPaint, PlayerGlyph } from "./glyph";
import { usePlayerKit } from "./registry";
import { nineSlice } from "./nine-slice";

/** 按钮状态：normal 常态、active 悬停或键盘焦点、primary 主按钮（常驻强调填充）、locked 条件未满足 */
export type ButtonState = "normal" | "active" | "primary" | "locked";

export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * 量出按钮的像素尺寸，形状路径按真实尺寸画，端饰不被拉伸。
 * minH 是样式里的 min-height（px，没写为 0）：字多折行把按钮撑高时，端饰仍按这个单行高度定大小。
 */
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; minH: number } | null>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const minH = typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(el).minHeight) || 0 : 0;
      setSize((cur) => (cur && cur.w === w && cur.h === h && cur.minH === minH ? cur : { w, h, minH }));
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
function usePlaqueShape<T extends HTMLElement>(value: string, state: ButtonState, labelW?: number) {
  const { tokens: t, ornament, files } = useSkinInfo();
  const { ref, size } = useBoxSize<T>();
  const uid = useId().replace(/:/g, "");
  const pack = getOrnament(ornament);
  const packPlaque = pack?.plaques?.[value];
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
    const { w, h, minH } = size;
    // 端饰按单行高度定大小：选项字多折成两三行时按钮变高，端饰若跟着放大会向内压到字上（P-128）
    const capBox = minH > 0 ? Math.min(h, minH) : h;
    const inset = cap ? capBox * CAP_REACH : 1;
    const pw = Math.max(0, w - inset * 2);
    const ph = h - 2;
    const scale = (capBox - 2) / CAP_DESIGN_H;
    const art = pack?.player?.plate;
    const plateUrls = art && art.plaque === value ? packFileGroup(files, { normal: art.normal, active: art.active }) : undefined;
    if (art && plateUrls) {
      // 主按钮有自己的一张（外形不同、自带切片）就用它，否则与悬停同用高亮那张。
      // 那张两端花饰较宽：按钮放不下文字（字会压到花饰上）时也退回高亮那张
      const pa = art.primary;
      const fits = pa && labelW !== undefined && labelW + ((pa.slice[1] + pa.slice[3]) * h) / pa.size[1] <= w;
      const primaryUrl = pa ? files?.[pa.file] : undefined;
      const primary = state === "primary" && pa && fits && primaryUrl ? { ...pa, url: primaryUrl } : undefined;
      const geo = primary ?? { size: art.size, slice: art.slice, url: active ? plateUrls.active : plateUrls.normal };
      shape = <BitmapPlate geo={geo} h={h} locked={locked} />;
      return { ref, shape, ink: locked ? t.inkMute : active ? t.onAccent : t.ink, locked };
    }
    const d = plaquePath(base, w / 2, 1, pw, ph);
    if (pack?.finish === "metal" && !bar) {
      shape = <MetalPlaque uid={uid} band={base === "notched"} d={d} w={w} h={h} inset={inset} scale={scale} cap={cap} ground={ground} line={line} active={active} locked={locked} paint={paint} t={t} />;
      return { ref, shape, ink, locked };
    }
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
 * 位图铭牌（ADR-072 补充）：纹样包给的透明底位图按九宫格铺满按钮，切片按按钮高度等比缩放；
 * 上下边按 round 平铺（饰钉不变形），左右边与中间拉伸。条件未满足时去色压暗。
 * edge: "stretch" 时上下边也拉伸（书签下沿的 V 形缺口平铺会变成两个）。
 */
export function BitmapPlate({ geo, h, locked, edge = "round" }: { geo: { url: string; size: [number, number]; slice: [number, number, number, number] }; h: number; locked: boolean; edge?: "round" | "stretch" }) {
  const { url } = geo;
  const k = h / geo.size[1];
  const [top, right, bottom, left] = geo.slice;
  const layer = (fill: boolean): CSSProperties => ({
    position: "absolute",
    inset: 0,
    // 中间（面板）只能拉伸，平铺会有接缝；上下边要平铺，饰钉才不被拉扁。所以分两层：底层整张拉伸带中间，上层只画边与角、上下边平铺
    ...nineSlice({ url, slice: geo.slice, width: [top * k, right * k, bottom * k, left * k], fill, repeat: fill || edge === "stretch" ? "stretch" : "round stretch" }),
  });
  return (
    <span aria-hidden="true" style={{ position: "absolute", inset: 0, pointerEvents: "none", filter: locked ? "grayscale(0.85) brightness(0.65)" : undefined, opacity: locked ? 0.75 : undefined }}>
      <span style={layer(true)} />
      <span style={layer(false)} />
    </span>
  );
}

/**
 * 金属质感的名牌（纹样包 finish: metal，ADR-072）：底板上亮下暗，外框与内框是金属渐变描边，
 * 下方垫一道暗影、上方压一道细高光，端饰同样处理；整体带一层投影。置灰时退回平涂虚线。
 */
function MetalPlaque({ uid, band, d, w, h, inset, scale, cap, ground, line, active, locked, paint, t }: {
  uid: string; band: boolean; d: string; w: number; h: number; inset: number; scale: number; cap?: { shapes: OrnamentShape[] };
  ground: string; line: string; active: boolean; locked: boolean; paint: ReturnType<typeof glyphPaint>; t: PlayerTokens;
}) {
  const metal = `pm${uid}`;
  const capMetal = `pc${uid}`;
  const fill = `pf${uid}`;
  const bandId = `pb${uid}`;
  const shadow = alpha("#000000", 0.55);
  const highlight = alpha("#fff6dc", locked ? 0 : 0.42);
  const stroke = locked ? line : `url(#${metal})`;
  const capPaint = metalPaint(paint, capMetal, locked);
  return (
    <svg aria-hidden="true" width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none", filter: `drop-shadow(0 2px 3px ${alpha("#000000", 0.6)})` }}>
      <defs>
        <MetalGradient id={metal} color={t.hl} from={[0, 0]} to={[0, h]} />
        <MetalGradient id={bandId} color={t.hl} dim={0.55} from={[0, 0]} to={[0, h]} />
        <MetalGradient id={capMetal} color={t.hl} from={[0, -CAP_DESIGN_H / 2]} to={[0, CAP_DESIGN_H / 2]} />
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity={active ? 0.18 : 0.08} />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity={0} />
          <stop offset="1" stopColor="#000000" stopOpacity={0.32} />
        </linearGradient>
      </defs>
      <path d={d} transform="translate(0,1)" fill="none" stroke={shadow} strokeWidth={active ? 3 : 2.6} />
      <path d={d} fill={ground} />
      <path d={d} fill={`url(#${fill})`} />
      {/* 双线铭框：外框与内框之间填一道铜带，像铸出来的厚框 */}
      {band ? <path d={d} fillRule="evenodd" fill={locked ? "none" : `url(#${bandId})`} /> : null}
      <path d={d} fill="none" stroke={stroke} strokeWidth={active ? 2 : 1.7} strokeDasharray={locked ? "4 3" : undefined} />
      {!locked ? <path d={d} transform="translate(0,-0.6)" fill="none" stroke={highlight} strokeWidth={0.5} /> : null}
      {cap && (
        <>
          <PlayerGlyph glyph={cap} paint={capPaint} bevel={locked ? undefined : { shadow, highlight }} transform={`translate(${inset},${h / 2}) scale(${scale})`} />
          <PlayerGlyph glyph={cap} paint={capPaint} bevel={locked ? undefined : { shadow, highlight }} transform={`translate(${w - inset},${h / 2}) scale(${-scale},${scale})`} />
        </>
      )}
    </svg>
  );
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

/**
 * 形状按钮里的一段文字(P-129):内容区要换行(条件提示另起一行),文字若按整句的宽度排,
 * 一长就整段挤到下一行,把前面的「▸」「🔒」甩在上一行。文字从零宽起排、长到整句宽为止:
 * 先和前面的小标记排在同一行,放不下就在自己的宽度里折行;短的不撑满,整组照样居中
 */
const TEXT_ITEM: CSSProperties = { flex: "1 1 0%", minWidth: 0, maxWidth: "max-content" };

/** 直接写在按钮里的文字包成 TEXT_ITEM;元素(标记、提示)原样 */
function textItems(children: ReactNode): ReactNode {
  return Children.map(children, (c) => (typeof c === "string" || typeof c === "number" ? <span style={TEXT_ITEM}>{c}</span> : c));
}

function ShapedButton({
  plaque: value,
  state,
  style,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> & { plaque: string; state: ButtonState; style: CSSProperties; children: ReactNode }) {
  const label = useBoxSize<HTMLSpanElement>();
  const { ref, shape, ink, locked } = usePlaqueShape<HTMLButtonElement>(value, state, label.size?.w);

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
      <span ref={label.ref} style={{ position: "relative", display: "inline-flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>{textItems(children)}</span>
    </button>
  );
}
