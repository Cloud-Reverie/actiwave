"use client";
import { useId, type CSSProperties } from "react";
import type { SceneryGraphics } from "@actiwave/theme";
import type { ChoiceDot, DecorPlacement, Road, ScrollNode, SceneRole, Track } from "@actiwave/story-map";
import { ChapterExitGlyph, CurrentMarker, Legible, OrnamentGlyph, Plaque, useOrnament, useScrollLabels, type ScrollNodeStatus } from "./parts";

/**
 * 回廊中层造型（播放器皮肤 B2a）：纹样包提供 player.scenery 时，横向回廊把关键幕画成建筑（门窗里嵌分镜首帧）、
 * 过场幕画成小造型（走过亮、没走过暗）、选项点画成石台；轨道画成道路（走过的石板路、没走过的荒径），
 * 长直段中间架桥。节点的位置、命中区与轨道走向沿用长卷模型，只换画法。
 */
const v = (name: string) => `var(--sc-${name})`;
const FONT: CSSProperties = { fontFamily: v("font") };

export function useScenery(): SceneryGraphics | undefined {
  return useOrnament()?.player?.scenery;
}

/** 关键幕建筑的缩放（设计宽约 220 → 画框宽 160 左右） */
const KEY_SCALE = 0.62;
/** 建筑落地点在节点中心下方多少：道路从节点中心横穿，建筑立在路后 */
const KEY_BASE = 12;
const MINOR_BASE = 6;
/** 「你在这里」标在关键幕建筑顶上：建筑设计高不超过约 230，缩放后约 143 */
const KEY_TOP = 148;

export function SceneryNodeGlyph({ node, role, status, art }: { node: ScrollNode<unknown>; role: SceneRole; status?: ScrollNodeStatus; art: SceneryGraphics }) {
  const { center, outline } = node;
  const state = status?.state;
  const muted = state === "unseen" || state === "locked";
  const dim: CSSProperties | undefined = !node.reachable ? { filter: "saturate(0.15)", opacity: 0.6 } : muted ? { opacity: 0.85 } : undefined;
  const label = status?.plaqueText ?? status?.title ?? "";
  // 命中区：与画框版一致，整个外框都能点
  const hit = <rect x={outline.x} y={outline.y} width={outline.w} height={outline.h} style={{ fill: "transparent" }} />;

  if (role === "minor") {
    const lit = !muted;
    const by = center.y + MINOR_BASE;
    const win = art.minorWindow;
    return (
      <g style={dim}>
        {hit}
        <OrnamentGlyph glyph={lit ? art.minorLit : art.minorDark} muted={!lit} transform={`translate(${center.x},${by})`} />
        {win && <KeyWindow x={center.x + win.x} y={by + win.y} w={win.w} h={win.h} round={win.round} state={state} thumbUrl={status?.thumbUrl} />}
        <Legible x={center.x} y={by + 18}>
          <text
            x={center.x}
            y={by + 18}
            textAnchor="middle"
            style={{ ...FONT, fontSize: 12, fontWeight: 600, fill: lit ? v("label") : v("label-idle"), stroke: v("halo"), strokeWidth: 3.5, paintOrder: "stroke", strokeLinejoin: "round" }}
          >
            {label}
          </text>
        </Legible>
        {status?.marker && <CurrentMarker cx={center.x} bottom={by + (win ? win.y - 30 : -64)} text={status.marker} />}
      </g>
    );
  }

  if (status?.exit) return <ChapterExitGlyph node={node} exit={status.exit} />;
  if (role === "ending" && art.ending) return <SceneryEnding node={node} status={status} art={art.ending} />;

  const by = center.y + KEY_BASE;
  const k = KEY_SCALE;
  const win = art.key.window;
  const wx = center.x + win.x * k;
  const wy = by + win.y * k;
  const ww = win.w * k;
  const wh = win.h * k;
  return (
    <g style={dim}>
      {hit}
      {node.focus && <ellipse cx={center.x} cy={by - 70} rx={110} ry={86} style={{ fill: v("glow"), opacity: 0.14 }} />}
      <OrnamentGlyph glyph={art.key} muted={muted} transform={`translate(${center.x},${by}) scale(${k})`} />
      <KeyWindow x={wx} y={wy} w={ww} h={wh} state={state} thumbUrl={status?.thumbUrl} />
      <Legible x={center.x} y={by + 4}>
        <Plaque cx={center.x} y={by + 4} w={112} h={24} fontSize={13} text={label} state={node.focus ? "focus" : muted ? "muted" : "normal"} />
      </Legible>
      {status?.marker && <CurrentMarker cx={center.x} bottom={by - KEY_TOP} text={status.marker} />}
    </g>
  );
}

/** 结局殿宇（B2a）：殿门里嵌结局首帧，没达成是剪影 + ？；名牌下写「结局」 */
const ENDING_SCALE = 0.5;
const ENDING_BASE = 18;
function SceneryEnding({ node, status, art }: { node: ScrollNode<unknown>; status?: ScrollNodeStatus; art: NonNullable<SceneryGraphics["ending"]> }) {
  const labels = useScrollLabels();
  const { center, outline } = node;
  const state = status?.state;
  const unknown = state === "unseen" || state === "locked";
  const by = center.y + ENDING_BASE;
  const k = ENDING_SCALE;
  const win = art.window;
  const title = status?.plaqueText ?? status?.title ?? "";
  return (
    <g style={!node.reachable ? { filter: "saturate(0.15)", opacity: 0.6 } : undefined}>
      <rect x={outline.x} y={outline.y} width={outline.w} height={outline.h} style={{ fill: "transparent" }} />
      {node.focus && <ellipse cx={center.x} cy={by + (win.y + win.h / 2) * k} rx={Math.max(60, win.w * k)} ry={Math.max(46, win.h * k)} style={{ fill: v("glow"), opacity: 0.16 }} />}
      <OrnamentGlyph glyph={art} muted={unknown || !status?.thumbUrl} transform={`translate(${center.x},${by}) scale(${k})`} />
      <KeyWindow x={center.x + win.x * k} y={by + win.y * k} w={win.w * k} h={win.h * k} state={state ?? (status?.thumbUrl ? undefined : "unseen")} thumbUrl={status?.thumbUrl} />
      <Legible x={center.x} y={by + 16}>
        <text x={center.x} y={by + 16} textAnchor="middle" style={{ ...FONT, fontSize: 12, fontWeight: 600, fill: unknown ? v("label-idle") : v("label"), stroke: v("halo"), strokeWidth: 3.5, paintOrder: "stroke", strokeLinejoin: "round" }}>
          {title}
        </text>
        <text x={center.x} y={by + 30} textAnchor="middle" style={{ ...FONT, fontSize: 10, fill: v("ink-dim"), stroke: v("halo"), strokeWidth: 3, paintOrder: "stroke", strokeLinejoin: "round" }}>
          {labels.ending}
        </text>
      </Legible>
      {status?.marker && <CurrentMarker cx={center.x} bottom={by + win.y * k - 34} text={status.marker} />}
    </g>
  );
}

/**
 * 门窗：首帧（看过、或剧透全开）、剪影 + ？（未体验）、锁（未解锁）、占位（缺首帧）。
 * round 是圆窗（舷窗之类，取 w、h 的内切椭圆）：不画窗格，只描一圈窗沿。
 */
function KeyWindow({ x, y, w, h, round = false, state, thumbUrl }: { x: number; y: number; w: number; h: number; round?: boolean; state?: ScrollNodeStatus["state"]; thumbUrl?: string | null }) {
  const clip = `w${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const shape = (style?: CSSProperties) =>
    round ? <ellipse cx={cx} cy={cy} rx={w / 2} ry={h / 2} style={style} /> : <rect x={x} y={y} width={w} height={h} style={style} />;
  // 窗格只留一层淡线，免得压住首帧
  const mullions = round ? null : `M${x + w / 3},${y}v${h} M${x + (2 * w) / 3},${y}v${h} M${x},${cy}h${w}`;
  const edge = state === "unseen" || state === "locked" ? v("idle") : v("primary");
  return (
    <g data-window={round ? "round" : "rect"}>
      {shape({ fill: state === "locked" ? v("stage-bg") : v("frame-missing") })}
      {thumbUrl && state !== "locked" ? (
        <>
          <clipPath id={clip}>{shape()}</clipPath>
          <image
            href={thumbUrl}
            x={x}
            y={y}
            width={w}
            height={h}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${clip})`}
            style={state === "unseen" ? { filter: "blur(4px) brightness(.5)" } : undefined}
          />
        </>
      ) : null}
      {state === "locked" ? (
        <g style={{ fill: "none", stroke: v("ink-dim"), strokeWidth: 1.6 }}>
          <rect x={cx - 6} y={cy - 2} width={12} height={9} rx={1.5} style={{ fill: v("stage-bg") }} />
          <path d={`M${cx - 3.5},${cy - 2}v-3a3.5,3.5 0 0 1 7,0v3`} />
        </g>
      ) : state === "unseen" ? (
        <text x={cx} y={cy} dy="0.36em" textAnchor="middle" style={{ ...FONT, fontSize: 16, fontWeight: 700, fill: v("ink-dim") }}>
          ？
        </text>
      ) : null}
      {mullions && <path d={mullions} style={{ fill: "none", stroke: edge, ...(thumbUrl && state !== "locked" ? { strokeWidth: 0.8, opacity: 0.3 } : { strokeWidth: 1.1 }) }} />}
      {shape({ fill: "none", stroke: edge, strokeWidth: round ? 1.4 : 1.1 })}
    </g>
  );
}

export function SceneryChoiceGlyph({ dot, art }: { dot: ChoiceDot; art: SceneryGraphics }) {
  return <OrnamentGlyph glyph={art.choice} muted={dot.tier !== "route"} transform={`translate(${dot.x},${dot.y + 13}) scale(0.82)`} />;
}

/** 一条道路：走过的是石板路（宽底 + 石缝 + 中线微光），没走过的是荒径（暗底 + 稀疏碎点） */
export function RoadPath({ track, road }: { track: Track; road: Road }) {
  return (
    <g>
      <RoadStrokes d={track.path} walked={road.style === "walked"} />
      {road.bridges.map((b, i) => (
        <Bridge key={i} a={b.a} b={b.b} walked={road.style === "walked"} />
      ))}
    </g>
  );
}

/** 节点处的一截路：轨道接在画框两侧，造型比画框窄，补一段横穿节点的路 */
export function RoadStub({ node, walked }: { node: ScrollNode<unknown>; walked: boolean }) {
  const { rect, center } = node;
  return <RoadStrokes d={`M${rect.x},${center.y}H${rect.x + rect.w}`} walked={walked} />;
}

function RoadStrokes({ d, walked }: { d: string; walked: boolean }) {
  const base: CSSProperties = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" };
  if (walked) {
    return (
      <g>
        <path d={d} style={{ ...base, stroke: v("glow"), strokeWidth: 22, opacity: 0.12 }} />
        <path d={d} style={{ ...base, stroke: v("primary"), strokeWidth: 12, opacity: 0.55 }} />
        <path d={d} style={{ ...base, stroke: v("stage-bg"), strokeWidth: 12, strokeDasharray: "1.5 9", strokeLinecap: "butt", opacity: 0.55 }} />
        <path d={d} style={{ ...base, stroke: v("primary-bright"), strokeWidth: 1.2, opacity: 0.8 }} />
      </g>
    );
  }
  return (
    <g>
      <path d={d} style={{ ...base, stroke: v("idle"), strokeWidth: 8, opacity: 0.45 }} />
      <path d={d} style={{ ...base, stroke: v("ink-dim"), strokeWidth: 1.8, strokeDasharray: "3 10", opacity: 0.6 }} />
    </g>
  );
}

/** 廊桥：桥面 + 两侧朱栏 + 桥板 */
function Bridge({ a, b, walked }: { a: { x: number; y: number }; b: { x: number; y: number }; walked: boolean }) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const rail = (s: number) => `M${a.x + nx * s},${a.y + ny * s}L${b.x + nx * s},${b.y + ny * s}`;
  const deck = `M${a.x},${a.y}L${b.x},${b.y}`;
  return (
    <g style={{ opacity: walked ? 1 : 0.75 }}>
      <path d={deck} style={{ fill: "none", stroke: v("stage-bg"), strokeWidth: 18, strokeLinecap: "butt" }} />
      <path d={deck} style={{ fill: "none", stroke: walked ? v("primary") : v("idle"), strokeWidth: 12, opacity: walked ? 0.75 : 0.6, strokeLinecap: "butt" }} />
      <path d={deck} style={{ fill: "none", stroke: v("stage-bg"), strokeWidth: 12, strokeDasharray: "2 5", strokeLinecap: "butt", opacity: 0.5 }} />
      <path d={`${rail(-9)}${rail(9)}`} style={{ fill: "none", stroke: walked ? v("accent") : v("idle"), strokeWidth: 2 }} />
      {[0, 0.5, 1].map((t) => {
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        return <path key={t} d={`M${x + nx * 9},${y + ny * 9}l${-nx * 0.01},${-ny * 0.01}M${x - nx * 9},${y - ny * 9}l${nx * 0.01},${ny * 0.01}`} style={{ stroke: walked ? v("accent") : v("idle"), strokeWidth: 5, strokeLinecap: "round" }} />;
      })}
    </g>
  );
}

/** 点缀（B2b）：散布结果按图层画在道路与造型后面，纯装饰、不接收指针 */
export function DecorLayer({ placed, art }: { placed: DecorPlacement[]; art: SceneryGraphics }) {
  const byId = new Map((art.decor ?? []).map((d) => [d.id, d]));
  return (
    <g data-decor aria-hidden style={{ pointerEvents: "none" }}>
      {placed.map((p, i) => {
        const d = byId.get(p.id);
        return d ? (
          <g key={i} style={{ opacity: p.layer === "sky" ? 0.7 : 0.85 }}>
            <OrnamentGlyph glyph={d.glyph} transform={`translate(${p.x},${p.y})`} />
          </g>
        ) : null;
      })}
    </g>
  );
}
