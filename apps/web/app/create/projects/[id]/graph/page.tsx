"use client";

/**
 * 分支图画布 · 页面编排。
 * 结构编辑(ADR-016):graph 为内存副本(增删节点/边、守卫、结局改名),手动「保存」
 * 整图快照 + baseVersion 乐观锁(409 提示刷新);「放弃」回滚到服务端版本。
 * 布局(节点坐标/边出发点偏好)是视图态:自动 debounce 落库,不进 DSL;
 * localStorage v4 缓存仅作首次迁移源。横坐标恒由拓扑深度决定(拖动只放行纵向)。
 */
import { useCreatorProject, useCreatorProjectGraph } from "@actiwave/api/react";
import { useTransitionRouter } from "next-view-transitions";
import { api } from "@actiwave/api/client";
import type { GraphHistoryItem, GraphLayout, ShotSummary } from "@actiwave/api";
import {
  ensureEdgeOrder,
  validateGraph,
  type Condition,
  type Graph,
  type GraphNode,
  type VariableDecl,
} from "@actiwave/dsl";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { CanvasStackNav } from "@/components/canvas-stack";
import { EditShotControls, EdgeEditPanel, EndingControls, HistoryControls, ShotControls } from "./edit-panels";
import { FitViewBridge, LayerBands, edgeTypes, nodeTypes } from "./flow-parts";
import {
  LAYER_GAP,
  assignY,
  collectVars,
  stableEdgeKeys,
  edgeLabel,
  genId,
  loadLocalLayout,
  loadLocalPrefs,
  nodeData,
  prefKeyOf,
  layoutKeyOf,
  projectToEdge,
  screenToCanvas,
  toFlowNodes,
  viewportCenter,
  type EdgePref,
  type LayoutMap,
} from "./layout-core";

export default function ProjectGraphPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project } = useCreatorProject(id);
  const { data, isLoading, isError } = useCreatorProjectGraph(id);

  // ---------- 状态 ----------
  const [graph, setGraph] = useState<Graph | null>(null); // 编辑副本(保存/放弃的锚是 data.graph)
  const [shots, setShots] = useState<ShotSummary[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  /** 布局基准位置(最近一次自动布局/初始布局的结果):边的锚点方位依据它判定 */
  const [basePos, setBasePos] = useState<LayoutMap>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 右侧滑入面板(右键菜单/双击卡片/右键连线打开) */
  const [sidePanel, setSidePanel] = useState<
    "shot" | "ending" | "edit-shot" | "edit-ending" | "history" | "edge" | null
  >(null);
  const [editEdge, setEditEdge] = useState<string | null>(null); // 编辑中的边 key
  const [editShot, setEditShot] = useState<string | null>(null); // 编辑中的分镜 slug
  const [editingShot, setEditingShot] = useState(false);
  const [editEndingNode, setEditEndingNode] = useState<string | null>(null); // 编辑中的结局节点 id
  /** 历史版本(打开面板时拉取;恢复走乐观锁) */
  const [history, setHistory] = useState<GraphHistoryItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [creatingShot, setCreatingShot] = useState(false);

  const prefsRef = useRef<Record<string, EdgePref>>({});
  /** 最近一次保存(或首次加载)的 graph——「放弃」的回滚锚点 */
  const lastSavedRef = useRef<Graph | null>(null);
  const [prefsVersion, bumpPrefs] = useReducer((n: number) => n + 1, 0);
  const versionRef = useRef(0); // 乐观锁版本(保存响应刷新)
  const graphRef = useRef<Graph | null>(null);
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  // 声明变量集用于守卫标红/编辑;project 未加载时传 null 表示「暂不检测」
  const declaredVars = useMemo(
    () => (project ? new Set(project.variables.map((v: VariableDecl) => v.key)) : null),
    [project],
  );
  const variables = useMemo<VariableDecl[]>(() => project?.variables ?? [], [project]);

  /** shots 镜像:同一事件流内"创建分镜→立即加节点"要读到最新表(不等重渲染) */
  const shotsRef = useRef<ShotSummary[]>([]);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);

  // ---------- 布局自动保存(debounce;视图态后写赢,静默失败) ----------
  /** 布局未保存标记(节点坐标/边出发点偏好;与结构 dirty 分开指示,保存按钮统一提交) */
  const [layoutDirty, setLayoutDirty] = useState(false);
  /** fitView 动作(经 FitViewBridge 从 store 递出;自动布局完成后整图入屏) */
  const fitViewRef = useRef<((opts?: { padding?: number; duration?: number }) => void) | null>(null);

  const collectLayout = useCallback(
    (): GraphLayout => ({
      nodes: Object.fromEntries(
        nodesRef.current.map((n) => [n.id, { x: n.position.x, y: n.position.y }]),
      ),
      edgePrefs: prefsRef.current,
    }),
    [],
  );

  const setPrefs = useCallback((next: Record<string, EdgePref>) => {
    prefsRef.current = next;
    bumpPrefs();
    setLayoutDirty(true); // 出发点偏好属布局(视图态),随「保存」统一提交
  }, []);

  /** ending 节点的 inline 改名回调(节点 data 注入) */
  const renameEnding = useCallback((nodeId: string, label: string) => {
    setGraph((g) =>
      g
        ? {
            ...g,
            nodes: g.nodes.map((n) => (n.id === nodeId && n.kind === "ending" ? { ...n, label } : n)),
          }
        : g,
    );
    setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, label } } : n)));
    setDirty(true);
  }, []);

  const openEditShot = useCallback((shotId: string) => {
    setEditShot(shotId);
    setSidePanel("edit-shot");
  }, []);

  /** 双击分镜卡 → 下钻分镜画布(画布栈第三层,ADR-017)。
   *  未保存的结构/布局先拦住(路由切换会卸载本画布,编辑会丢)。
   *  转场方向:新画布自卡片位置扩散,当前画布收进它自己的悬浮球(剧)。 */
  const vtRouter = useTransitionRouter();
  const openShotCanvas = useCallback(
    (shotId: string, rect: DOMRect) => {
      if (dirty || layoutDirty) {
        setSaveError("有未保存的修改,请先「保存」或「放弃」再进入分镜画布");
        return;
      }
      const root = document.documentElement;
      root.style.setProperty("--vt-x", `${rect.left + rect.width / 2}px`);
      root.style.setProperty("--vt-y", `${rect.top + rect.height / 2}px`);
      const activeBall = document.querySelector(".canvas-ball.active");
      if (activeBall) {
        const r = activeBall.getBoundingClientRect();
        root.style.setProperty("--vt-cx", `${r.left + r.width / 2}px`);
        root.style.setProperty("--vt-cy", `${r.top + r.height / 2}px`);
      }
      vtRouter.push(`/create/projects/${id}/graph/shot/${shotId}`);
    },
    [dirty, layoutDirty, id, vtRouter],
  );

  const openEditEnding = useCallback((nodeId: string) => {
    setEditEndingNode(nodeId);
    setSidePanel("edit-ending");
  }, []);

  /** 节点交互回调注入:shot 双击下钻分镜画布;ending 双击/shot 右键 → 编辑面板 */
  const nodeExtras = useCallback(
    (g: Graph): Record<string, Record<string, unknown>> => {
      const map: Record<string, Record<string, unknown>> = {};
      for (const n of g.nodes) {
        if (n.kind === "ending") map[n.id] = { onEdit: () => openEditEnding(n.id) };
        if (n.kind === "shot")
          map[n.id] = {
            onOpen: (rect: DOMRect) => openShotCanvas(n.shot, rect),
          };
      }
      return map;
    },
    [openEditEnding, openShotCanvas],
  );

  // ---------- 初始加载:graph 副本 + 布局合成(服务端 > localStorage 迁移 > 拓扑计算) ----------
  // 只在首次拿到数据时初始化编辑状态——画布是编辑器,后台重取不得静默覆盖
  // 未保存的编辑;要看最新服务器数据就刷新页面或点「放弃」。
  const initializedRef = useRef(false);
  const localLayoutKey = layoutKeyOf(id);
  useEffect(() => {
    if (!data || initializedRef.current) return;
    initializedRef.current = true;
    versionRef.current = data.version;
    const serverPrefs = data.layout?.edgePrefs;
    const serverNodes = data.layout?.nodes;
    prefsRef.current =
      serverPrefs && Object.keys(serverPrefs).length > 0
        ? serverPrefs
        : loadLocalPrefs(prefKeyOf(id));
    bumpPrefs();
    if (data.graph) {
      const localLayout = loadLocalLayout(localLayoutKey);
      const { pos: computed } = assignY(data.graph, prefsRef.current);
      const pos = Object.fromEntries(
        Object.entries(computed).map(([nid, p]) => [
          nid,
          { x: p.x, y: serverNodes?.[nid]?.y ?? localLayout[nid]?.y ?? p.y },
        ]),
      );
      setBasePos(pos);
      setGraph(structuredClone(data.graph));
      setNodes(toFlowNodes(data.graph, data.shots, pos, nodeExtras(data.graph)));
      // 服务端无布局而本地缓存有 → 静默迁移上传(一次性,不置 layoutDirty)
      if (
        (!serverNodes || Object.keys(serverNodes).length === 0) &&
        Object.keys(localLayout).length > 0
      ) {
        api.creatorSaveProjectLayout(id, { nodes: pos, edgePrefs: prefsRef.current }).catch(
          () => undefined,
        );
      }
      lastSavedRef.current = structuredClone(data.graph);
    } else {
      setGraph(null);
      setNodes([]);
      lastSavedRef.current = null;
    }
    setShots(data.shots);
    setDirty(false);
    setSaveError(null);
    setEditEdge(null);
    setSidePanel(null);
  }, [data, id, localLayoutKey, nodeExtras]);

  // ---------- 边出发点拖拽(按住连线抓左端;纯点击 → 打开边编辑面板) ----------
  const [edgeDrag, setEdgeDrag] = useState<{
    edgeId: string;
    sourceId: string;
    anchor: { x: number; y: number } | null; // null = 按下后尚未移动:锚点沿用现位,防点击跳变
    side: EdgePref;
  } | null>(null);

  const startEdgeDrag = useCallback((edgeId: string, sourceId: string, side: EdgePref) => {
    setEdgeDrag({ edgeId, sourceId, anchor: null, side });
  }, []);

  /** 悬停中的边 id(GuardEdge 上报;高亮样式统一在 edges 层注入,P-25) */
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);

  /** 稳定边 key(与数组序无关,ensureEdgeOrder 重排不漂移) */
  const edgeKeys = useMemo(() => (graph ? stableEdgeKeys(graph.edges) : []), [graph]);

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
      const sourceHandle = prefsRef.current[edgeKeys[i]!] ?? auto;
      const key = edgeKeys[i]!;
      const dragging = edgeDrag?.edgeId === key;
      const highlight = dragging || hoveredEdge === key || editEdge === key;
      return {
        id: key,
        type: "guard",
        source: e.from,
        target: e.to,
        sourceHandle,
        targetHandle: "l",
        label,
        data: {
          danger: undeclared,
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
          onDragStart: (side: EdgePref) => startEdgeDrag(key, e.from, side),
          onHover: (h: boolean) => setHoveredEdge(h ? key : null),
        },
        style: highlight
          ? { stroke: "#4f46e5", strokeWidth: 3 }
          : undeclared
            ? { stroke: "#dc2626", strokeWidth: 2 }
            : { stroke: "#64748b", strokeWidth: 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: highlight ? "#4f46e5" : undeclared ? "#dc2626" : "#64748b",
        },
      };
    });
  }, [graph, edgeKeys, declaredVars, basePos, prefsVersion, edgeDrag, hoveredEdge, editEdge, startEdgeDrag]);

  // 拖拽中:锚点跟随鼠标在源卡「上-右-下」缘上的投影;松手按所在边提交偏好,纯点击开编辑面板
  useEffect(() => {
    if (!edgeDrag) return;
    const onMove = (event: PointerEvent) => {
      const node = nodesRef.current.find((n) => n.id === edgeDrag.sourceId);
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
      if (edgeDrag.anchor) {
        setPrefs({ ...prefsRef.current, [edgeDrag.edgeId]: edgeDrag.side });
      } else {
        // 未移动 = 点击:右侧滑出「编辑连线」面板
        setEditEdge(edgeDrag.edgeId);
        setSidePanel("edge");
      }
      setEdgeDrag(null);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    };
  }, [edgeDrag, setPrefs]);

  // ---------- 节点位置:横坐标锁死拓扑层位,纵向自由 ----------
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => {
      const xById = new Map(ns.map((n) => [n.id, n.position.x]));
      const fixed = changes.map((c) =>
        c.type === "position" && c.position
          ? { ...c, position: { ...c.position, x: xById.get(c.id) ?? c.position.x } }
          : c,
      );
      return applyNodeChanges(fixed, ns);
    });
  }, []);

  const onNodeDragStop = useCallback(() => {
    setLayoutDirty(true);
  }, []);

  /** 自动布局:横坐标归位到拓扑层位(纠回历史乱坐标),纵向按规则重排。
   *  节点位置用 requestAnimationFrame 逐帧插值(450ms ease-in-out)——
   *  连线与 label 基于节点实时位置重算,全程跟随滑动,与手拖体验一致。 */
  const autoLayout = useCallback(() => {
    const g = graphRef.current;
    if (!g) return;
    const { pos } = assignY(g, prefsRef.current);
    setBasePos(pos); // 锚点方位先切到目标状态,连线随节点插值连续变形
    const startMap = new Map(nodesRef.current.map((n) => [n.id, { ...n.position }]));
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
      else {
        setLayoutDirty(true);
        // 节点滑动结束后整图入屏(视口带动画,与节点动画衔接)
        fitViewRef.current?.({ padding: 0.15, duration: 320 });
      }
    };
    requestAnimationFrame(step);
  }, []);

  // ---------- 结构编辑原语 ----------

  /** 连线:从源卡锚点拖到目标卡(去重/禁自环;新边经 ensureEdgeOrder 归位) */
  const onConnect = useCallback((conn: Connection) => {
    const { source, target } = conn;
    if (!source || !target || source === target) return;
    const g = graphRef.current;
    if (!g) return;
    if (g.edges.some((e) => e.from === source && e.to === target)) return;
    setGraph({ ...g, edges: ensureEdgeOrder([...g.edges, { from: source, to: target }]) });
    setDirty(true);
  }, []);

  /** 删节点(级联删其边;start 的 deletable=false 不会进来) */
  const onNodesDelete = useCallback((deleted: Node[]) => {
    const ids = new Set(deleted.map((n) => n.id));
    setGraph((g) =>
      g
        ? {
            ...g,
            nodes: g.nodes.filter((n) => !ids.has(n.id)),
            edges: g.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)),
          }
        : g,
    );
    setDirty(true);
  }, []);

  /** 删边(Delete 键经 RF 触发;面板删除走 deleteEdgeKeys) */
  const onEdgesDelete = useCallback((deleted: Edge[]) => {
    const keys = new Set(deleted.map((e) => e.id));
    setGraph((g) => {
      if (!g) return g;
      const ks = stableEdgeKeys(g.edges);
      return { ...g, edges: g.edges.filter((e, i) => !keys.has(ks[i]!)) };
    });
    setDirty(true);
  }, []);

  const deleteEdgeKeys = useCallback((keys: Set<string>) => {
    setGraph((g) => {
      if (!g) return g;
      const ks = stableEdgeKeys(g.edges);
      return { ...g, edges: g.edges.filter((e, i) => !keys.has(ks[i]!)) };
    });
    setDirty(true);
  }, []);

  /** 边编辑(label/guard 即时写回;guard 变化经 ensureEdgeOrder 保持兜底边殿后) */
  const patchEdge = useCallback(
    (key: string, patch: { label?: string; guard?: Condition }) => {
      setGraph((g) => {
        if (!g) return g;
        const ks = stableEdgeKeys(g.edges);
        const edges = g.edges.map((e, i) => (ks[i] === key ? { ...e, ...patch } : e));
        return { ...g, edges: ensureEdgeOrder(edges) };
      });
      setDirty(true);
    },
    [],
  );

  /** 新节点落点:右键菜单打开位置优先,兜底视口中心(对齐层格,纵向错开防叠卡) */
  const dropAtRef = useRef<{ x: number; y: number } | null>(null);
  const takeDropPos = useCallback(() => {
    const at = dropAtRef.current ?? viewportCenter();
    dropAtRef.current = null;
    return { x: Math.round(at.x / LAYER_GAP) * LAYER_GAP, y: at.y + (Math.random() * 120 - 60) };
  }, []);

  const addToGraph = useCallback(
    (node: GraphNode, pos: { x: number; y: number }) => {
      setGraph((g) => (g ? { ...g, nodes: [...g.nodes, node] } : { nodes: [node], edges: [] }));
      const intentOf = new Map(shotsRef.current.map((s) => [s.id, s]));
      setNodes((ns) => [
        ...ns,
        {
          id: node.id,
          type: node.kind,
          position: pos,
          deletable: node.kind !== "start",
          data: nodeData(
            node,
            intentOf,
            node.kind === "ending"
              ? { onEdit: () => openEditEnding(node.id) }
              : node.kind === "shot"
                ? { onOpen: (rect: DOMRect) => openShotCanvas(node.shot, rect) }
                : {},
          ),
        },
      ]);
      setDirty(true);
    },
    [renameEnding, openShotCanvas],
  );

  const pickShot = useCallback(
    (s: ShotSummary) => {
      addToGraph({ id: genId("n"), kind: "shot", shot: s.id }, takeDropPos());
    },
    [addToGraph, takeDropPos],
  );

  const createShot = useCallback(
    async (title: string, intent: string) => {
      setCreatingShot(true);
      try {
        const s = await api.creatorCreateShot(id, { title, intent: intent || undefined });
        shotsRef.current = [...shotsRef.current, s]; // 同步镜像:addToGraph 立即可读
        setShots(shotsRef.current);
        addToGraph({ id: genId("n"), kind: "shot", shot: s.id }, takeDropPos());
      } catch (err) {
        setSaveError(`分镜创建失败:${(err as Error).message}`);
      } finally {
        setCreatingShot(false);
      }
    },
    [id, addToGraph, takeDropPos],
  );

  const createEnding = useCallback(
    (label: string) => {
      addToGraph({ id: genId("n"), kind: "ending", label }, takeDropPos());
    },
    [addToGraph, takeDropPos],
  );

  /** 空态起步:从唯一 start 节点开始搭建 */
  const startGraph = useCallback(() => {
    const startNode: GraphNode = { id: genId("n_start"), kind: "start" };
    setGraph({ nodes: [startNode], edges: [] });
    setNodes([{ id: startNode.id, type: "start", position: { x: 0, y: 0 }, deletable: false, data: {} }]);
    setBasePos({ [startNode.id]: { x: 0, y: 0 } });
    setDirty(true);
  }, []);

  /** 编辑分镜(双击卡):标题/意图即时落库(独立资源,不进结构 dirty),卡片同步刷新 */
  const saveShotEdit = useCallback(
    async (title: string, intent: string) => {
      if (!editShot || editingShot) return;
      setEditingShot(true);
      try {
        const s = await api.creatorUpdateShot(id, editShot, { title, intent });
        shotsRef.current = shotsRef.current.map((x) => (x.id === s.id ? s : x));
        setShots(shotsRef.current);
        setNodes((ns) =>
          ns.map((n) =>
            (n.data as { shotId?: string } | undefined)?.shotId === s.id
              ? { ...n, data: { ...n.data, title: s.title, intent: s.intent } }
              : n,
          ),
        );
        setSidePanel(null);
        setEditShot(null);
      } catch (err) {
        setSaveError((err as Error).message || "分镜保存失败");
      } finally {
        setEditingShot(false);
      }
    },
    [id, editShot, editingShot],
  );

  /** 打开历史面板:拉取版本列表 */
  const openHistory = useCallback(async () => {
    setSidePanel("history");
    setHistoryLoading(true);
    try {
      const res = await api.creatorGraphHistory(id);
      setHistory(res.items);
    } catch (err) {
      setSaveError((err as Error).message || "历史加载失败");
      setSidePanel(null);
    } finally {
      setHistoryLoading(false);
    }
  }, [id]);

  /** 恢复历史版本:服务端拷贝快照为当前态;页面状态整体切到恢复结果 */
  const restoreHistory = useCallback(
    async (item: GraphHistoryItem) => {
      if (restoring) return;
      setRestoring(true);
      try {
        const res = await api.creatorRestoreGraph(id, item.id, versionRef.current);
        versionRef.current = res.version;
        const { pos } = assignY(res.graph!, prefsRef.current);
        setBasePos(pos);
        setGraph(structuredClone(res.graph));
        lastSavedRef.current = structuredClone(res.graph);
        setNodes(toFlowNodes(res.graph!, res.shots, pos, nodeExtras(res.graph!)));
        setShots(res.shots);
        setDirty(false);
        setLayoutDirty(false);
        setHistory(null);
        setSidePanel(null);
      } catch (err) {
        setSaveError((err as Error).message || "恢复失败");
      } finally {
        setRestoring(false);
      }
    },
    [id, restoring, nodeExtras],
  );

  // ---------- 保存 / 放弃 ----------

  /** 保存 = 结构 + 布局一并提交(各有未保存标记,失败互不影响、各自报错) */
  const save = useCallback(async () => {
    const g = graphRef.current;
    if (saving || (!dirty && !layoutDirty)) return;
    setSaving(true);
    setSaveError(null);
    if (dirty && g) {
      const ordered: Graph = { ...g, edges: ensureEdgeOrder(g.edges) };
      const issues = validateGraph(ordered, {
        variables,
        shotIds: new Set(shots.map((s) => s.id)),
      });
      if (issues.length > 0) {
        setSaveError(`无法保存:${issues.slice(0, 3).map((i) => `${i.at}: ${i.message}`).join("; ")}`);
        setSaving(false);
        return;
      }
      try {
        const res = await api.creatorSaveProjectGraph(id, { graph: ordered, baseVersion: versionRef.current });
        versionRef.current = res.version;
        setGraph(structuredClone(res.graph));
        lastSavedRef.current = structuredClone(res.graph);
        setShots(res.shots);
        setDirty(false);
        setEditEdge(null);
      } catch (err) {
        setSaveError((err as Error).message || "保存失败");
      }
    }
    if (layoutDirty && graphRef.current) {
      try {
        await api.creatorSaveProjectLayout(id, collectLayout());
        setLayoutDirty(false);
      } catch (err) {
        setSaveError((err as Error).message || "布局保存失败");
      }
    }
    setSaving(false);
  }, [id, saving, dirty, layoutDirty, variables, shots, collectLayout]);

  const discard = useCallback(() => {
    const origin = lastSavedRef.current;
    const keepPos = Object.fromEntries(nodesRef.current.map((n) => [n.id, { ...n.position }]));
    setGraph(origin ? structuredClone(origin) : null);
    setNodes(origin ? toFlowNodes(origin, shotsRef.current, keepPos, nodeExtras(origin)) : []);
    setDirty(false);
    setSaveError(null);
    setEditEdge(null);
  }, [nodeExtras]);

  // 未保存离开提醒(结构或布局任一未保存)
  useEffect(() => {
    if (!dirty && !layoutDirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, layoutDirty]);

  // ---------- 右键空白处:上下文菜单(功能入口;点选后右侧滑出对应面板) ----------
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; pos: { x: number; y: number } } | null>(null);
  useEffect(() => {
    if (!ctxMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".graph-contextmenu")) setCtxMenu(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [ctxMenu]);

  const openPaneMenu = useCallback(
    (event: React.MouseEvent | MouseEvent, position?: { x: number; y: number }) => {
      event.preventDefault();
      setCtxMenu({
        x: Math.min(event.clientX, window.innerWidth - 190),
        y: Math.min(event.clientY, window.innerHeight - 130),
        pos: position ?? viewportCenter(),
      });
    },
    [],
  );

  // ---------- 边编辑面板数据 ----------
  const panelEdge = useMemo(() => {
    if (!editEdge || !graph) return null;
    const index = graph.edges.findIndex((e, i) => edgeKeys[i] === editEdge);
    return index >= 0 ? { edge: graph.edges[index]!, index } : null;
  }, [editEdge, graph, edgeKeys]);

  const nodeTitle = useCallback(
    (nid: string): string => {
      const n = graph?.nodes.find((x) => x.id === nid);
      if (!n) return nid;
      if (n.kind === "start") return "开始";
      if (n.kind === "ending") return `结局「${n.label}」`;
      return shots.find((s) => s.id === n.shot)?.title ?? n.shot;
    },
    [graph, shots],
  );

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

  const usedShotIds = new Set(
    graph?.nodes.filter((n) => n.kind === "shot").map((n) => (n as { shot: string }).shot) ?? [],
  );

  return (
    <div className="graph-page">
      {graph ? (
        <div className="graph-canvas">
          <ReactFlowProvider>
            <LayerBands layers={layers} layerGap={LAYER_GAP} />
            <FitViewBridge fitViewRef={fitViewRef} />
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onNodeDragStop={onNodeDragStop}
              onConnect={onConnect}
              onPaneContextMenu={openPaneMenu}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                if (node.type === "shot") {
                  const shotId = (node.data as { shotId?: string }).shotId;
                  if (shotId) openEditShot(shotId);
                }
              }}
              onEdgeContextMenu={(event, edge) => {
                event.preventDefault();
                setEditEdge(edge ? edge.id : null);
                setSidePanel("edge");
              }}
              onNodesDelete={onNodesDelete}
              onEdgesDelete={onEdgesDelete}
              nodesConnectable
              deleteKeyCode={["Backspace", "Delete"]}
              minZoom={0.15}
              fitView
            >
              {/* 左上角:画布栈悬浮球(后退 + 各层画布;ADR-017) */}
              <Panel position="top-left">
                <CanvasStackNav titles={{ project: project?.title ?? "作品" }} />
              </Panel>
              <Panel position="top-right">
                <div className="graph-toolbar">
                  <button type="button" className="graph-btn" onClick={autoLayout}>
                    自动布局
                  </button>
                  <button
                    type="button"
                    className={`graph-btn primary save${dirty || layoutDirty ? " attention" : ""}`}
                    disabled={(!dirty && !layoutDirty) || saving}
                    onClick={save}
                  >
                    <span className="save-main">{saving ? "保存中…" : "保存"}</span>
                    <span className="save-sub">{saving ? "…" : dirty ? "❌ 结构" : "✅ 结构"}</span>
                    <span className="save-sub">{saving ? "…" : layoutDirty ? "❌ 布局" : "✅ 布局"}</span>
                  </button>
                </div>
              </Panel>
              <Panel position="bottom-center">
                <span className="graph-hint">
                  右键画布:添加/放弃 · 双击分镜卡进分镜画布 · 右键分镜卡编辑 · 右键连线编辑守卫 · 按住连线拖动换出发点 · 从圆点拉出新连线 · Delete 删除 · 双击结局卡改名
                </span>
              </Panel>
              <Background gap={24} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable />
            </ReactFlow>
            {ctxMenu && (
              <div className="graph-contextmenu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
                <button
                  type="button"
                  onClick={() => {
                    dropAtRef.current = ctxMenu.pos;
                    setSidePanel("shot");
                    setCtxMenu(null);
                  }}
                >
                  ➕ 添加分镜
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dropAtRef.current = ctxMenu.pos;
                    setSidePanel("ending");
                    setCtxMenu(null);
                  }}
                >
                  ➕ 添加结局
                </button>
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => {
                    discard();
                    setCtxMenu(null);
                  }}
                >
                  ↩ 放弃未保存的编辑
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null);
                    void openHistory();
                  }}
                >
                  🕘 历史版本
                </button>
              </div>
            )}
            <SideSheet
              open={sidePanel !== null}
              title={sidePanel === "edge" ? "编辑连线" : sidePanel === "history" ? "历史版本" : sidePanel === "edit-shot" ? "编辑分镜" : sidePanel === "edit-ending" ? "编辑结局" : sidePanel === "shot" ? "添加分镜" : "添加结局"}
              onClose={() => setSidePanel(null)}
            >
              {sidePanel === "shot" && (
                <ShotControls
                  shots={shots}
                  usedShotIds={usedShotIds}
                  busy={creatingShot}
                  onPickShot={pickShot}
                  onCreateShot={createShot}
                />
              )}
              {sidePanel === "ending" && <EndingControls onSubmit={createEnding} />}
              {sidePanel === "history" && (
                <HistoryControls loading={historyLoading} items={history ?? []} onRestore={restoreHistory} />
              )}
              {sidePanel === "edge" && panelEdge && (
                <EdgeEditPanel
                  fromTitle={nodeTitle(panelEdge.edge.from)}
                  toTitle={nodeTitle(panelEdge.edge.to)}
                  label={panelEdge.edge.label ?? ""}
                  guard={panelEdge.edge.guard}
                  variables={variables}
                  onPatch={(patch) => patchEdge(editEdge!, patch)}
                  onDelete={() => {
                    deleteEdgeKeys(new Set([editEdge!]));
                    setSidePanel(null);
                    setEditEdge(null);
                  }}
                  onClose={() => setSidePanel(null)}
                />
              )}
              {sidePanel === "edit-ending" &&
                editEndingNode &&
                (() => {
                  const node = graph?.nodes.find((n) => n.id === editEndingNode);
                  const label = node?.kind === "ending" ? node.label : "";
                  return (
                    <EndingControls
                      nodeId={editEndingNode}
                      initialLabel={label}
                      onSubmit={(next) => {
                        renameEnding(editEndingNode, next);
                        setSidePanel(null);
                        setEditEndingNode(null);
                      }}
                    />
                  );
                })()}
              {sidePanel === "edit-shot" &&
                editShot &&
                (() => {
                  const shot = shots.find((x) => x.id === editShot);
                  return shot ? (
                    <EditShotControls shot={shot} busy={editingShot} onSave={saveShotEdit} />
                  ) : null;
                })()}
            </SideSheet>
            {ctxMenu && (
              <div className="graph-contextmenu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
                <button
                  type="button"
                  onClick={() => {
                    dropAtRef.current = ctxMenu.pos;
                    setSidePanel("shot");
                    setCtxMenu(null);
                  }}
                >
                  ➕ 添加分镜
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dropAtRef.current = ctxMenu.pos;
                    setSidePanel("ending");
                    setCtxMenu(null);
                  }}
                >
                  ➕ 添加结局
                </button>
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => {
                    discard();
                    setCtxMenu(null);
                  }}
                >
                  ↩ 放弃未保存的编辑
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null);
                    void openHistory();
                  }}
                >
                  🕘 历史版本
                </button>
              </div>
            )}
            <SideSheet
              open={sidePanel !== null}
              title={sidePanel === "edge" ? "编辑连线" : sidePanel === "history" ? "历史版本" : sidePanel === "edit-shot" ? "编辑分镜" : sidePanel === "edit-ending" ? "编辑结局" : sidePanel === "shot" ? "添加分镜" : "添加结局"}
              onClose={() => setSidePanel(null)}
            >
              {sidePanel === "shot" && (
                <ShotControls
                  shots={shots}
                  usedShotIds={usedShotIds}
                  busy={creatingShot}
                  onPickShot={pickShot}
                  onCreateShot={createShot}
                />
              )}
              {sidePanel === "ending" && <EndingControls onSubmit={createEnding} />}
              {sidePanel === "history" && (
                <HistoryControls loading={historyLoading} items={history ?? []} onRestore={restoreHistory} />
              )}
              {sidePanel === "edge" && panelEdge && (
                <EdgeEditPanel
                  fromTitle={nodeTitle(panelEdge.edge.from)}
                  toTitle={nodeTitle(panelEdge.edge.to)}
                  label={panelEdge.edge.label ?? ""}
                  guard={panelEdge.edge.guard}
                  variables={variables}
                  onPatch={(patch) => patchEdge(editEdge!, patch)}
                  onDelete={() => {
                    deleteEdgeKeys(new Set([editEdge!]));
                    setSidePanel(null);
                    setEditEdge(null);
                  }}
                  onClose={() => setSidePanel(null)}
                />
              )}
              {sidePanel === "edit-ending" &&
                editEndingNode &&
                (() => {
                  const node = graph?.nodes.find((n) => n.id === editEndingNode);
                  const label = node?.kind === "ending" ? node.label : "";
                  return (
                    <EndingControls
                      nodeId={editEndingNode}
                      initialLabel={label}
                      onSubmit={(next) => {
                        renameEnding(editEndingNode, next);
                        setSidePanel(null);
                        setEditEndingNode(null);
                      }}
                    />
                  );
                })()}
              {sidePanel === "edit-shot" &&
                editShot &&
                (() => {
                  const shot = shots.find((x) => x.id === editShot);
                  return shot ? (
                    <EditShotControls shot={shot} busy={editingShot} onSave={saveShotEdit} />
                  ) : null;
                })()}
            </SideSheet>
            {saveError && (
              <div className="graph-error" role="alert">
                {saveError}
                <button type="button" onClick={() => setSaveError(null)}>
                  ✕
                </button>
              </div>
            )}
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
            <p className="hint">从 start 节点开始,用「+ 分镜 / + 结局」搭建剧情流。</p>
            <button type="button" className="graph-btn primary" onClick={startGraph}>
              开始搭建分支图
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
