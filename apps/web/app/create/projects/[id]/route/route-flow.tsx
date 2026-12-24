"use client";

/**
 * 章节路线图 · React Flow 的节点与连线(ADR-095):一站一张卡,从右边的点拉到下一张卡就是「走完以后能去」。
 * 剧情里直接跳去别的章的,画成虚线,只看不改。
 */
import { BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, type EdgeProps, type NodeProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import { IslandIcon } from "@/components/icons";
import { stopNote, type StopCard } from "./route-view";

export interface RouteFlowContextValue {
  cards: ReadonlyMap<string, StopCard>;
  /** 卡片上面的小标签:开启条件、走完几处才开 */
  badges: ReadonlyMap<string, { lock?: string; open?: string }>;
  /** 走不通的站 */
  bad: ReadonlySet<string>;
  /** 还没打开路线时只看不改,第二行写第几章 */
  preview: boolean;
  onUnlink: (from: string, to: string) => void;
}
export const RouteFlowContext = createContext<RouteFlowContextValue>({ cards: new Map(), badges: new Map(), bad: new Set(), preview: false, onUnlink: () => undefined });

function StopNode({ id, selected }: NodeProps) {
  const { cards, badges, bad, preview } = useContext(RouteFlowContext);
  const card = cards.get(id);
  if (!card) return null;
  const note = preview ? { text: card.ordinal } : stopNote(card);
  const badge = badges.get(id);
  return (
    <div className={`route-stop${selected ? " selected" : ""}${bad.has(id) ? " bad" : ""}`}>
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
      <Handle type="target" position={Position.Left} isConnectable={!preview} className={card.first ? "first" : undefined} />
      <span className="route-stop-pic">{card.pictureUrl ? <img src={card.pictureUrl} alt="" draggable={false} /> : <IslandIcon name="image" size={22} />}</span>
      <strong title={card.title}>{card.title}</strong>
      <small className={"warn" in note ? "warn" : undefined}>{note.text}</small>
      <Handle type="source" position={Position.Right} isConnectable={!preview} />
    </div>
  );
}

function LinkEdge({ source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, markerEnd, data }: EdgeProps) {
  const { onUnlink, cards, preview } = useContext(RouteFlowContext);
  const [path, x, y] = getBezierPath({ sourceX, sourceY, targetX: targetX - 3, targetY, sourcePosition, targetPosition });
  const near = Boolean((data as { near?: boolean } | undefined)?.near);
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} interactionWidth={22} className={`route-link${selected || near ? " near" : ""}`} />
      {selected && !preview && (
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
