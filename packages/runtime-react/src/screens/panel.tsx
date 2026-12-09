"use client";
import { forwardRef, useId, useMemo, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { alpha, derivePaperTokens, getOrnament, mix, type Glyph, type OrnamentPack, type PlayerTokens, type Tile } from "@actiwave/theme";
import { useLayout } from "../layout";
import type { Styles } from "../styles";
import { buildPlayerStyles, SkinContext, StylesContext, usePackArt, useS, useSkinInfo, type PlayerSkinInfo } from "../styles-context";
import { glyphPaint, MetalGradient, metalPaint, PlayerGlyph } from "./glyph";
import { usePlayerKit } from "./registry";
import { nineSlice } from "./nine-slice";

/**
 * 播放器面板底板（ADR-061 player.panel，播放器皮肤 B1）：设置、退出确认、回廊卡片、选角卡、经典标题面板共用。
 * - glass（现状）：原样输出调用方的毛玻璃样式，无主题作品外观不变。
 * - paper：纸笺。浅底深字（derivePaperTokens），内衬双线，右下卷角。
 * - scroll：纸笺左右各一根卷轴，轴身与轴头用纹样包的 player.rod / rodCap，没有时画素色木轴。
 *   卡片（variant=card）地方窄，不画轴，退为纸笺。
 * - frame：画框。主题面板色，双线边，四角用纹样包的画框角花、上沿中饰（长卷同名部件），没有时画直角线。
 *
 * 纸面会换一套配色：内容用 render prop 接收面板内的样式表（调用方在外面算好的样式还是原配色），
 * 面板内部的组件（PlayerButton 等）经 context 拿到纸面配色。
 */
export type PanelVariant = "dialog" | "card";

/** 已渲染的底板取值（与 PLAYER_PANELS 一一对应；注册表一致性测试对照它） */
export const RENDERED_PANELS = ["glass", "paper", "scroll", "frame"] as const;

export interface PlayerPanelProps extends Omit<HTMLAttributes<HTMLElement>, "style" | "children"> {
  variant?: PanelVariant;
  /** 渲染成按钮（选角卡） */
  as?: "div" | "button";
  /** 外层定位与尺寸：宽、最大高、绝对定位、层级 */
  style?: CSSProperties;
  /** glass 时的底板样式（现状：半透明底、描边、圆角、模糊、投影） */
  glassStyle?: CSSProperties;
  /** 内容区排版：内边距、间距、滚动 */
  bodyStyle?: CSSProperties;
  children: ReactNode | ((s: Styles) => ReactNode);
}

export const PlayerPanel = forwardRef<HTMLElement, PlayerPanelProps>(function PlayerPanel(
  { variant = "dialog", as = "div", style, glassStyle, bodyStyle, children, ...rest },
  ref,
) {
  const value = usePlayerKit().panel;
  const s = useS();
  const info = useSkinInfo();
  const { compact } = useLayout();
  const kind = value === "scroll" && variant === "card" ? "paper" : value;
  const onPaper = kind === "paper" || kind === "scroll";
  const paper = usePaperScope(onPaper, info, compact);
  const El = as;
  const elRef = ref as Ref<HTMLDivElement & HTMLButtonElement>;
  const button = as === "button" ? { type: "button" as const } : null;
  const content = (styles: Styles) => (typeof children === "function" ? children(styles) : children);

  if (kind !== "paper" && kind !== "scroll" && kind !== "frame") {
    return (
      <El ref={elRef} {...button} {...rest} style={{ ...style, ...glassStyle, ...bodyStyle }}>
        {content(s)}
      </El>
    );
  }

  const t = paper?.skin.tokens ?? info.tokens;
  const pack = getOrnament(info.ornament);
  const surface = kind === "frame" ? frameSurface(info.tokens) : paperSurface(t, info.tokens, kind === "scroll");
  const shell: CSSProperties = {
    ...(button ? buttonReset : null),
    position: "relative",
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    ...style,
    ...(kind === "scroll" ? roomForRods(style, compact) : null),
    ...surface,
    // 先让出装饰线那一圈，内容自己的内边距从内圈细线往里算，不会贴线
    padding: decorRoom(kind, compact),
  };
  const body = (
    <div style={{ position: "relative", flex: "1 1 auto", minHeight: 0, boxSizing: "border-box", width: "100%", ...bodyStyle }}>
      {content(paper?.styles ?? s)}
    </div>
  );
  const decor =
    kind === "frame" ? <FrameDecor t={info.tokens} pack={pack} compact={compact} /> : <PaperDecor t={t} rods={kind === "scroll"} pack={pack} outer={info.tokens} compact={compact} />;

  const el = (
    <El ref={elRef} {...button} {...rest} style={shell}>
      {decor}
      {body}
    </El>
  );
  return paper ? (
    <StylesContext.Provider value={paper.styles}>
      <SkinContext.Provider value={paper.skin}>{el}</SkinContext.Provider>
    </StylesContext.Provider>
  ) : (
    el
  );
});

/** 纸面、画框渲染成按钮时去掉浏览器默认样式（glass 原样用调用方的样式） */
const buttonReset: CSSProperties = { margin: 0, padding: 0, cursor: "pointer", fontFamily: "inherit" };

/** 纸面配色与样式表；不在纸面上时为 null */
function usePaperScope(on: boolean, info: PlayerSkinInfo, compact: boolean): { styles: Styles; skin: PlayerSkinInfo } | null {
  return useMemo(() => {
    if (!on) return null;
    const tokens = derivePaperTokens(info.theme);
    return { styles: buildPlayerStyles(tokens, compact, info.webFont), skin: { ...info, tokens } };
  }, [on, info, compact]);
}

// ---------- 底板外观 ----------

function paperSurface(p: PlayerTokens, outer: PlayerTokens, rods: boolean): CSSProperties {
  return {
    color: p.ink,
    fontFamily: p.font,
    background: `linear-gradient(180deg, ${p.surface}, ${mix(p.bg, p.surface, 0.35)})`,
    border: "none",
    borderRadius: rods ? 0 : 3,
    backdropFilter: "none",
    boxShadow: `0 16px 48px ${outer.shadow}, inset 0 0 56px ${alpha(p.hl, 0.16)}`,
  };
}

function frameSurface(t: PlayerTokens): CSSProperties {
  return {
    color: t.ink,
    background: alpha(t.surface, Math.min(1, 0.94 + t.surfaceBoost)),
    border: `1px solid ${t.hl}`,
    borderRadius: 2,
    backdropFilter: "blur(10px)",
    boxShadow: `0 16px 48px ${t.shadow}`,
  };
}

const decorBase: CSSProperties = { position: "absolute", pointerEvents: "none" };

/** 纸笺内衬双线的位置：外圈离边 paperInset，内圈再往里 5 */
const paperInset = (compact: boolean) => (compact ? 4 : 10);

/** 装饰线占掉的一圈：纸笺、卷轴到内圈细线外侧，画框到内衬细线外侧 */
export function decorRoom(kind: "paper" | "scroll" | "frame", compact: boolean): number {
  return kind === "frame" ? 6 : paperInset(compact) + 6;
}

/** 纸笺：内衬双线（强调色、主色）＋右下卷角；scroll 再加两根卷轴 */
function PaperDecor({ t, outer, rods, pack, compact }: { t: PlayerTokens; outer: PlayerTokens; rods: boolean; pack?: OrnamentPack; compact: boolean }) {
  const inset = paperInset(compact);
  return (
    <>
      <div aria-hidden="true" style={{ ...decorBase, inset, border: `1px solid ${alpha(t.accent, 0.38)}` }} />
      <div aria-hidden="true" style={{ ...decorBase, inset: inset + 5, border: `1px solid ${alpha(t.hl, 0.28)}` }} />
      {rods ? (
        <>
          <Rod side="left" t={outer} pack={pack} compact={compact} />
          <Rod side="right" t={outer} pack={pack} compact={compact} />
        </>
      ) : (
        <div
          aria-hidden="true"
          style={{ ...decorBase, right: 0, bottom: 0, width: 18, height: 18, background: `linear-gradient(135deg, transparent 50%, ${alpha(t.ink, 0.14)} 50%, ${alpha(t.ink, 0.05)})` }}
        />
      )}
    </>
  );
}

/** 卷轴轴身的设计宽度（唐·宫阙 rod 单元 34 宽）；紧凑模式缩小 */
const ROD_W = 30;
const CAP_H = 24;

const css = (v: string | number) => (typeof v === "number" ? `${v}px` : v);

/** 轴身伸出纸面左右、轴头伸出上下：从调用方给的宽与最大高里扣掉，整幅卷轴仍在屏幕内 */
function roomForRods(style: CSSProperties | undefined, compact: boolean): CSSProperties {
  const k = compact ? 0.7 : 1;
  const out: CSSProperties = {};
  if (style?.width !== undefined) out.width = `calc(${css(style.width)} - ${Math.round(ROD_W * k * 2)}px)`;
  if (style?.maxHeight !== undefined) out.maxHeight = `calc(${css(style.maxHeight)} - ${Math.round(CAP_H * k * 1.4)}px)`;
  return out;
}

function Rod({ side, t, pack, compact }: { side: "left" | "right"; t: PlayerTokens; pack?: OrnamentPack; compact: boolean }) {
  const id = useId().replace(/:/g, "");
  const k = compact ? 0.7 : 1;
  const w = ROD_W * k;
  const cap = CAP_H * k;
  const rod: Tile | undefined = pack?.player?.rod;
  const capGlyph: Glyph | undefined = pack?.player?.rodCap;
  const wood = mix(t.surface, t.accent, 0.3);
  const paint = glyphPaint(t, { ground: wood, line: t.hl });
  const box: CSSProperties = { ...decorBase, top: -cap * 0.6, bottom: -cap * 0.6, width: w, [side]: -w + 2 };
  return (
    <div aria-hidden="true" style={box}>
      <svg width="100%" height="100%" style={{ position: "absolute", left: 0, top: cap / 2, width: w, height: `calc(100% - ${cap}px)`, overflow: "visible", filter: `drop-shadow(0 6px 14px ${t.shadow})` }}>
        <defs>
          {rod ? (
            <pattern id={`rod${id}`} width={w} height={(rod.h * w) / rod.w} patternUnits="userSpaceOnUse">
              <PlayerGlyph glyph={rod} paint={paint} transform={`scale(${w / rod.w})`} />
            </pattern>
          ) : (
            <linearGradient id={`rod${id}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor={mix(wood, "#000000", 0.35)} />
              <stop offset="0.45" stopColor={mix(wood, "#ffffff", 0.12)} />
              <stop offset="1" stopColor={mix(wood, "#000000", 0.35)} />
            </linearGradient>
          )}
        </defs>
        <rect x={0} y={0} width="100%" height="100%" rx={rod ? 0 : 3} fill={`url(#rod${id})`} />
      </svg>
      <RodCap at="top" glyph={capGlyph} paint={paint} t={t} w={w} k={k} />
      <RodCap at="bottom" glyph={capGlyph} paint={paint} t={t} w={w} k={k} />
    </div>
  );
}

function RodCap({ at, glyph, paint, t, w, k }: { at: "top" | "bottom"; glyph?: Glyph; paint: ReturnType<typeof glyphPaint>; t: PlayerTokens; w: number; k: number }) {
  const h = CAP_H * k;
  const cw = w + 6 * k;
  const style: CSSProperties = { position: "absolute", left: (w - cw) / 2, [at]: 0, overflow: "visible" };
  const flip = at === "bottom" ? -1 : 1;
  return (
    <svg width={cw} height={h} viewBox={`${-cw / 2} ${-h / 2} ${cw} ${h}`} style={style}>
      {glyph ? (
        <PlayerGlyph glyph={glyph} paint={paint} transform={`scale(${k},${flip * k})`} />
      ) : (
        <rect x={-cw / 2 + 0.5} y={-h / 2 + 0.5} width={cw - 1} height={h - 1} rx={3 * k} fill={t.accent} stroke={t.hl} strokeWidth={1} />
      )}
    </svg>
  );
}

/** 画框：内衬一道细线，四角角花（镜像）与上沿中饰；没有纹样包时画直角线 */
function FrameDecor({ t, pack, compact }: { t: PlayerTokens; pack?: OrnamentPack; compact: boolean }) {
  const k = compact ? 0.55 : 0.75;
  const uid = useId().replace(/:/g, "");
  // 位图边框（纹样包 player.panelFrame，ADR-072 补充）：中心透明的九宫格，四角按固定大小、四边平铺；素材缺时画矢量
  const bitmap = usePackArt((p) => p.panelFrame, (f) => ({ file: f.file }));
  if (bitmap) {
    const [art, { file }] = bitmap;
    const corner = compact ? 40 : 60;
    return (
      <div
        aria-hidden="true"
        style={{ ...decorBase, inset: 0, ...nineSlice({ url: file, slice: [art.slice, art.slice, art.slice, art.slice], width: [corner, corner, corner, corner], repeat: "round" }) }}
      />
    );
  }
  // 金属质感（ADR-072）：角花的主色系换成铜色光带，加倒角
  const metal = pack?.finish === "metal";
  const flat = glyphPaint(t, { ground: t.surface, line: t.hl });
  const paint = metal ? metalPaint(flat, `fm${uid}`) : flat;
  const bevel = metal ? { shadow: alpha("#000000", 0.55), highlight: alpha("#fff6dc", 0.4) } : undefined;
  const size = 44 * k;
  const corners = [
    { left: 0, top: 0, sx: 1, sy: 1 },
    { right: 0, top: 0, sx: -1, sy: 1 },
    { left: 0, bottom: 0, sx: 1, sy: -1 },
    { right: 0, bottom: 0, sx: -1, sy: -1 },
  ] as const;
  return (
    <>
      <div aria-hidden="true" style={{ ...decorBase, inset: 5, border: `1px solid ${alpha(t.hl, 0.4)}` }} />
      {corners.map(({ sx, sy, ...pos }, i) => (
        <svg key={i} aria-hidden="true" width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ ...decorBase, ...pos, overflow: "visible" }}>
          {metal ? (
            <defs>
              <MetalGradient id={`fm${uid}`} color={t.hl} from={[-6, -6]} to={[30, 30]} />
            </defs>
          ) : null}
          <g transform={`translate(${sx > 0 ? 0 : size},${sy > 0 ? 0 : size}) scale(${sx},${sy})`}>
            {pack?.corner ? (
              <PlayerGlyph glyph={pack.corner} paint={paint} bevel={bevel} transform={`scale(${k})`} />
            ) : (
              <path d={`M3,${18 * k + 3}V3H${18 * k + 3}`} fill="none" stroke={t.hl} strokeWidth={2} />
            )}
          </g>
        </svg>
      ))}
      {pack?.crest ? (
        <svg aria-hidden="true" width={40} height={20} viewBox="-20 -10 40 20" style={{ ...decorBase, left: "50%", top: -10, marginLeft: -20, overflow: "visible" }}>
          <PlayerGlyph glyph={pack.crest} paint={paint} transform={`scale(${k * 1.4})`} />
        </svg>
      ) : null}
    </>
  );
}
