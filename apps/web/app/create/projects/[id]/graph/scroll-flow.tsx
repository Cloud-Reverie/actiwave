"use client";

/**
 * 剧情长卷 · React Flow 渲染层（ADR-053，改造方案 T3）。
 * 只换节点、边的外观：坐标、拖拽、连线、选择仍由 React Flow 负责；
 * 轨道几何来自 @actiwave/story-map 的长卷模型（页面按实时节点位置计算后经 context 下发），
 * 图形来自 @actiwave/runtime-react/scroll，颜色读内容层 --sc-* 变量。
 */
import { pointAt, type ScrollModel, type Track } from "@actiwave/story-map";
import {
  ChoiceDotMark,
  GateMark,
  ScrollNodeGlyph,
  TrackLabelText,
  TrackPath,
  type ScrollNodeStatus,
} from "@actiwave/runtime-react/scroll";
import { Handle, Position, type EdgeProps, type NodeProps } from "@xyflow/react";
import { createContext, useContext, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { IslandIcon } from "@/components/icons";
import type { RouteMarks } from "./route-marks";
import { Tag } from "./story-list";
import { screenToCanvas, type EdgeInteraction } from "./layout-core";

export interface ScrollEditorContextValue {
  model: ScrollModel<ScrollNodeStatus> | null;
  /** 节点上方的平台层提示（缺首帧、分镜不存在），用平台错误色 */
  warnings: Record<string, string>;
  /** 任何选法都走不到的节点（路径表），淡化显示 */
  unreached?: Set<string>;
  /** 「只看本章」之外、整个收起来的节点（打开了章节路线时） */
  gone?: ReadonlySet<string>;
  /** 章节路线：本章开头、本章结束；没打开为空 */
  marks?: RouteMarks | null;
  /** 本章结束那一幕走完去哪；路线上没有下一章为 null */
  endOf?: (node: string) => string | null;
  /** 悬停轨道出现的插入点：点击后在该边中间插入分镜 */
  onInsert?: (edgeKey: string, at: { x: number; y: number }) => void;
  readOnly?: boolean;
  /** 章节(ADR-064 E2):节点所属章的色点与名字;null = 未分章;作品没有章节时整个缺省 */
  chapterOf?: Record<string, { color: string; label: string } | null>;
  /** 「只看本章」之外的节点,淡化显示 */
  dimmed?: Set<string>;
}

export const ScrollEditorContext = createContext<ScrollEditorContextValue>({ model: null, warnings: {} });

const useScrollEditor = () => useContext(ScrollEditorContext);

/** React Flow 节点盒：始终 160 × 100（与已存布局的左上角语义一致）；焦点放大、名牌、拍点溢出绘制 */
export const SCROLL_BOX = { w: 160, h: 100 };

/**
 * 节点上方的「本章开头」「本章结束」(ADR-097)。看全部时上下两章挨得近,色带的章名就在这一行的左边,
 * 所以只写两个字、靠右放,章名长的只画图标(样式在 .one-chapter 之外);只看一章时写全、居中
 */
function RouteMark({ id, x, y }: { id: string; x: number; y: number }) {
  const { marks, endOf, chapterOf } = useScrollEditor();
  const start = marks?.starts.has(id);
  const end = marks?.ends.has(id);
  if (!start && !end) return null;
  // 章名长、或者两个标记挤在一幕上:只画图标
  const short = (start && end) || (start && (chapterOf?.[id]?.label.length ?? 0) > 7);
  return (
    <span className={`scroll-node-route${short ? " short" : ""}`} style={{ left: x, top: y }}>
      {start && <Tag tone="start" icon="entry" text={<><u>本章</u>开头</>} />}
      {end && (endOf?.(id) ? <Tag tone="end" icon="flag" text={<><u>本章</u>结束</>} /> : <Tag tone="warn" icon="flag" text="没有地方可去" />)}
    </span>
  );
}

/** 「只看本章」时画在本章右边:从每个「本章结束」到选路页的虚线 */
export function RouteReturn({ band }: { band: { id: string; x: number; y: number; w: number; h: number } | undefined }) {
  const { model, marks, endOf } = useScrollEditor();
  if (!band || !model || !marks) return null;
  const from = model.nodes.filter((n) => marks.ends.get(n.id)?.chapter === band.id && endOf?.(n.id));
  if (from.length === 0) return null;
  const text = endOf!(from[0]!.id)!;
  const box = { x: band.x + band.w + 8, w: 100, h: 72 };
  const cy = from.reduce((s, n) => s + n.center.y, 0) / from.length;
  const cx = box.x + box.w / 2;
  return (
    <>
      <svg className="route-return-lines" width="1" height="1" overflow="visible">
        {from.map((n) => {
          const x = n.rect.x + n.rect.w;
          const y = n.center.y;
          const side = Math.abs(y - cy) <= box.h / 2;
          return <path key={n.id} d={side ? `M${x},${y} C${(x + box.x) / 2},${y} ${(x + box.x) / 2},${cy} ${box.x},${cy}` : `M${x},${y} C${cx},${y} ${cx},${y} ${cx},${cy + (y < cy ? -box.h / 2 : box.h / 2)}`} />;
        })}
      </svg>
      <div className="route-return" style={{ left: box.x, top: cy - box.h / 2, width: box.w, height: box.h }}>
        <IslandIcon name="route" size={18} />
        {text}
      </div>
    </>
  );
}

/** 节点下方的章节标记(平台层):章色圆点 + 章名;未分章用琥珀色虚线标签 */
function ChapterMark({ id, x, y }: { id: string; x: number; y: number }) {
  const { chapterOf, marks } = useScrollEditor();
  if (!chapterOf || !(id in chapterOf)) return null;
  const ch = chapterOf[id];
  // 打开了路线的线上,同一章的幕总在一条色带里,章名写在色带上就够了
  if (ch && marks) return null;
  return ch ? (
    <span className="scroll-node-chapter" style={{ left: x, top: y }} title={ch.label}>
      <i aria-hidden="true" style={{ background: ch.color }} />
      {ch.label}
    </span>
  ) : (
    <span className="scroll-node-chapter loose" style={{ left: x, top: y }}>
      未分章
    </span>
  );
}

const HIDDEN_HANDLE: CSSProperties = { opacity: 0, pointerEvents: "none", width: 4, height: 4, minWidth: 0, minHeight: 0, border: 0 };
const PORT_HANDLE: CSSProperties = { opacity: 0, width: 16, height: 16, minWidth: 0, minHeight: 0, border: 0, background: "transparent" };

/** 把模型坐标的点换成节点盒内的定位样式（Handle 用） */
const at = (x: number, y: number, ox: number, oy: number): CSSProperties => ({ left: x - ox, top: y - oy, right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" });

function useNodeModel(id: string) {
  const { model } = useScrollEditor();
  return model ? { model, node: model.nodes.find((n) => n.id === id) } : { model: null, node: undefined };
}

function NodeSvg({ ox, oy, children }: { ox: number; oy: number; children: React.ReactNode }) {
  return (
    <svg className="scroll-node-svg" width={SCROLL_BOX.w} height={SCROLL_BOX.h} overflow="visible">
      <g transform={`translate(${-ox},${-oy})`}>{children}</g>
    </svg>
  );
}

function ScrollStartNode({ id, positionAbsoluteX: ox, positionAbsoluteY: oy }: NodeProps) {
  const { model, node } = useNodeModel(id);
  const { dimmed, gone } = useScrollEditor();
  const c = node?.center ?? { x: ox + 80, y: oy + 50 };
  const r = model?.geometry.startRadius ?? 15;
  const dot = model?.choiceDots.find((d) => d.node === id);
  const trunk = model?.tracks.find((t) => t.id === `${id}:trunk`);
  return (
    <div className={`scroll-node scroll-node-start${dimmed?.has(id) ? " chapter-dim" : ""}${gone?.has(id) ? " chapter-gone" : ""}`} aria-label="开始">
      <NodeSvg ox={ox} oy={oy}>
        {trunk && <TrackPath track={trunk} />}
        {node && model && <ScrollNodeGlyph node={node} orientation="lr" geometry={model.geometry} />}
        {dot && <ChoiceDotMark dot={dot} r={model!.geometry.choiceRadius} />}
        <text x={c.x} y={c.y + r + 16} textAnchor="middle" className="scroll-start-label">
          开始
        </text>
      </NodeSvg>
      <Handle id="r" type="source" position={Position.Right} style={{ ...PORT_HANDLE, ...at(c.x + r, c.y, ox, oy) }} />
      <Handle id="t" type="source" position={Position.Top} style={{ ...HIDDEN_HANDLE, ...at(c.x, c.y - r, ox, oy) }} />
      <Handle id="b" type="source" position={Position.Bottom} style={{ ...HIDDEN_HANDLE, ...at(c.x, c.y + r, ox, oy) }} />
    </div>
  );
}

function ScrollShotNode({ id, data, selected, positionAbsoluteX: ox, positionAbsoluteY: oy }: NodeProps) {
  const { model, node } = useNodeModel(id);
  const { warnings, unreached, dimmed, gone, marks } = useScrollEditor();
  const d = data as { title: string; missing?: boolean; onOpen?: (rect: DOMRect) => void };
  const rect = node?.rect ?? { x: ox, y: oy, w: SCROLL_BOX.w, h: SCROLL_BOX.h };
  const cy = rect.y + rect.h / 2;
  const dot = model?.choiceDots.find((c) => c.node === id);
  const trunk = model?.tracks.find((t) => t.id === `${id}:trunk`);
  const warning = warnings[id];
  return (
    <div
      className={`scroll-node scroll-node-shot${selected ? " selected" : ""}${node && !node.reachable ? " orphan" : ""}${unreached?.has(id) ? " unreached" : ""}${dimmed?.has(id) ? " chapter-dim" : ""}${gone?.has(id) ? " chapter-gone" : ""}`}
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击进入分镜画布 · 右键编辑"
      aria-label={d.title}
    >
      <NodeSvg ox={ox} oy={oy}>
        {trunk && <TrackPath track={trunk} />}
        {node && model && <ScrollNodeGlyph node={node} status={node.status} orientation="lr" geometry={model.geometry} />}
        {dot && <ChoiceDotMark dot={dot} r={model!.geometry.choiceRadius} />}
      </NodeSvg>
      {warning && (
        <span className="scroll-node-warn" style={{ left: rect.x - ox + rect.w / 2, top: rect.y - oy - (node?.status?.marker ? 40 : 10) - (marks?.starts.has(id) || marks?.ends.has(id) ? 28 : 0) }}>
          {warning}
        </span>
      )}
      <RouteMark id={id} x={rect.x - ox + rect.w / 2} y={rect.y - oy - (node?.status?.marker ? 40 : 10)} />
      <ChapterMark id={id} x={rect.x - ox + rect.w / 2} y={rect.y - oy + rect.h + 30} />
      <Handle id="l" type="target" position={Position.Left} style={{ ...PORT_HANDLE, ...at(rect.x, cy, ox, oy) }} />
      <Handle id="r" type="source" position={Position.Right} style={{ ...PORT_HANDLE, ...at(rect.x + rect.w, cy, ox, oy) }} />
      <Handle id="t" type="source" position={Position.Top} style={{ ...HIDDEN_HANDLE, ...at(rect.x + rect.w / 2, rect.y, ox, oy) }} />
      <Handle id="b" type="source" position={Position.Bottom} style={{ ...HIDDEN_HANDLE, ...at(rect.x + rect.w / 2, rect.y + rect.h, ox, oy) }} />
      <Handle id="sl" type="source" position={Position.Left} style={{ ...HIDDEN_HANDLE, ...at(rect.x, cy, ox, oy) }} />
      <Handle id="sr" type="target" position={Position.Right} style={{ ...HIDDEN_HANDLE, ...at(rect.x + rect.w, cy, ox, oy) }} />
      <Handle id="st" type="target" position={Position.Top} style={{ ...HIDDEN_HANDLE, ...at(rect.x + rect.w / 2, rect.y, ox, oy) }} />
      <Handle id="sb" type="target" position={Position.Bottom} style={{ ...HIDDEN_HANDLE, ...at(rect.x + rect.w / 2, rect.y + rect.h, ox, oy) }} />
    </div>
  );
}

function ScrollEndingNode({ id, data, selected, positionAbsoluteX: ox, positionAbsoluteY: oy }: NodeProps) {
  const { model, node } = useNodeModel(id);
  const { warnings, unreached, dimmed, gone } = useScrollEditor();
  const d = data as { title: string; onOpen?: (rect: DOMRect) => void };
  const c = node?.center ?? { x: ox + 80, y: oy + 50 };
  const r = (model?.geometry.endingRadius ?? 18) + 6;
  const warning = warnings[id];
  return (
    <div
      className={`scroll-node scroll-node-ending${selected ? " selected" : ""}${unreached?.has(id) ? " unreached" : ""}${dimmed?.has(id) ? " chapter-dim" : ""}${gone?.has(id) ? " chapter-gone" : ""}`}
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击进入结局分镜画布 · 右键编辑"
      aria-label={`结局 ${d.title}`}
    >
      <NodeSvg ox={ox} oy={oy}>{node && model && <ScrollNodeGlyph node={node} status={node.status} orientation="lr" geometry={model.geometry} />}</NodeSvg>
      {warning && (
        <span className="scroll-node-warn" style={{ left: c.x - ox, top: c.y - oy - r - (node?.status?.marker ? 40 : 10) }}>
          {warning}
        </span>
      )}
      <ChapterMark id={id} x={c.x - ox} y={c.y - oy + r + 34} />
      <Handle id="l" type="target" position={Position.Left} style={{ ...PORT_HANDLE, ...at(c.x - r, c.y, ox, oy) }} />
      {/* 结局分镜上若挂了选择卡，选择线从这里出发 */}
      <Handle id="r" type="source" position={Position.Right} style={{ ...HIDDEN_HANDLE, ...at(c.x + r, c.y, ox, oy) }} />
      <Handle id="sr" type="target" position={Position.Right} style={{ ...HIDDEN_HANDLE, ...at(c.x + r, c.y, ox, oy) }} />
      <Handle id="st" type="target" position={Position.Top} style={{ ...HIDDEN_HANDLE, ...at(c.x, c.y - r, ox, oy) }} />
      <Handle id="sb" type="target" position={Position.Bottom} style={{ ...HIDDEN_HANDLE, ...at(c.x, c.y + r, ox, oy) }} />
    </div>
  );
}

export const scrollNodeTypes = { start: ScrollStartNode, shot: ScrollShotNode, ending: ScrollEndingNode };

/** 插入点位置：轨道 30% / 50% / 70% 处里离选项文字与条件闸最远的一处（固定位置，不跟随鼠标，免得挡住点轨道编辑） */
function insertPoint(track: Track, avoid: { x: number; y: number }[]): { x: number; y: number } {
  const total = track.points.reduce((s, p, k) => (k ? s + Math.abs(p.x - track.points[k - 1]!.x) + Math.abs(p.y - track.points[k - 1]!.y) : 0), 0);
  let best = pointAt(track.points, total / 2);
  let bestD = -1;
  for (const f of [0.5, 0.3, 0.7]) {
    const p = pointAt(track.points, total * f);
    const d = Math.min(Infinity, ...avoid.map((a) => Math.hypot(a.x - p.x, a.y - p.y)));
    if (d > bestD + 8) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/**
 * 长卷轨道边：路径取自长卷模型（不用 React Flow 给的端点）。
 * 交互沿用 ADR-023：按住轨道抓离鼠标较近的一端拖动换方位；纯点击开「编辑连线」；
 * 悬停时出现插入点（平台层），点击在此插入分镜。
 */
function ScrollTrackEdge(props: EdgeProps) {
  const { model, onInsert, readOnly } = useScrollEditor();
  const [hover, setHoverNow] = useState(false);
  // 鼠标从轨道移到插入点上时轨道先收到 leave：延迟收起，进入插入点即取消
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setHover = (on: boolean) => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
    if (on) setHoverNow(true);
    else leaveTimer.current = setTimeout(() => setHoverNow(false), 220);
  };
  const data = props.data as {
    interaction?: EdgeInteraction;
    onDragStart?: (end: "source" | "target") => void;
    onHover?: (hovered: boolean) => void;
    highlight?: boolean;
    danger?: boolean;
    /** 任何选法都没人走过（路径表），值为原因 */
    unreached?: string;
    /** 往前跨章（倒叙，ADR-064 D6）：只提示 */
    backward?: boolean;
    /** 两端都在「只看本章」之外 */
    dimmed?: boolean;
    /** 打开章节路线以后不走的老连线(ADR-097) */
    asleep?: boolean;
    /** 有一端整个收起来了 */
    hidden?: boolean;
  };
  const track = model?.tracks.find((t) => t.id === props.id);
  if (!track || data?.hidden) return null;
  const gate = model!.gates.find((g) => g.edge === props.id);
  const first = track.points[0]!;
  const last = track.points[track.points.length - 1]!;
  const grabNearestEnd = (ev: ReactPointerEvent) => {
    if (!data?.onDragStart || !data.interaction) return;
    const m = screenToCanvas(ev.clientX, ev.clientY);
    const dSource = Math.hypot(m.x - first.x, m.y - first.y);
    const dTarget = Math.hypot(m.x - last.x, m.y - last.y);
    const canSource = data.interaction.sourceSides.length > 1;
    const canTarget = data.interaction.targetSides.length > 1;
    if (dTarget < dSource && canTarget) data.onDragStart("target");
    else if (canSource) data.onDragStart("source");
    else if (canTarget) data.onDragStart("target");
  };
  const insertable = !readOnly && track.kind === "guard" && onInsert;
  const plus = insertable && hover ? insertPoint(track, [...(track.label ? [{ x: track.label.x, y: track.label.y + 8 }] : []), ...(gate ? [gate] : [])]) : null;
  return (
    <g className={`scroll-track${data?.highlight ? " highlight" : ""}${data?.danger ? " danger" : ""}${data?.unreached ? " unreached" : ""}${data?.backward ? " backward" : ""}${data?.dimmed ? " chapter-dim" : ""}${data?.asleep ? " asleep" : ""}`}>
      <TrackPath track={track} emphasis={data?.highlight} />
      {gate && <GateMark gate={gate} />}
      <TrackLabelText track={track} />
      {data?.danger && track.label && (
        <text x={track.label.x} y={track.label.y + 14} textAnchor={track.label.anchor} className="scroll-track-danger">
          未声明的变量
        </text>
      )}
      {data?.backward && (() => {
        const p = insertPoint(track, track.label ? [{ x: track.label.x, y: track.label.y + 8 }] : []);
        return (
          <text x={p.x} y={p.y - 8} textAnchor="middle" className="scroll-track-backward">
            往前跨章（倒叙）· 只提示
          </text>
        );
      })()}
      {data?.asleep && (() => {
        const p = insertPoint(track, track.label ? [{ x: track.label.x, y: track.label.y + 8 }] : []);
        return (
          <text x={p.x} y={p.y - 7} textAnchor="middle" className="scroll-track-asleep">
            关掉路线才走
          </text>
        );
      })()}
      {!data?.danger && data?.unreached && (() => {
        const p = track.label ? { x: track.label.x, y: track.label.y + 14, anchor: track.label.anchor } : { ...insertPoint(track, []), anchor: "middle" as const };
        return (
          <text x={p.x} y={track.label ? p.y : p.y - 6} textAnchor={p.anchor} className="scroll-track-unreached">
            没人走过
          </text>
        );
      })()}
      <path
        d={track.path}
        className="scroll-track-hit"
        onPointerEnter={() => {
          data?.onHover?.(true);
          if (insertable) setHover(true);
        }}
        onPointerLeave={() => {
          data?.onHover?.(false);
          setHover(false);
        }}
        onPointerDown={grabNearestEnd}
      >
        {data?.asleep ? <title>打开了章节路线，玩家走完这一幕由路线决定去哪，不走这条。关掉路线以后照旧走</title> : data?.unreached && <title>{data.unreached}</title>}
      </path>
      {plus && (
        <g
          className="scroll-insert"
          role="button"
          aria-label="在此插入分镜"
          transform={`translate(${plus.x},${plus.y})`}
          onPointerEnter={() => setHover(true)}
          onPointerLeave={() => setHover(false)}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onInsert?.(track.id, plus);
            setHoverNow(false);
          }}
        >
          <circle r={14} className="scroll-insert-hit" />
          <circle r={9} className="scroll-insert-ring" />
          <path d="M-4,0H4M0,-4V4" className="scroll-insert-plus" />
          <text x={14} y={-12} className="scroll-insert-tip">
            在此插入分镜
          </text>
        </g>
      )}
    </g>
  );
}

export const scrollEdgeTypes = { guard: ScrollTrackEdge };
