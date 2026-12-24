"use client";

/**
 * 章节路线图 · React Flow 的节点与连线(ADR-097):一站一张卡,从右边的点拉到下一张卡就是「走完以后能去」。
 * 剧情里直接跳去别的章的,画成虚线,只看不改。
 */
import { BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, useStore, type EdgeProps, type NodeProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import { IslandIcon } from "@/components/icons";
import { linkPath } from "./link-path";
import { stopNote, type StopCard } from "./route-view";

/** 走一遍时一站的样子:去过的带序号,别的带一个小标签 */
export interface WalkMark {
  tone: "visited" | "open" | "lock" | "far";
  order?: number;
  text?: string;
}

export interface RouteFlowContextValue {
  cards: ReadonlyMap<string, StopCard>;
  /** 卡片上面的小标签:开启条件、走完几处才开 */
  badges: ReadonlyMap<string, { lock?: string; open?: string }>;
  /** 走不通的站 */
  bad: ReadonlySet<string>;
  /** 还没打开路线时只看不改,第二行写第几章 */
  preview: boolean;
  /** 正在走一遍:各站的样子、走过的线(from>to) */
  walk?: { marks: ReadonlyMap<string, WalkMark>; links: ReadonlySet<string> };
  onUnlink: (from: string, to: string) => void;
}
export const RouteFlowContext = createContext<RouteFlowContextValue>({ cards: new Map(), badges: new Map(), bad: new Set(), preview: false, onUnlink: () => undefined });

function StopNode({ id, selected }: NodeProps) {
  const { cards, badges, bad, preview, walk } = useContext(RouteFlowContext);
  const card = cards.get(id);
  if (!card) return null;
  const mark = walk?.marks.get(id);
  const note = preview ? { text: card.ordinal } : stopNote(card);
  const badge = walk ? undefined : badges.get(id);
  const fixed = preview || walk !== undefined;
  return (
    <div className={`route-stop${selected ? " selected" : ""}${!walk && bad.has(id) ? " bad" : ""}${mark ? ` walk-${mark.tone}` : ""}`}>
      {mark?.order !== undefined && <i className="route-stop-order">{mark.order}</i>}
      {mark?.text && (
        <span className="route-stop-badges">
          <span className={mark.tone}>
            {mark.tone === "lock" && <IslandIcon name="lock" size={12} />}
            {mark.text}
          </span>
        </span>
      )}
      {badge && (badge.lock || badge.open) && (
        <span className="route-stop-badges">
          {badge.lock && (
            <span className="lock">
              <IslandIcon name="lock" size={12} />
              {badge.lock}
            </span>
          )}
          {badge.open && <span>{badge.open}</span>}
        </span>
      )}
      <Handle type="target" position={Position.Left} isConnectable={!fixed} className={card.first ? "first" : undefined} />
      <span className="route-stop-pic">{card.pictureUrl ? <img src={card.pictureUrl} alt="" draggable={false} /> : <IslandIcon name="image" size={22} />}</span>
      <strong title={card.title}>{card.title}</strong>
      <small className={"warn" in note ? "warn" : undefined}>{note.text}</small>
      <Handle type="source" position={Position.Right} isConnectable={!fixed} />
    </div>
  );
}

function LinkEdge({ source, target, sourceX, sourceY, targetX, targetY, selected, markerEnd, data }: EdgeProps) {
  const { onUnlink, cards, preview, walk } = useContext(RouteFlowContext);
  const { path, x, y } = useStore(
    (s) => linkPath({ x: sourceX, y: sourceY }, { x: targetX - 3, y: targetY }, [...s.nodeLookup.values()].filter((n) => n.id !== source && n.id !== target).map((n) => n.internals.positionAbsolute)),
    (a, b) => a.path === b.path,
  );
  const near = Boolean((data as { near?: boolean } | undefined)?.near);
  const stage = !walk
    ? ""
    : walk.links.has(`${source}>${target}`)
      ? " walked"
      : walk.marks.get(source)?.tone === "visited" && walk.marks.get(target)?.tone === "open"
        ? " near"
        : " far";
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} interactionWidth={22} className={`route-link${selected || near ? " near" : ""}${stage}`} />
      {selected && !preview && !walk && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="route-unlink nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
            aria-label={`断开「${cards.get(source)?.title}」到「${cards.get(target)?.title}」`}
            title="断开这条线"
            onClick={() => onUnlink(source, target)}
          >
            <IslandIcon name="close" size={14} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function JumpEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd }: EdgeProps) {
  const [path, x, y] = getBezierPath({ sourceX, sourceY, targetX: targetX - 3, targetY, sourcePosition, targetPosition, curvature: 0.5 });
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} interactionWidth={0} className="route-jump" />
      <EdgeLabelRenderer>
        <span className="route-jump-label" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          剧情里直接去
        </span>
      </EdgeLabelRenderer>
    </>
  );
}

export const routeNodeTypes = { stop: StopNode };
export const routeEdgeTypes = { link: LinkEdge, jump: JumpEdge };
