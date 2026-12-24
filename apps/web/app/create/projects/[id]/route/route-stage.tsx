"use client";

/** 章节路线的画布(ADR-097):拖卡片、从圆点拉线、点一章看设置。怎么接合不合规矩由页面判断,这里只管画和手势 */
import { ReactFlow, applyNodeChanges, useNodesInitialized, useReactFlow, useStore, type Edge, type Node, type NodeChange } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChapterRoute } from "@actiwave/dsl";
import { STOP_BOX, stopPositions, stopNote } from "./route-view";
import { RouteFlowContext, routeEdgeTypes, routeNodeTypes, type RouteFlowContextValue } from "./route-flow";

export type Picked = { stop: string } | { link: string } | null;
export const linkId = (from: string, to: string) => `${from}>${to}`;
/** 停靠在右边的设置面板占的宽度(含边距) */
export const PANEL_ROOM = 374;

export function RouteStage({
  route,
  flow,
  jumps,
  picked,
  panelOpen,
  fitKey,
  onPick,
  onMove,
  onLink,
  onDelete,
  onWidth,
  children,
}: {
  route: ChapterRoute;
  flow: RouteFlowContextValue;
  jumps: ReadonlyArray<{ from: string; to: string }>;
  picked: Picked;
  panelOpen: boolean;
  /** 变了就把整张图重新放进视口 */
  fitKey: number;
  onPick: (next: Picked) => void;
  /** 拖完一张卡:所有卡现在的位置 */
  onMove: (at: Map<string, { x: number; y: number }>) => void;
  onLink: (from: string, to: string) => void;
  onDelete: (stops: string[], links: Array<{ from: string; to: string }>) => void;
  onWidth: (w: number) => void;
  children?: ReactNode;
}) {
  const { preview, cards, walk } = flow;
  /** 走一遍时只能点,不能改 */
  const fixed = preview || walk !== undefined;
  const pickedStop = picked && "stop" in picked ? picked.stop : null;
  const pickedLink = picked && "link" in picked ? picked.link : null;
  const { fitView, getViewport, setViewport } = useReactFlow();
  const width = useStore((s) => s.width);
  useEffect(() => {
    if (width > 0) onWidth(width);
  }, [width, onWidth]);

  const positions = useMemo(() => stopPositions(route), [route]);
  const [nodes, setNodes] = useState<Node[]>([]);
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return route.stops.map(({ chapter }) => {
        const card = cards.get(chapter);
        return {
          ...(old.get(chapter) ?? { id: chapter, type: "stop", data: {} }),
          position: positions.get(chapter)!,
          selected: !walk && pickedStop === chapter,
          deletable: !card?.first,
          ...(walk ? { className: walk.marks.get(chapter)?.tone === "open" ? "walk-open" : "walk-still" } : { className: undefined }),
          ariaLabel: card ? `${card.title}，${stopNote(card).text}` : chapter,
        };
      });
    });
  }, [route.stops, positions, cards, pickedStop, walk]);

  const edges = useMemo<Edge[]>(
    () => [
      ...jumps
        .filter((j) => !route.links.some((l) => l.from === j.from && l.to === j.to))
        .map((j) => ({ id: `jump:${linkId(j.from, j.to)}`, type: "jump", source: j.from, target: j.to, selectable: false, focusable: false, deletable: false, markerEnd: "route-arrow-jump" })),
      ...route.links.map((l) => {
        const id = linkId(l.from, l.to);
        const walked = walk?.links.has(id) === true;
        const near = walked || (walk ? walk.marks.get(l.from)?.tone === "visited" && walk.marks.get(l.to)?.tone === "open" : pickedStop === l.from || pickedStop === l.to || pickedLink === id);
        return { id, type: "link", source: l.from, target: l.to, selected: !walk && pickedLink === id, selectable: !fixed, focusable: !fixed, zIndex: near ? 1 : 0, data: { near: near && !walk }, markerEnd: walked ? "route-arrow-walked" : near ? "route-arrow-near" : "route-arrow" };
      }),
    ],
    [route.links, jumps, pickedStop, pickedLink, fixed, walk],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setNodes((ns) => applyNodeChanges(changes.filter((c) => c.type !== "remove" && c.type !== "select"), ns));
      const on = changes.find((c) => c.type === "select" && c.selected);
      if (on && on.type === "select") onPick({ stop: on.id });
    },
    [onPick],
  );

  const fit = useCallback(
    (duration = 240) =>
      void fitView({ padding: { top: "104px", left: "44px", right: panelOpen ? `${PANEL_ROOM + 20}px` : "44px", bottom: preview ? "56%" : "88px" }, maxZoom: 1, minZoom: 0.4, duration }),
    [fitView, panelOpen, preview],
  );
  const measured = useNodesInitialized();
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const fitted = useRef<number | null>(null);
  /** 为设置面板往左让了多少 */
  const shifted = useRef(0);
  useEffect(() => {
    if (!measured || width === 0 || fitted.current === fitKey) return;
    fitRef.current(fitted.current === null ? 0 : 240);
    fitted.current = fitKey;
    shifted.current = 0;
  }, [measured, width, fitKey]);

  // 设置面板停靠在右边:选中的卡被盖住时把画布往左让,收起来时让回去
  useEffect(() => {
    const { x, y, zoom } = getViewport();
    const at = pickedStop && positions.get(pickedStop);
    const over = panelOpen && at && width > 0 ? Math.max(0, (at.x + STOP_BOX.w) * zoom + x - (width - PANEL_ROOM - 24)) : 0;
    const move = panelOpen ? -over : shifted.current;
    shifted.current = panelOpen ? shifted.current + over : 0;
    if (move !== 0) void setViewport({ x: x + move, y, zoom }, { duration: 200 });
    // 只在换了选中的章、面板开合时让位,拖动和改线不挪画布
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedStop, panelOpen, width]);

  return (
    <RouteFlowContext.Provider value={flow}>
      <svg className="route-markers" aria-hidden>
        <defs>
          {["route-arrow", "route-arrow-near", "route-arrow-walked", "route-arrow-jump"].map((id) => (
            <marker key={id} id={id} className={id} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M2 1.5L8.5 5 2 8.5" />
            </marker>
          ))}
        </defs>
      </svg>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={routeNodeTypes}
        edgeTypes={routeEdgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={(changes) => {
          const on = changes.find((c) => c.type === "select" && c.selected);
          if (on && on.type === "select") onPick({ link: on.id });
        }}
        onPaneClick={() => onPick(null)}
        onNodeDragStop={(_, moved) => onMove(new Map(nodes.map((n) => [n.id, n.id === moved.id ? moved.position : n.position])))}
        onConnect={(c) => onLink(c.source, c.target)}
        onDelete={(gone) => onDelete(gone.nodes.map((n) => n.id), gone.edges.map((e) => ({ from: e.source, to: e.target })))}
        nodesDraggable={!fixed}
        nodesConnectable={!fixed}
        elementsSelectable={!preview}
        nodesFocusable={!preview}
        selectNodesOnDrag={false}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        deleteKeyCode={fixed ? null : ["Backspace", "Delete"]}
        connectionRadius={36}
        minZoom={0.3}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
      >
        {children}
      </ReactFlow>
    </RouteFlowContext.Provider>
  );
}
