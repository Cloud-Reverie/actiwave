"use client";

import { useCreatorProject, useCreatorProjectGraph } from "@actiwave/api/react";
import type { ShotSummary } from "@actiwave/api";
import type { Condition, Graph, GraphNode, VariableDecl } from "@actiwave/dsl";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  applyNodeChanges,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loading } from "@/components/loading";

/**
 * 分支图画布:DSL Graph → React Flow 只读可视化,沉浸式全屏
 * (壳由 isImmersivePath 退掉;左上悬浮控件返回作品详情)。
 * 拖动位置存 localStorage(不污染 DSL);「自动布局」按最长路径分层重排(自左向右)。
 * 编辑(增删节点/边)与保存待编辑器正式立项接入。
 */

type LayoutMap = Record<string, { x: number; y: number }>;

// v2:自动布局改为自左向右,旧纵向坐标缓存作废
const layoutKeyOf = (projectId: string) => `actiwave.graph-layout:v2:${projectId}`;

function loadLayout(key: string): LayoutMap {
  if (typeof window === "undefined") return {};
  const raw = window.localStorage.getItem(key);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as LayoutMap;
  } catch {
    return {};
  }
}

function saveLayout(key: string, map: LayoutMap) {
  window.localStorage.setItem(key, JSON.stringify(map));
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

// ---------- 自动布局:最长路径分层,自左向右(阅读向),层内按 DSL 声明序纵排 ----------

function autoPosition(graph: Graph): LayoutMap {
  const depth = new Map<string, number>();
  for (let i = 0; i < graph.nodes.length; i++) {
    for (const e of graph.edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0)) depth.set(e.to, d);
    }
  }
  const slot = new Map<string, number>();
  const perLayer = new Map<number, number>();
  for (const n of graph.nodes) {
    const layer = depth.get(n.id) ?? 0;
    slot.set(n.id, perLayer.get(layer) ?? 0);
    perLayer.set(layer, (perLayer.get(layer) ?? 0) + 1);
  }
  const pos: LayoutMap = {};
  for (const n of graph.nodes) {
    pos[n.id] = { x: (depth.get(n.id) ?? 0) * 300, y: (slot.get(n.id) ?? 0) * 170 };
  }
  return pos;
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

function StartNode({ data }: NodeProps) {
  return (
    <div className="graph-node-start">
      ▶ 开始
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function ShotNode({ data }: NodeProps) {
  const d = data as { title: string; intent: string | null; missing?: boolean };
  return (
    <div className={`graph-node-shot${d.missing ? " missing" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <h4>{d.title}</h4>
      {d.intent && <p>{d.intent}</p>}
      {d.missing && <p className="graph-node-warn">分镜不存在</p>}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function EndingNode({ data }: NodeProps) {
  return (
    <div className="graph-node-ending">
      <Handle type="target" position={Position.Left} />
      ◆ {String((data as { label?: string }).label ?? "")}
    </div>
  );
}

const nodeTypes = { start: StartNode, shot: ShotNode, ending: EndingNode };

// ---------- 页面 ----------

export default function ProjectGraphPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project } = useCreatorProject(id);
  const { data, isLoading, isError } = useCreatorProjectGraph(id);

  const [nodes, setNodes] = useState<Node[]>([]);

  // 声明变量集用于守卫标红;project 未加载时传 null 表示「暂不检测」
  const declaredVars = useMemo(
    () => (project ? new Set(project.variables.map((v: VariableDecl) => v.key)) : null),
    [project],
  );

  const key = layoutKeyOf(id);

  useEffect(() => {
    if (!data?.graph) return;
    const saved = loadLayout(key);
    setNodes(toFlowNodes(data.graph, data.shots, null, Object.keys(saved).length > 0 ? saved : autoPosition(data.graph)));
    // graph/shots/布局键 变化时重建;declaredVars 只影响边,不重建节点
  }, [data, key]);

  const edges = useMemo<Edge[]>(() => {
    const graph = data?.graph;
    if (!graph) return [];
    return graph.edges.map((e, i) => {
      const used = new Set<string>();
      if (e.guard) collectVars(e.guard, used);
      const undeclared = declaredVars !== null && [...used].some((v) => !declaredVars.has(v));
      const label = edgeLabel(e);
      return {
        id: `${e.from}->${e.to}#${i}`,
        source: e.from,
        target: e.to,
        label,
        style: undeclared ? { stroke: "#dc2626" } : { stroke: "#94a3b8" },
        labelStyle: { fontSize: 12, fill: undeclared ? "#dc2626" : "#4b5563" },
        labelBgStyle: { fill: "#ffffff" },
        labelBgPadding: [6, 2] as [number, number],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color: undeclared ? "#dc2626" : "#94a3b8" },
      };
    });
  }, [data, declaredVars]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setNodes((ns) => applyNodeChanges(changes, ns)),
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

  const autoLayout = useCallback(() => {
    if (!data?.graph) return;
    const pos = autoPosition(data.graph);
    setNodes(toFlowNodes(data.graph, data.shots, null, pos));
    saveLayout(key, pos);
  }, [data, key]);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !data)
    return (
      <main className="admin-content">
        <p className="form-error">分支图加载失败,请返回列表重试</p>
      </main>
    );

  return (
    <div className="graph-page">
      {data.graph ? (
        <div className="graph-canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            nodesConnectable={false}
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
            <Background gap={24} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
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
