"use client";

import { useCreatorProject, useCreatorProjectGraph } from "@actiwave/api/react";
import type { ShotSummary } from "@actiwave/api";
import type { Condition, Graph, GraphNode, VariableDecl } from "@actiwave/dsl";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  getBezierPath,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Loading } from "@/components/loading";

/**
 * 分支图画布:DSL Graph → React Flow 可视化,沉浸式全屏(壳由 isImmersivePath 退掉)。
 * 布局策略(粗排 + 用户掌权,不做全局交叉最小化):
 * - 首次进入:按拓扑深度自左向右排 x,再跑一次纵向分配(y-only 布局);
 * - 「自动布局」:x 完全不动(保留手拖的层),只重排 y,让边 label 落在空白处;
 * - 在连线上按住拖动:抓住左端沿源卡上/下/右缘滑动,松手吸附最近锚点;偏好持久化;
 * - 拖动节点位置、纵向布局、边出发点偏好均存 localStorage,不污染 DSL。
 * 编辑(增删节点/边)与保存待编辑器正式立项接入。
 */

type LayoutMap = Record<string, { x: number; y: number }>;
type EdgePref = "r" | "t" | "b";

const LAYER_GAP = 300;
const SLOT_GAP = 170;
/** 视为同列/同行的容差(卡宽 230 / 卡高约 78) */
const COL_W = 240;
const ROW_H = 90;

// v4:去掉主线中线特权,改为拓扑初排 + y-only 重排 + 边出发点偏好
const layoutKeyOf = (projectId: string) => `actiwave.graph-layout:v4:${projectId}`;
const prefKeyOf = (projectId: string) => `actiwave.graph-edge-pref:v1:${projectId}`;
const edgeKeyOf = (e: { from: string; to: string }, i: number) => `${e.from}->${e.to}#${i}`;

function loadJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function loadLayout(key: string): LayoutMap {
  return loadJson<LayoutMap>(key) ?? {};
}

function saveLayout(key: string, map: LayoutMap) {
  window.localStorage.setItem(key, JSON.stringify(map));
}

function loadPrefs(key: string): Record<string, EdgePref> {
  return loadJson<Record<string, EdgePref>>(key) ?? {};
}

function savePrefs(key: string, prefs: Record<string, EdgePref>) {
  window.localStorage.setItem(key, JSON.stringify(prefs));
}

// ---------- 守卫条件 → 人类可读 ----------

const OP_SYMBOL: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

function conditionText(c: Condition): string {
  if (c.all) return c.all.map(conditionText).join(" 且 ");
  if (c.any) return c.any.map(conditionText).join(" 或 ");
  if (c.not) return `非(${conditionText(c.not)})`;
  const value = typeof c.value === "boolean" ? (c.value ? "真" : "假") : c.value;
  return `${c.var} ${OP_SYMBOL[c.op ?? ""] ?? c.op} ${value}`;
}

/** 递归收集守卫里引用的变量名(对照变量声明表,未声明标红) */
function collectVars(c: Condition, acc: Set<string>) {
  if (c.all) c.all.forEach((x) => collectVars(x, acc));
  if (c.any) c.any.forEach((x) => collectVars(x, acc));
  if (c.not) collectVars(c.not, acc);
  if (c.var) acc.add(c.var);
}

function edgeLabel(e: { label?: string; guard?: Condition }): string {
  const guard = e.guard ? conditionText(e.guard) : "";
  if (e.label && guard) return `${e.label} · ${guard}`;
  return e.label ?? guard;
}

// ---------- 布局 ----------

/** 拓扑深度(最长路径),初始布局的自左向右分层依据 */
function computeDepth(graph: Graph): Map<string, number> {
  const depth = new Map<string, number>();
  for (let i = 0; i < graph.nodes.length; i++) {
    for (const e of graph.edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0)) depth.set(e.to, d);
    }
  }
  return depth;
}

/** 屏幕坐标 → 画布坐标(读 viewport 的内联 transform;React Flow 输出 translate+scale,
 *  而非 matrix,且 translate 相对容器原点,需补容器在视口中的偏移) */
function screenToCanvas(clientX: number, clientY: number): { x: number; y: number } {
  const vp = document.querySelector(".react-flow__viewport") as HTMLElement | null;
  const m = vp?.style.transform.match(
    /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)(?:\s*scale\((-?[\d.]+)\))?/,
  );
  const box = vp?.parentElement?.getBoundingClientRect();
  const tx = (m ? Number(m[1]) : 0) + (box?.left ?? 0);
  const ty = (m ? Number(m[2]) : 0) + (box?.top ?? 0);
  const zoom = m && m[3] !== undefined ? Number(m[3]) : 1;
  return { x: (clientX - tx) / zoom, y: (clientY - ty) / zoom };
}

/**
 * 鼠标到源卡「上-右-下」三边折线的正交投影:按鼠标相对卡片的水平带选边
 * (上方→上边、下方→下边、卡高水平带内→右边),再在该边上取投影点(clamp 边长内)。
 * 按方位连续换边,锚点沿 上边→右上角→右边→右下角→下边 滑动——
 * 「最近点」方案拖拽时几乎永远落在同一条边上,选它会卡死在一条边。
 */
function projectToEdge(
  rect: { x: number; y: number; w: number; h: number },
  m: { x: number; y: number },
): { x: number; y: number; side: EdgePref } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  if (m.y < rect.y) return { x: clamp(m.x, rect.x, rect.x + rect.w), y: rect.y, side: "t" };
  if (m.y > rect.y + rect.h)
    return { x: clamp(m.x, rect.x, rect.x + rect.w), y: rect.y + rect.h, side: "b" };
  return { x: rect.x + rect.w, y: clamp(m.y, rect.y, rect.y + rect.h), side: "r" };
}

/**
 * 纵向分配。横坐标不在此函数职责内——由拓扑深度唯一决定(见 depth),
 * 这样自动布局能纠回被历史缓存/手调弄乱的层位,节点 extent 也锁在正确列上。
 * - 用户手调过出发点的边优先:上出 → 目标在父上方一格,下出 → 下方,右出 → 同排;
 * - 无偏好的边:该节点只有一个后继时按层号奇偶上下交替(主链波浪,不产生水平直边),
 *   多个后继按声明序交替上/下;
 * - 同列碰撞时向下顺延。目标是 label 与节点不相交,不追求消除全部边交叉(交给手调)。
 */
function assignY(graph: Graph, prefs: Record<string, EdgePref>): {
  pos: LayoutMap;
  depth: Map<string, number>;
} {
  const depth = computeDepth(graph);
  const xOf = (id: string) => (depth.get(id) ?? 0) * LAYER_GAP;
  const placed: { x: number; y: number }[] = [];
  const collides = (x: number, y: number) =>
    placed.some((p) => Math.abs(p.x - x) < COL_W && Math.abs(p.y - y) < ROW_H);
  const resolve = (x: number, y: number) => {
    let yy = y;
    while (collides(x, yy)) yy += SLOT_GAP;
    return yy;
  };
  const place = (id: string, y: number, pos: LayoutMap) => {
    const x = xOf(id);
    const yy = resolve(x, y);
    pos[id] = { x, y: yy };
    placed.push({ x, y: yy });
  };

  const outsOf = new Map<string, { from: string; to: string; i: number }[]>();
  graph.edges.forEach((e, i) => {
    const list = outsOf.get(e.from) ?? [];
    list.push({ from: e.from, to: e.to, i });
    outsOf.set(e.from, list);
  });

  const pos: LayoutMap = {};
  const root = graph.nodes.find((n) => n.kind === "start") ?? graph.nodes[0];
  if (root) {
    place(root.id, 0, pos);
  }

  const queue: string[] = root ? [root.id] : [];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    const p = pos[id]!;
    const outs = outsOf.get(id) ?? [];
    const prefEdges: { to: string; pref: EdgePref }[] = [];
    const autoEdges: { to: string }[] = [];
    for (const e of outs) {
      const pref = prefs[edgeKeyOf(e, e.i)];
      if (pref) prefEdges.push({ to: e.to, pref });
      else autoEdges.push({ to: e.to });
    }
    for (const { to, pref } of prefEdges) {
      if (pos[to]) continue;
      const dy = pref === "t" ? -SLOT_GAP : pref === "b" ? SLOT_GAP : 0;
      place(to, p.y + dy, pos);
      queue.push(to);
    }
    const n = autoEdges.length;
    for (let k = 0; k < n; k++) {
      const to = autoEdges[k]!.to;
      if (pos[to]) continue;
      // 所有子节点都相对父节点错开(不产生水平直边,label 始终落在弯线中点):
      // 单后继按层号奇偶上下交替(主链呈波浪);多后继按声明序交替上/下。
      let step: number;
      if (n === 1) {
        step = (depth.get(id) ?? 0) % 2 === 0 ? 1 : -1;
      } else {
        step = Math.ceil((k + 1) / 2) * (k % 2 === 0 ? -1 : 1);
      }
      place(to, p.y + step * SLOT_GAP, pos);
      queue.push(to);
    }
  }

  // 防御:孤立(不可达)节点按声明序排在画布下方
  let fallbackRow = 0;
  for (const n of graph.nodes) {
    if (!pos[n.id]) {
      place(n.id, 600 + fallbackRow * SLOT_GAP, pos);
      fallbackRow++;
    }
  }
  return { pos, depth };
}

function toFlowNodes(
  graph: Graph,
  shots: ShotSummary[],
  declaredVars: Set<string> | null,
  layout: LayoutMap,
): Node[] {
  const intentOf = new Map(shots.map((s) => [s.id, s]));
  return graph.nodes.map((n) => ({
    id: n.id,
    type: n.kind,
    position: layout[n.id] ?? { x: 0, y: 0 },
    data: nodeData(n, intentOf),
  }));
}

function nodeData(
  n: GraphNode,
  shots: Map<string, ShotSummary>,
): Record<string, unknown> {
  if (n.kind === "shot") {
    const s = shots.get(n.shot);
    return { title: s?.title ?? n.shot, intent: s?.intent ?? null, missing: !s };
  }
  if (n.kind === "ending") return { label: n.label };
  return {};
}

// ---------- 自定义节点 ----------
// 多锚点:边可从右(r)/上(t)/下(b)出发,统一从左(l)进入。
// 锚点仅作连线定位,视觉隐藏(卡片干净)。

function StartNode({ data }: NodeProps) {
  return (
    <div className="graph-node-start">
      ▶ 开始
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="t" type="source" position={Position.Top} />
      <Handle id="b" type="source" position={Position.Bottom} />
    </div>
  );
}

function ShotNode({ data }: NodeProps) {
  const d = data as { title: string; intent: string | null; missing?: boolean };
  return (
    <div className={`graph-node-shot${d.missing ? " missing" : ""}`}>
      <Handle id="l" type="target" position={Position.Left} />
      <h4>{d.title}</h4>
      {d.intent && <p>{d.intent}</p>}
      {d.missing && <p className="graph-node-warn">分镜不存在</p>}
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="t" type="source" position={Position.Top} />
      <Handle id="b" type="source" position={Position.Bottom} />
    </div>
  );
}

function EndingNode({ data }: NodeProps) {
  return (
    <div className="graph-node-ending">
      <Handle id="l" type="target" position={Position.Left} />
      ◆ {String((data as { label?: string }).label ?? "")}
    </div>
  );
}

const nodeTypes = { start: StartNode, shot: ShotNode, ending: EndingNode };

/**
 * 自定义边:label 用 HTML overlay 渲染在连线上方。
 * 位置基准取贝塞尔曲线的**真实中点**(渲染隐形路径后用 getPointAtLength 采样,
 * 坐标均值/控制点均值对强弯曲线都会偏离曲线本体),水平直边例外(见下)。
 * 悬停/拖拽中加粗高亮为交互色(靛蓝,含箭头)。
 * 拖拽换出发点:按下线上任意位置抓住左端——按下瞬间锚点不动(防点击跳变),
 * 首次移动后锚点跟随鼠标在源卡「上-右-下」缘上的投影滑动(data.dragAnchor 覆盖),
 * 松手吸附到所在边并记忆。
 */
function GuardEdge(props: EdgeProps) {
  const measureRef = useRef<SVGPathElement | null>(null);
  const [mid, setMid] = useState<{ x: number; y: number } | null>(null);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const el = measureRef.current;
    if (!el) return;
    const len = el.getTotalLength();
    if (!len) return;
    const pt = el.getPointAtLength(len / 2);
    setMid({ x: pt.x, y: pt.y });
  }, [props.sourceX, props.sourceY, props.targetX, props.targetY, props.sourceHandleId, props.targetHandleId]);
  const data = props.data as {
    danger?: boolean;
    dragging?: boolean;
    dragAnchor?: { x: number; y: number; position: Position };
    onDragStart?: (side: EdgePref) => void;
  };
  // 拖拽中:source 锚点被 dragAnchor 覆盖(跟随鼠标在源卡边缘滑动)
  const dragAnchor = data?.dragAnchor;
  const sx = dragAnchor ? dragAnchor.x : props.sourceX;
  const sy = dragAnchor ? dragAnchor.y : props.sourceY;
  const sPos = dragAnchor
    ? dragAnchor.position
    : props.sourceHandleId === "t"
      ? Position.Top
      : props.sourceHandleId === "b"
        ? Position.Bottom
        : Position.Right;
  const [path] = getBezierPath({
    sourceX: sx,
    sourceY: sy,
    targetX: props.targetX,
    targetY: props.targetY,
    sourcePosition: sPos,
    targetPosition: props.targetPosition ?? Position.Left,
  });
  // 水平直边(右出左进)的曲线中点在卡片之间的空隙里,长文案会横向压卡:
  // 提到卡片顶上方的空白带。弯边 label 中心与曲线中点重合(白底胶囊压线一小段,
  // 但归属明确——业界通行样式)。
  const straight = !dragAnchor && sPos === Position.Right;
  const x = mid?.x ?? sx;
  const y = !mid
    ? sy
    : straight
      ? Math.min(props.sourceY, props.targetY) - 52
      : mid.y;
  const danger = Boolean(data?.danger);
  // 悬停或拖拽中:加粗并高亮为交互色(拖拽时外部 style 已注入同色,此处兜底覆盖)
  const active = hover || Boolean(data?.dragging) || Boolean(dragAnchor);
  const style = active
    ? { ...(props.style ?? {}), stroke: "#4f46e5", strokeWidth: 3 }
    : props.style;
  const markerEnd =
    active && props.markerEnd && typeof props.markerEnd === "object"
      ? { ...props.markerEnd, color: "#4f46e5" }
      : props.markerEnd;
  return (
    <>
      {/* 隐形测量路径:仅用于采样曲线中点 */}
      <path ref={measureRef} d={path} fill="none" stroke="none" />
      <BaseEdge id={props.id} path={path} markerEnd={markerEnd} style={style} />
      {/* 宽透明命中区:悬停高亮;线上任意位置按下即开始拖拽换出发点 */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        style={{ cursor: "grab", pointerEvents: "all" }}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onPointerDown={() => data?.onDragStart?.((props.sourceHandleId as EdgePref | null) ?? "r")}
      />
      <EdgeLabelRenderer>
        {props.label && (
          <div
            className={`graph-edge-label${danger ? " danger" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          >
            {props.label as string}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

const edgeTypes = { guard: GuardEdge };

/** 层级色带四档色:浅绿 → 深绿 → 蔚蓝 → 深蓝,按 1-2-3-4-3-2-1 循环 */
const LAYER_BAND_COLORS = [
  "hsl(130 40% 88%)",
  "hsl(140 38% 76%)",
  "hsl(199 62% 82%)",
  "hsl(214 50% 70%)",
];
// 层号(0 起)→ 色档:0,1,2,3,2,1,0,1,2,3,2,1…
const layerBandColor = (layer: number) =>
  LAYER_BAND_COLORS[[0, 1, 2, 3, 2, 1][layer % 6] ?? 0];

/** 层级色带:按列从左到右着色,随视口平移缩放(取 store 的 transform 同步)。 */
function LayerBands({ layers }: { layers: number[] }) {
  const transform = useStore((s) => s.transform);
  const [tx, ty, zoom] = transform;
  return (
    <div className="graph-layerbands" aria-hidden>
      <div style={{ transform: `translate(${tx}px, ${ty}px) scale(${zoom})`, transformOrigin: "0 0" }}>
        {layers.map((l) => (
          <div
            key={l}
            className="graph-layerband"
            style={{
              left: l * LAYER_GAP - 35,
              top: -20000,
              width: LAYER_GAP,
              height: 40000,
              background: layerBandColor(l),
            }}
          />
        ))}
      </div>
    </div>
  );
}


// ---------- 页面 ----------

export default function ProjectGraphPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project } = useCreatorProject(id);
  const { data, isLoading, isError } = useCreatorProjectGraph(id);

  const [nodes, setNodes] = useState<Node[]>([]);
  /** 布局基准位置(最近一次自动布局/初始布局的结果):边的锚点方位依据它判定 */
  const [basePos, setBasePos] = useState<LayoutMap>({});
  const prefsRef = useRef<Record<string, EdgePref>>({});
  const [prefsVersion, bumpPrefs] = useReducer((n: number) => n + 1, 0);
  const setPrefs = useCallback(
    (next: Record<string, EdgePref>) => {
      prefsRef.current = next;
      if (id) savePrefs(prefKeyOf(id), next);
      bumpPrefs();
    },
    [id],
  );

  // 声明变量集用于守卫标红;project 未加载时传 null 表示「暂不检测」
  const declaredVars = useMemo(
    () => (project ? new Set(project.variables.map((v: VariableDecl) => v.key)) : null),
    [project],
  );

  const key = layoutKeyOf(id);
  const graph = data?.graph ?? null;

  // 首次进入(无本地布局缓存):拓扑深度排 x + 一次纵向分配。
  // x 恒由拓扑深度决定(缓存里的历史 x 一律纠回正确层位),缓存只认 y。
  useEffect(() => {
    if (!graph) return;
    prefsRef.current = loadPrefs(prefKeyOf(id));
    const saved = loadLayout(key);
    const { pos: computed } = assignY(graph, prefsRef.current);
    const pos = Object.fromEntries(
      Object.entries(computed).map(([nid, p]) => [nid, { x: p.x, y: saved[nid]?.y ?? p.y }]),
    );
    setBasePos(pos);
    setNodes(toFlowNodes(graph, data!.shots, null, pos));
  }, [graph, data, key, id]);

  /**
   * 边出发点拖拽:在连线任意位置按下即抓住左端,跟随鼠标在源卡「上-右-下」缘上
   * 滑动,松手按所在边提交偏好。右端不可拖。全程不动节点位置。
   * 按下瞬间锚点不动(anchor=null 沿用 handle 现位),防止点击时左端跳变。
   */
  const [edgeDrag, setEdgeDrag] = useState<{
    edgeId: string;
    sourceId: string;
    anchor: { x: number; y: number } | null;
    side: EdgePref;
  } | null>(null);

  const startEdgeDrag = useCallback((edgeId: string, sourceId: string, side: EdgePref) => {
    setEdgeDrag({ edgeId, sourceId, anchor: null, side });
  }, []);

  const edges = useMemo<Edge[]>(() => {
    if (!graph) return [];
    void prefsVersion; // 出发点偏好变化时重算
    return graph.edges.map((e, i) => {
      const used = new Set<string>();
      if (e.guard) collectVars(e.guard, used);
      const undeclared = declaredVars !== null && [...used].some((v) => !declaredVars.has(v));
      const label = edgeLabel(e);
      const py = basePos[e.from]?.y;
      const cy = basePos[e.to]?.y;
      const auto = py === undefined || cy === undefined ? "r" : cy < py ? "t" : cy > py ? "b" : "r";
      const sourceHandle = prefsRef.current[edgeKeyOf(e, i)] ?? auto;
      const id = edgeKeyOf(e, i);
      const dragging = edgeDrag?.edgeId === id;
      return {
        id,
        type: "guard",
        source: e.from,
        target: e.to,
        sourceHandle,
        targetHandle: "l",
        label,
        data: {
          danger: undeclared,
          dragging,
          dragAnchor:
            dragging && edgeDrag.anchor
              ? {
                  x: edgeDrag.anchor.x,
                  y: edgeDrag.anchor.y,
                  position:
                    edgeDrag.side === "t"
                      ? Position.Top
                      : edgeDrag.side === "b"
                        ? Position.Bottom
                        : Position.Right,
                }
              : undefined,
          onDragStart: (side: EdgePref) => startEdgeDrag(id, e.from, side),
        },
        style: dragging
          ? { stroke: "#4f46e5", strokeWidth: 3 }
          : undeclared
            ? { stroke: "#dc2626", strokeWidth: 2 }
            : { stroke: "#64748b", strokeWidth: 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: dragging ? "#4f46e5" : undeclared ? "#dc2626" : "#64748b",
        },
      };
    });
  }, [graph, declaredVars, basePos, prefsVersion, edgeDrag, startEdgeDrag]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setNodes((ns) => {
        // 横坐标锁死在拓扑层位上:拖动产生的水平位移一律丢弃,只放行纵向
        const xById = new Map(ns.map((n) => [n.id, n.position.x]));
        const fixed = changes.map((c) =>
          c.type === "position" && c.position
            ? { ...c, position: { ...c.position, x: xById.get(c.id) ?? c.position.x } }
            : c,
        );
        return applyNodeChanges(fixed, ns);
      });
    },
    [],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      const map = loadLayout(key);
      map[node.id] = node.position;
      saveLayout(key, map);
    },
    [key],
  );

  /** 自动布局:横坐标归位到拓扑层位(纠回历史乱坐标),纵向按规则重排。
   *  节点位置用 requestAnimationFrame 逐帧插值(450ms ease-in-out)——
   *  连线与 label 基于节点实时位置重算,全程跟随滑动,与手拖体验一致。 */
  const autoLayout = useCallback(() => {
    if (!graph) return;
    const { pos } = assignY(graph, prefsRef.current);
    setBasePos(pos); // 锚点方位先切到目标状态,连线随节点插值连续变形
    saveLayout(key, pos);
    const startMap = new Map(nodes.map((n) => [n.id, { ...n.position }]));
    const duration = 450;
    const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeInOut(t);
      setNodes((ns) =>
        ns.map((n) => {
          const from = startMap.get(n.id);
          const to = pos[n.id];
          if (!from || !to) return n;
          return { ...n, position: { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e } };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [graph, nodes, key]);

  // 拖拽中:锚点跟随鼠标在源卡「上-右-下」缘上的投影;松手按所在边提交偏好
  useEffect(() => {
    if (!edgeDrag) return;
    const onMove = (event: PointerEvent) => {
      const node = nodes.find((n) => n.id === edgeDrag.sourceId);
      if (!node) return;
      const rect = {
        x: node.position.x,
        y: node.position.y,
        w: node.measured?.width ?? 230,
        h: node.measured?.height ?? 80,
      };
      const canvas = screenToCanvas(event.clientX, event.clientY);
      const p = projectToEdge(rect, canvas);
      setEdgeDrag((d) => (d ? { ...d, anchor: { x: p.x, y: p.y }, side: p.side } : d));
    };
    const onUp = () => {
      // 纯点击(从未移动)不固化偏好,出发点保持原样
      if (edgeDrag.anchor) setPrefs({ ...prefsRef.current, [edgeDrag.edgeId]: edgeDrag.side });
      setEdgeDrag(null);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    };
  }, [edgeDrag, nodes, setPrefs]);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !data)
    return (
      <main className="admin-content">
        <p className="form-error">分支图加载失败,请返回列表重试</p>
      </main>
    );

  const layers = [
    ...new Set(nodes.map((n) => Math.round(n.position.x / LAYER_GAP))),
  ].sort((a, b) => a - b);

  return (
    <div className="graph-page">
      {data.graph ? (
        <div className="graph-canvas">
          <ReactFlowProvider>
            <LayerBands layers={layers} />
            <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            deleteKeyCode={null}
            minZoom={0.15}
            fitView
          >
            {/* 左上悬浮:返回作品详情 + 作品名(全屏画布的唯一导航) */}
            <Panel position="top-left">
              <div className="graph-float">
                <Link className="graph-back" href={`/create/projects/${id}`} aria-label="返回作品详情">
                  ←
                </Link>
                <span className="graph-title">{project?.title ?? "…"}</span>
              </div>
            </Panel>
            <Panel position="top-right">
              <button type="button" className="graph-autolayout" onClick={autoLayout}>
                自动布局
              </button>
            </Panel>
            <Panel position="bottom-center">
              <span className="graph-hint">在连线上按住拖动,调整边从分镜卡的上/下/右缘出发(自动记忆)。</span>
            </Panel>
            <Background gap={24} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
          </ReactFlowProvider>
        </div>
      ) : (
        <div className="graph-canvas">
          <Panel position="top-left">
            <div className="graph-float">
              <Link className="graph-back" href={`/create/projects/${id}`} aria-label="返回作品详情">
                ←
              </Link>
              <span className="graph-title">{project?.title ?? "…"}</span>
            </div>
          </Panel>
          <div className="graph-empty">
            <h3>还没有分支图</h3>
            <p className="hint">该作品尚未搭建剧情流;分镜编辑器上线后可在此创建与编排。</p>
          </div>
        </div>
      )}
    </div>
  );
}
