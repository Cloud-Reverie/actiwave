"use client";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import type { MapSpot, PlayRouteMap } from "@actiwave/runtime-core";
import { getOrnament, mix } from "@actiwave/theme";
import { useStrings } from "../i18n";
import { useIsPreview, useLayout } from "../layout";
import { legPath, MAP_H, MAP_W, mapPlane, onPlane, type Box, type Margins, type Size } from "../route-map";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { scriptLang } from "../styles/tracking";
import { BitmapPlate } from "./button";
import { glyphPaint, PlayerGlyph } from "./glyph";
import { useChipArt } from "./pack-art";
import { LockIcon, RouteGem } from "./route-parts";

/**
 * 地图（ADR-097）：底图、线、地点。地图式选路页与剧情回廊的路线图共用；
 * 怎么摆、线怎么弯在 ../route-map（创作端拖地点也用那一套）。
 */

/** 选路页用哪张底图：作者配的，缺省用纹样包自带的（按界面语言）；作者没选地图或两样都没有时为 undefined */
export function useRouteChart(map: PlayRouteMap | undefined): string | undefined {
  const { lang } = useStrings();
  const own = usePackArt((p) => p.chart, (c) => ({ zh: c.zh, en: c.en }))?.[1];
  return map ? (map.pictureUrl ?? (lang === "zh" ? own?.zh : own?.en)) : undefined;
}

export interface ChartLine {
  key: string;
  from: MapSpot;
  to: MapSpot;
  via?: MapSpot[];
  /** walked 走过的；open 现在能去的；faint 指着别处时退到后面；other 别的几局走过的 */
  kind: "walked" | "open" | "faint" | "other";
}

/** 没量到尺寸之前（服务端渲染、第一帧）按设计稿的画面算 */
const DESIGN: Size = { width: MAP_W, height: MAP_H };

/** 量一个元素的布局尺寸（预览里外层有缩放，所以不用 getBoundingClientRect） */
export function useBox(ref: { current: HTMLElement | null }, initial: Size = DESIGN): Size {
  const [size, setSize] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setSize((cur) => (el.offsetWidth === 0 || (cur.width === el.offsetWidth && cur.height === el.offsetHeight) ? cur : { width: el.offsetWidth, height: el.offsetHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

export interface RouteChartProps {
  /** 底图；回廊里没有地图的路线图不给，透出回廊自己的背景 */
  picture?: string;
  spots: readonly MapSpot[];
  margin: Margins;
  lines: readonly ChartLine[];
  /** 正在走的那条线：画出来的过程由调用方驱动 */
  sail?: { line: ChartLine; path: Ref<SVGPathElement> };
  /** 右边被盖住多宽（手机上的介绍卡）：地图往左让，让 keep 这一处露出来 */
  covered?: number;
  keep?: MapSpot;
  onBlank?: () => void;
  children: (plane: Box, stage: Size) => ReactNode;
}

export function RouteChart({ picture, spots, margin, lines, sail, covered = 0, keep, onBlank, children }: RouteChartProps) {
  const s = useS();
  const box = useRef<HTMLDivElement | null>(null);
  const stage = useBox(box);
  const plane = mapPlane(stage, spots, margin);
  const bare = picture && (plane.left > 0.5 || plane.top > 0.5);
  const shift = covered && keep ? Math.max(0, onPlane(plane, keep).x + margin.right - (stage.width - covered)) : 0;
  const place: CSSProperties = { left: plane.left, top: plane.top, width: plane.width, height: plane.height };
  return (
    <div ref={box} style={{ ...s.chart, ...(picture ? null : s.chartClear) }} onClick={onBlank}>
      {bare ? <img src={picture} alt="" aria-hidden="true" draggable={false} style={s.chartFill} /> : null}
      <div style={{ ...s.chartMove, transform: shift ? `translateX(${-Math.round(shift)}px)` : undefined }}>
        {picture ? <img src={picture} alt="" aria-hidden="true" draggable={false} style={{ ...s.chartPicture, ...place }} data-route-chart="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : null}
        <svg aria-hidden="true" viewBox={`0 0 ${MAP_W} ${MAP_H}`} preserveAspectRatio="none" style={{ ...s.chartLines, ...place }}>
          {lines.map((l) => {
            const d = legPath(l.from, l.to, l.via);
            return (
              <g key={l.key} data-chart-line={l.kind}>
                {l.kind === "walked" ? <path d={d} style={s.chartWalkedEdge} /> : null}
                <path d={d} style={l.kind === "walked" ? s.chartWalked : { ...s.chartOpen, ...(l.kind === "faint" ? s.chartFaint : l.kind === "other" ? s.chartOther : null) }} />
              </g>
            );
          })}
          {sail ? <path ref={sail.path} d={legPath(sail.line.from, sail.line.to, sail.line.via)} pathLength={1} style={s.chartSail} /> : null}
        </svg>
        {children(plane, stage)}
      </div>
    </div>
  );
}

/** 地图上一处的落脚点：里面的东西都以它为中心摆 */
export function ChartSpot({ at, z, children, spotRef }: { at: { x: number; y: number }; z?: number; children: ReactNode; spotRef?: Ref<HTMLDivElement> }) {
  return (
    <div ref={spotRef} style={{ position: "absolute", left: at.x, top: at.y, width: 0, height: 0, zIndex: z }}>
      {children}
    </div>
  );
}

const centered = (size: number): CSSProperties => ({ position: "absolute", left: -size / 2, top: -size / 2, width: size, height: size });

/** 现在能去的地方慢慢亮一下暗一下（系统要求减少动效时不动） */
function Glow({ size }: { size: number }) {
  const s = useS();
  const still = useIsPreview();
  const el = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (still || typeof el.current?.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const run = el.current.animate([{ opacity: 0.55, transform: "scale(.94)" }, { opacity: 1, transform: "scale(1.06)" }, { opacity: 0.55, transform: "scale(.94)" }], { duration: 2800, iterations: Infinity, easing: "ease-in-out" });
    return () => run.cancel();
  }, [still]);
  return <span ref={el} aria-hidden="true" style={{ ...centered(size), ...s.chartGlow }} />;
}

/** 圆章：纹样包有结局章用它的框，中间玻璃里放这一章的图；没有时画一个描边的圆 */
export function ChartSeal({ size, lit, pictureUrl, letter, mark, picked, glow }: { size: number; lit?: boolean; pictureUrl?: string; letter?: string; mark?: "?" | "lock" | "shut"; picked?: boolean; glow?: boolean }) {
  const s = useS();
  const seal = usePackArt((p) => p.seal, (e) => ({ normal: e.normal, lit: e.lit }));
  const glass = seal ? Math.round((size * seal[0].glass) / seal[0].size) : size - 8;
  return (
    <>
      {glow ? <Glow size={Math.round(size * 1.42)} /> : null}
      <span aria-hidden="true" style={{ ...centered(size), ...(seal ? { backgroundImage: `url("${lit ? seal[1].lit : seal[1].normal}")`, backgroundSize: "100% 100%" } : { ...s.chartRing, ...(lit ? s.chartRingLit : null) }), ...s.chartSealShadow, ...(mark === "?" ? s.chartSealFar : mark === "shut" ? s.chartSealShut : null) }} />
      {mark === "?" || mark === "shut" ? null : (
        <span aria-hidden="true" style={{ ...centered(glass), ...s.chartGlass }}>
          {pictureUrl ? <img src={pictureUrl} alt="" draggable={false} style={{ ...s.chartGlassImg, ...(mark === "lock" ? s.routeImgLocked : null) }} /> : (letter ?? "")}
        </span>
      )}
      {mark ? (
        <span aria-hidden="true" style={{ ...centered(size), ...s.chartMark, fontSize: Math.round(size * 0.31) }}>
          {mark === "?" ? "?" : mark === "lock" ? <LockIcon /> : <ShutIcon />}
        </span>
      ) : null}
      {picked ? <span aria-hidden="true" style={{ ...centered(size + 6), ...s.chartPicked }} /> : null}
    </>
  );
}

function ShutIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" style={{ display: "block" }}>
      <path d="M3 3L15 15M15 3L3 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** 地点离画面左右两边多远 */
export interface Room {
  left: number;
  right: number;
}

/** 名字居中写在地点下面；地点靠边、名字又长时往里挪，不出画面 */
function useNudge(room: Room | undefined, text: string) {
  const el = useRef<HTMLSpanElement | null>(null);
  const [half, setHalf] = useState(0);
  useLayoutEffect(() => setHalf((el.current?.offsetWidth ?? 0) / 2), [text]);
  const edge = 6;
  const nudge = !room ? 0 : half + edge > room.right ? Math.max(room.right - half - edge, half + edge - room.left) : half + edge > room.left ? half + edge - room.left : 0;
  return { ref: el, style: nudge ? { transform: `translateX(${Math.round(nudge)}px)` } : undefined };
}

/** 地点下面的名牌：纹样包有小铭牌用铭牌 */
export function ChartTag({ top, on, small, room, children }: { top: number; on?: boolean; small?: boolean; room?: Room; children: string }) {
  const s = useS();
  const { compact } = useLayout();
  const chip = useChipArt();
  const { ref, style } = useNudge(room, children);
  const h = compact ? (small ? 28 : 30) : small ? 32 : 36;
  return (
    <span style={{ ...s.chartTagLine, top }}>
      <span ref={ref} style={{ ...s.chartTag, ...(small ? s.chartTagSmall : null), ...(chip ? s.chartTagArt : on ? s.chartTagOn : null), height: h, ...style }} lang={scriptLang(children)}>
        {chip ? <BitmapPlate geo={{ url: on ? chip[1].active : chip[1].normal, size: chip[0].size, slice: chip[0].slice }} h={h} locked={false} /> : null}
        <span style={{ position: "relative" }}>{children}</span>
      </span>
    </span>
  );
}

/** 地点下面直接压在图上的字：名字一行、说明一行；走过的（past）写在一行里 */
export function ChartCaption({ top, name, note, struck, past, room }: { top: number; name: string; note?: string; struck?: boolean; past?: boolean; room?: Room }) {
  const s = useS();
  const { ref, style } = useNudge(room, `${name}${note ?? ""}`);
  return (
    <span style={{ ...s.chartCaption, ...(past ? s.chartCaptionPast : null), top }} lang={scriptLang(name)}>
      <span ref={ref} style={{ display: "inline-block", ...style }}>
        {struck ? <s>{name}</s> : name}
        {note ? <span style={{ ...s.chartNote, ...(past ? null : { display: "block" }) }}>{past ? ` · ${note}` : note}</span> : null}
      </span>
    </span>
  );
}

/** 走过的一处 */
export function ChartGem() {
  return (
    <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, transform: "translate(-50%, -50%) scale(1.35)" }}>
      <RouteGem />
    </span>
  );
}

/** 玩家在的地方：纹样包有自己的小图（潜艇、帆船）用它，否则是一颗亮着的菱形 */
export function ChartVessel({ flip, vesselRef }: { flip?: boolean; vesselRef?: Ref<SVGSVGElement> }) {
  const s = useS();
  const { compact } = useLayout();
  const { tokens, ornament } = useSkinInfo();
  const glyph = getOrnament(ornament)?.player?.vessel;
  if (!glyph) return <ChartGem />;
  const w = compact ? 68 : 84;
  const ground = tokens.mode === "dark" ? mix(tokens.surface, tokens.accent, 0.4) : tokens.surface;
  return (
    <svg ref={vesselRef} aria-hidden="true" width={w} height={(w * 44) / 78} viewBox="-39 -22 78 44" style={{ ...s.chartVessel, left: -w / 2, top: (-w * 22) / 78, transform: flip ? "scaleX(-1)" : undefined }} data-route-vessel="">
      <PlayerGlyph glyph={glyph} paint={glyphPaint(tokens, { ground, line: tokens.hl })} />
    </svg>
  );
}
