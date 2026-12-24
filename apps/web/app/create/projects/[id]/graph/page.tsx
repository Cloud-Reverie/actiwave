"use client";
import { useUnsavedChanges, confirmDiscardChanges } from "@/lib/unsaved-changes";
import { useCoarsePointer, useFormFactor } from "@/lib/form-factor";
import { StoryList } from "./story-list";
import { chapterTail, connectNodes, endChapterAt, endText, routeMarks } from "./route-marks";

/**
 * 分支图画布 · 页面编排。
 * 结构编辑(ADR-016):graph 为内存副本(增删节点/边、守卫、结局改名),手动「保存」
 * 整图快照 + baseVersion 乐观锁(409 提示刷新);「放弃」回滚到服务端版本。
 * 布局(节点坐标/边出发点偏好)是视图态:自动 debounce 落库,不进 DSL;
 * localStorage v4 缓存仅作首次迁移源。
 * 节点位置(ADR-040):拖动全程自由,松手吸附最近列中心(列距 LAYER_GAP)。
 * 布局算法在 @actiwave/story-map(ADR-065,选择线参与);「自动布局」分两档:
 * 只整理上下(保留用户手调的列)/ 全部重排(列也重算)。长卷默认横向浏览,底部有概览条。
 */
import {
  useCreatorCodex,
  useCreatorCodexAppearances,
  useCreatorProject,
  useCreatorProjectGraph,
  useCreatorStorylines,
  useRenameStoryline,
} from "@actiwave/api/react";
import { useTransitionRouter } from "next-view-transitions";
import { ConflictReview } from "@/components/conflict-review";
import { api } from "@actiwave/api/client";
import type { GraphHistoryItem, GraphLayout, ShotSummary } from "@actiwave/api";
import {
  ensureEdgeOrder,
  describeIssue,
  graphSaveIssues,
  problemText,
  type Condition,
  type Graph,
  type GraphNode,
  type VariableDecl,
} from "@actiwave/dsl";
import {
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  ViewportPortal,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useParams, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { Loading } from "@/components/loading";
import { useAssistantFocus, type FocusItem } from "@/lib/assistant-focus";
import { usePathReport } from "@/lib/path-report";
import { SideSheet } from "@/components/side-sheet";
import { StorylineBackdropPanel } from "./storyline-backdrop-panel";
import { ChaptersPanel } from "./chapters-panel";
import { shotInfoOps, shotInfoProblem } from "./shot-info-ops";
import {
  chapterBands,
  chapterFocusBox,
  chapterChips,
  chapterColor,
  chapterLabel,
  chapterTitleOnly,
  clipTitle,
  conditionText,
  dimmedNodes,
  isBackward,
  listSections,
  LOOSE_COLOR,
  looseNodes,
  nodeChapters,
  type ChapterFilter,
  type NodeChapter,
} from "./chapter-view";
import { SCROLL_BOX } from "./scroll-flow";
import { CanvasStackNav } from "@/components/canvas-stack";
import { islandFrameProps } from "@/lib/island-theme";
import {
  EditShotControls,
  EdgeEditPanel,
  EndingControls,
  HistoryControls,
  ShotControls,
} from "./edit-panels";
import { buildScrollModel, LAYER_GAP, SLOT_GAP, type ChoiceEdge } from "@actiwave/story-map";
import { ScrollBackdrop, ScrollThemeScope, type ScrollNodeStatus } from "@actiwave/runtime-react/scroll";
import { DEFAULT_THEME } from "@actiwave/theme";
import { RouteReturn, ScrollEditorContext, scrollEdgeTypes, scrollNodeTypes, type ScrollEditorContextValue } from "./scroll-flow";
import { Legend, OrphanPanel, ProgressBar, ReachPanel, ScrollInspector, exitsOf, lineProgress, type InspectorCastItem } from "./scroll-stage";
import { Island, IslandButton, IslandMenu, IslandSep, SaveStatus, type IslandMenuItem } from "@/components/canvas-island";
import { ViewIsland } from "@/components/canvas-view-island";
import { StylePanel, type PlayerPreviewInput, type PreviewView } from "./style-panel";
import type { ThemeSpec } from "@actiwave/theme";
import {
  FitViewBridge,
  ViewportBridge,
  stageInsets,
  type FitViewAction,
  type ViewportActions,
} from "./flow-parts";
import { OVERVIEW_RESERVE, ScrollOverview } from "./overview";
import { contentBox, defaultView, fitAllView, focusView, minZoomFor, type Size } from "./viewport";
import {
  EDGE_INTERACTION,
  choiceEdgesFrom,
  collectVars,
  initialLayout,
  relayout,
  snapColumn,
  type RelayoutMode,
  stableEdgeKeys,
  edgeLabel,
  genId,
  openEndOf,
  loadLocalLayout,
  loadLocalPrefs,
  nodeData,
  prefKeyOf,
  layoutKeyOf,
  legacyLayoutKeyOf,
  projectToEdge,
  sceneOrder,
  screenToCanvas,
  toFlowNodes,
  viewportCenter,
  type EdgePref,
} from "./layout-core";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";
import { StoryTabs } from "@/components/story-tabs";
import { Tabs } from "@/components/tabs";
import { confirmNavigation } from "@/lib/unsaved-changes";

/**
 * 画布宽度断点(按画布本身量,不按视口:左侧栏展开时画布比视口窄得多)。
 * narrow:概览条与进度条收进右下角、排在圆按钮上方,左上标题区让开右上工具条;
 * compact(手机):左上标题区挪到工具条下方。
 */
const NARROW_STAGE = 1100;
const COMPACT_STAGE = 640;
/** 「回到选路页」在本章色带右边占的宽度(画布坐标) */
const RETURN_ROOM = 130;
/** 检查器在画布右边占的宽度(屏幕像素) */
const INSPECTOR_ROOM = 320;

export default function ProjectGraphPage() {
  return (
    <Suspense fallback={<Loading />}>
      <GraphRoute />
    </Suspense>
  );
}
function GraphRoute() {
  const p = useParams<{ id: string }>();
  const search = useSearchParams();
  return (
    <ProjectGraphEditor
      key={`${p.id}:${search.get("storyline") ?? ""}`}
      initialLine={search.get("storyline")}
      initialFocus={search.get("focus")}
      initialPanel={search.get("panel") === "chapters" ? "chapters" : null}
      initialView={(["list", "graph"] as const).find((v) => v === search.get("view")) ?? null}
    />
  );
}
function ProjectGraphEditor({
  initialLine,
  initialFocus,
  initialPanel,
  initialView,
}: {
  initialLine: string | null;
  initialFocus: string | null;
  initialPanel: "chapters" | null;
  /** 要看图还是列表(?view=) */
  initialView: "graph" | "list" | null;
}) {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project, isError: projectFailed, refetch: refetchProject } = useCreatorProject(id);
  // 设定集名字:守卫里的实体变量显示人物名(康阿罗.trust)
  const { data: codex } = useCreatorCodex(id);
  const entityName = useCallback((slug: string) => codex?.entities.find((e) => e.slug === slug)?.name, [codex]);
  // 检查器「出场」:各分镜引用了哪些设定(与人物与场景详情的出场同源)
  const { data: appearances } = useCreatorCodexAppearances(id);
  const castOf = useCallback(
    (shotSlug: string): InspectorCastItem[] | undefined => {
      if (!appearances || !codex) return undefined;
      const slugs = appearances.shots.find((s) => s.slug === shotSlug)?.entities ?? [];
      return slugs.flatMap((slug) => {
        const e = codex.entities.find((x) => x.slug === slug);
        return e
          ? [{ slug, name: e.name, type: e.type, href: `/create/projects/${id}/codex?${new URLSearchParams({ type: e.type, entity: slug })}` }]
          : [];
      });
    },
    [appearances, codex, id],
  );
  // ---------- 剧情流(ADR-028):一视角一张图;tab 切换。新作品自带主线(ADR-094),线管理在作品设定页 ----------
  const { data: storylinesView } = useCreatorStorylines(id);
  const lines = useMemo(
    () => storylinesView?.storylines ?? [],
    [storylinesView],
  );
  const [storyline, setStoryline] = useState<string | null>(initialLine);
  const activeLine = storyline ?? lines[0]?.slug ?? "main";
  const activeLineTitle =
    lines.find((l) => l.slug === activeLine)?.title ?? activeLine;
  const renameLine = useRenameStoryline(id); // 画布左上 chip 内联改名(成功后 hook 自动失效 storylines 查询)
  const [lineRename, setLineRename] = useState<string | null>(null); // null=非改名态;字符串=输入框值
  const commitLineRename = () => {
    const title = lineRename?.trim() ?? "";
    if (!title || title === activeLineTitle) {
      setLineRename(null);
      return;
    }
    renameLine.mutate(
      { slug: activeLine, title },
      { onSuccess: () => setLineRename(null) },
    );
  };

  const { data, isLoading, isError } = useCreatorProjectGraph(id, activeLine);
  /** 路径表(整改计划 3.1):按已保存的草稿穷举,标出本线走不到的分镜和没人走过的连线 */
  const { run: pathRun, refresh: refreshPaths } = usePathReport(id);

  // ---------- 状态 ----------
  const [graph, setGraph] = useState<Graph | null>(null); // 编辑副本(保存/放弃的锚是 data.graph)
  const [shots, setShots] = useState<ShotSummary[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 右侧滑入面板(右键菜单/双击卡片/右键连线打开) */
  const [sidePanel, setSidePanel] = useState<
    "shot" | "ending" | "edit-shot" | "history" | "edge" | "backdrop" | "chapters" | null
  >(null);
  const [editEdge, setEditEdge] = useState<string | null>(null); // 编辑中的边 key
  const [editShot, setEditShot] = useState<string | null>(null); // 编辑中的分镜 slug
  const [editingShot, setEditingShot] = useState(false);
  const shotProblemRef = useRef<string | null>(null); // 改分镜信息没写成的那句提示(写成后收掉)
  const [creatingEnding, setCreatingEnding] = useState(false);
  /** 历史版本(打开面板时拉取;恢复走乐观锁) */
  const [history, setHistory] = useState<GraphHistoryItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [creatingShot, setCreatingShot] = useState(false);

  /** 当前线 ref:烧进回调闭包(api 调用带线;初始化 effect 会重建节点 data) */
  const activeLineRef = useRef("main");
  useEffect(() => {
    activeLineRef.current = activeLine;
  }, [activeLine]);
  const prefsRef = useRef<Record<string, EdgePref>>({});
  /** 目标端进入点偏好(ADR-023 选择线双端可拖;判定线目标固定左无此项) */
  const targetPrefsRef = useRef<Record<string, EdgePref>>({});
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
    () =>
      project
        ? new Set(project.variables.map((v: VariableDecl) => v.key))
        : null,
    [project],
  );
  const variables = useMemo<VariableDecl[]>(
    () => project?.variables ?? [],
    [project],
  );

  /** shots 镜像:同一事件流内"创建分镜→立即加节点"要读到最新表(不等重渲染) */
  const shotsRef = useRef<ShotSummary[]>([]);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);

  // ---------- 布局自动保存(debounce;视图态后写赢,静默失败) ----------
  /** 布局未保存标记(节点坐标/边出发点偏好;与结构 dirty 分开指示,保存按钮统一提交) */
  const [layoutDirty, setLayoutDirty] = useState(false);
  /** fitView 动作(经 FitViewBridge 从 store 递出;定位单个节点用) */
  const fitViewRef = useRef<FitViewAction | null>(null);
  /** 视口动作(默认视图、整图入屏,ADR-065) */
  const viewRef = useRef<ViewportActions | null>(null);
  /** 自动布局滑完后回到默认视图:计数加一,等新位置提交后由 effect 执行(回调里读到的边界还是旧的) */
  const [viewResetTick, bumpViewReset] = useReducer((n: number) => n + 1, 0);

  const collectLayout = useCallback(
    (): GraphLayout => ({
      nodes: Object.fromEntries(
        nodesRef.current.map((n) => [
          n.id,
          { x: n.position.x, y: n.position.y },
        ]),
      ),
      edgePrefs: prefsRef.current,
      targetEdgePrefs: targetPrefsRef.current,
    }),
    [],
  );

  const setPrefs = useCallback((next: Record<string, EdgePref>) => {
    prefsRef.current = next;
    bumpPrefs();
    setLayoutDirty(true); // 出发点偏好属布局(视图态),随「保存」统一提交
  }, []);

  const openEditShot = useCallback((shotId: string) => {
    setEditShot(shotId);
    setSidePanel("edit-shot");
  }, []);

  /** 双击分镜卡 → 下钻分镜画布(画布栈第三层,ADR-017)。
   *  未保存的结构/布局先拦住(路由切换会卸载本画布,编辑会丢)。
   *  转场方向:新画布自卡片位置扩散,当前画布收进它自己的悬浮球(剧)。 */
  const vtRouter = useTransitionRouter();
  // 未保存标记走 ref:openShotCanvas 会被烧进节点 data(仅初始化/放弃时重建),
  // 闭包里的 state 是旧的——曾在「放弃」后永久误报"有未保存的修改"(保存按钮却是可用的)
  const dirtyRef = useRef(false);
  const layoutDirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    layoutDirtyRef.current = layoutDirty;
  }, [layoutDirty]);
  const openShotCanvas = useCallback(
    (shotId: string, rect: DOMRect) => {
      if (dirtyRef.current || layoutDirtyRef.current) {
        setSaveError("有未保存的修改，请先「保存」或「放弃」再进入分镜画布");
        return;
      }
      const root = document.documentElement;
      root.style.setProperty("--vt-x", `${rect.left + rect.width / 2}px`);
      root.style.setProperty("--vt-y", `${rect.top + rect.height / 2}px`);
      const activeBall = document.querySelector(".isl-nav .nav-current");
      if (activeBall) {
        const r = activeBall.getBoundingClientRect();
        root.style.setProperty("--vt-cx", `${r.left + r.width / 2}px`);
        root.style.setProperty("--vt-cy", `${r.top + r.height / 2}px`);
      }
      vtRouter.push(
        `/create/projects/${id}/graph/shot/${shotId}?storyline=${encodeURIComponent(activeLineRef.current)}`,
      );
    },
    [id, vtRouter],
  );

  /** 节点交互回调注入:shot/ending 双击下钻各自分镜画布(结局同构,ADR-018) */
  const nodeExtras = useCallback(
    (g: Graph): Record<string, Record<string, unknown>> => {
      const map: Record<string, Record<string, unknown>> = {};
      for (const n of g.nodes) {
        if (n.kind === "shot" || n.kind === "ending")
          map[n.id] = {
            onOpen: (rect: DOMRect) => openShotCanvas(n.shot, rect),
          };
      }
      return map;
    },
    [openShotCanvas],
  );

  // ---------- 初始加载:graph 副本 + 布局合成(服务端 > localStorage 迁移 > 拓扑计算) ----------
  // 只在首次拿到数据时初始化编辑状态——画布是编辑器,后台重取不得静默覆盖
  // 未保存的编辑;要看最新服务器数据就刷新页面或点「放弃」。
  const initializedLineRef = useRef<string | null>(null);
  const localLayoutKey = layoutKeyOf(id, activeLine);
  useEffect(() => {
    if (!data || initializedLineRef.current === activeLine) return;
    const opening = initializedLineRef.current === null; // 刚进页面:?panel=chapters 直接打开分章面板
    initializedLineRef.current = activeLine;
    versionRef.current = data.version;
    const serverPrefs = data.layout?.edgePrefs;
    const serverNodes = data.layout?.nodes;
    prefsRef.current =
      serverPrefs && Object.keys(serverPrefs).length > 0
        ? serverPrefs
        : loadLocalPrefs(prefKeyOf(id, activeLine));
    targetPrefsRef.current = data.layout?.targetEdgePrefs ?? {};
    bumpPrefs();
    if (data.graph) {
      let localLayout = loadLocalLayout(localLayoutKey);
      if (Object.keys(localLayout).length === 0 && activeLine === "main") {
        localLayout = loadLocalLayout(legacyLayoutKeyOf(id)); // 单线时代的本地布局迁移源
      }
      // ADR-040:x/y 都优先服务端布局(用户手调的列分配要留住),缺省按自动布局(选择线参与,ADR-065);
      // 服务端 x 经吸附归整(幂等——存量本就落在列位;本地缓存只当迁移源)
      const pos = initialLayout(
        data.graph,
        choiceEdgesFrom(data.graph, data.choiceLines ?? []),
        prefsRef.current,
        serverNodes,
        localLayout,
        routeMarks(data.graph, data.shots, data.route)?.hops,
      );
      setGraph(structuredClone(data.graph));
      setNodes(
        toFlowNodes(data.graph, data.shots, pos, nodeExtras(data.graph)),
      );
      // 服务端无布局而本地缓存有 → 静默迁移上传(一次性,不置 layoutDirty)
      if (
        (!serverNodes || Object.keys(serverNodes).length === 0) &&
        Object.keys(localLayout).length > 0
      ) {
        api
          .creatorSaveProjectLayout(id, {
            nodes: pos,
            edgePrefs: prefsRef.current,
            targetEdgePrefs: targetPrefsRef.current,
          })
          .catch(() => undefined);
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
    setSidePanel(opening ? initialPanel : null);
  }, [data, id, activeLine, localLayoutKey, nodeExtras, initialPanel]);

  // 分镜摘要(标题、意图、章节、首帧、版本)不是画布的编辑状态:后台重取到新的就跟上。
  // 回到本页时先用缓存初始化,重取的新数据若被丢掉,「改名与简介」会拿分镜页改前的意图和旧版本去保存(P-108)。
  useEffect(() => {
    if (!data || initializedLineRef.current !== activeLine) return;
    shotsRef.current = data.shots;
    setShots(data.shots);
    const byId = new Map(data.shots.map((s) => [s.id, s]));
    setNodes((ns) =>
      ns.map((n) => {
        const sid = (n.data as { shotId?: string } | undefined)?.shotId;
        const s = sid ? byId.get(sid) : undefined;
        return s ? { ...n, data: { ...n.data, title: s.title ?? sid, intent: s.intent ?? null, missing: false } } : n;
      }),
    );
  }, [data, activeLine]);

  // ---------- 连线端点拖拽(ADR-023 抽象:按住连线抓离鼠标较近的端;纯点击 → 编辑面板) ----------
  const [edgeDrag, setEdgeDrag] = useState<{
    edgeId: string;
    end: "source" | "target"; // 正在拖哪一端
    nodeId: string; // 被拖端所在卡(投影矩形)
    anchor: { x: number; y: number } | null; // null = 按下后尚未移动:锚点沿用现位,防点击跳变
    side: EdgePref; // 当前吸附的方位
    sides: readonly EdgePref[]; // 该端允许的方位集(投影约束)
    noEdit: boolean; // 派生边(选择线):纯点击不开编辑面板
  } | null>(null);

  const startEdgeDrag = useCallback(
    (
      edgeId: string,
      end: "source" | "target",
      nodeId: string,
      sides: readonly EdgePref[],
      noEdit: boolean,
    ) => {
      setEdgeDrag({
        edgeId,
        end,
        nodeId,
        anchor: null,
        side: sides[0]!,
        sides,
        noEdit,
      });
    },
    [],
  );

  /** 悬停中的边 id(GuardEdge 上报;高亮样式统一在 edges 层注入,P-25) */
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);

  /** 稳定边 key(与数组序无关,ensureEdgeOrder 重排不漂移) */
  const edgeKeys = useMemo(
    () => (graph ? stableEdgeKeys(graph.edges) : []),
    [graph],
  );

  const nodeOfShot = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of graph?.nodes ?? []) if ((n.kind === "shot" || n.kind === "ending") && !map.has(n.shot)) map.set(n.shot, n.id);
    return map;
  }, [graph]);
  /** 选择线(按本线节点 id;问询选项标 ↺ 并带 revisit,布局时不参与深度) */
  const scrollChoices = useMemo<ChoiceEdge[]>(
    () => (graph ? choiceEdgesFrom(graph, data?.choiceLines ?? []) : []),
    [graph, data],
  );
  const choicesRef = useRef<ChoiceEdge[]>([]);
  useEffect(() => {
    choicesRef.current = scrollChoices;
  }, [scrollChoices]);
  // ---------- 章节(ADR-064 E2):归章、色带、只看本章、倒叙连线 ----------
  const chapters = useMemo(() => project?.chapters ?? [], [project]);
  const chapterAssign = useMemo(() => {
    if (!graph || chapters.length === 0) return new Map<string, NodeChapter>();
    const chapterOf = new Map(shots.map((s) => [s.id, s.chapter]));
    return nodeChapters(graph, (shotId) => chapterOf.get(shotId), chapters);
  }, [graph, shots, chapters]);
  /** 打开了章节路线时:本章开头、本章结束、走完去哪(ADR-097) */
  const marks = useMemo(() => (graph ? routeMarks(graph, shots, data?.route) : null), [graph, shots, data?.route]);
  const marksRef = useRef(marks);
  useEffect(() => {
    marksRef.current = marks;
  }, [marks]);
  /** 打开了路线的线上章没有固定的先后,不写「第几章」 */
  const chapterName = marks ? chapterTitleOnly : chapterLabel;
  const chapterTitle = useCallback((c: string) => chapters.find((x) => x.id === c)?.title ?? "已删除的章", [chapters]);
  const endOf = useCallback(
    (nid: string) => {
      const end = marks?.ends.get(nid);
      return end ? endText(end, marks!.chain, chapterTitle) : null;
    },
    [marks, chapterTitle],
  );
  const [chapterFilter, setChapterFilter] = useState<ChapterFilter>("all");
  const chaptersDirtyRef = useRef(false);
  const setChaptersDirty = useCallback((d: boolean) => void (chaptersDirtyRef.current = d), []);
  // 章节被删、或这条线没有这一章时回到「全部」
  const activeFilter = chapterFilter === "all" || chapterFilter === "loose" || chapters.some((c) => c.id === chapterFilter) ? chapterFilter : "all";
  const chapterDimmed = useMemo(
    () => (graph && chapters.length > 0 ? dimmedNodes(graph, chapterAssign, activeFilter) : new Set<string>()),
    [graph, chapters, chapterAssign, activeFilter],
  );
  /** 打开路线以后「只看本章」把别的章整个收起来(章和章之间由路线接);直接连着本章的那几幕还淡淡地留着 */
  const chapterGone = useMemo(() => {
    if (!graph || !marks || activeFilter === "all" || chapterDimmed.size === 0) return new Set<string>();
    const near = new Set<string>();
    [...graph.edges.filter((_, i) => !marks.asleep.has(i)), ...choiceEdgesFrom(graph, data?.choiceLines ?? [])].forEach((e) => {
      if (!chapterDimmed.has(e.from)) near.add(e.to);
      if (!chapterDimmed.has(e.to)) near.add(e.from);
    });
    return new Set([...chapterDimmed].filter((nid) => !near.has(nid)));
  }, [graph, marks, activeFilter, chapterDimmed, data?.choiceLines]);
  const chapterMarks = useMemo(() => {
    if (chapters.length === 0) return undefined;
    const out: Record<string, { color: string; label: string } | null> = {};
    for (const [nid, ch] of chapterAssign) out[nid] = ch ? { color: chapterColor(ch.index), label: chapterName(ch.index, chapters[ch.index]!.title) } : null;
    return out;
  }, [chapters, chapterAssign, chapterName]);
  /** 概览条按章节着色:未分章用琥珀色;没有章节时用默认色 */
  const overviewColor = useCallback(
    (nid: string) => (chapterMarks && nid in chapterMarks ? (chapterMarks[nid]?.color ?? LOOSE_COLOR) : undefined),
    [chapterMarks],
  );

  /**
   * React Flow 边只承载交互(悬停、按住拖端点、点击编辑、Delete 删除);
   * 轨道几何与外观由长卷模型给出(scroll-flow.tsx)。handle 只让 React Flow 认得两端。
   */
  const edges = useMemo<Edge[]>(() => {
    if (!graph) return [];
    const guardEdges: Edge[] = graph.edges.map((e, i) => {
      const used = new Set<string>();
      if (e.guard) collectVars(e.guard, used);
      const undeclared =
        declaredVars !== null && [...used].some((v) => !declaredVars.has(v));
      const key = edgeKeys[i]!;
      const highlight =
        edgeDrag?.edgeId === key || hoveredEdge === key || editEdge === key;
      return {
        id: key,
        type: "guard",
        source: e.from,
        target: e.to,
        sourceHandle: "r",
        targetHandle: "l",
        label: edgeLabel(e, chapterTitle),
        data: {
          danger: undeclared,
          highlight,
          backward: !marks && isBackward(chapterAssign, e.from, e.to),
          dimmed: chapterDimmed.has(e.from) && chapterDimmed.has(e.to),
          asleep: marks?.asleep.has(i) ?? false,
          hidden: chapterGone.has(e.from) || chapterGone.has(e.to),
          interaction: EDGE_INTERACTION.guard,
          onDragStart: (end: "source" | "target") =>
            startEdgeDrag(
              key,
              end,
              end === "source" ? e.from : e.to,
              end === "source"
                ? EDGE_INTERACTION.guard.sourceSides
                : EDGE_INTERACTION.guard.targetSides,
              false,
            ),
          onHover: (h: boolean) => setHoveredEdge(h ? key : null),
        },
      };
    });
    // 选择线(ADR-023 派生视图):选择卡选项 goto;与判定线一起经过选项点,点击不开编辑,两端可拖
    const choiceEdges: Edge[] = scrollChoices.map((c) => ({
      id: c.id,
      type: "guard",
      source: c.from,
      target: c.to,
      sourceHandle: "r",
      targetHandle: "l",
      label: c.label,
      data: {
        highlight: edgeDrag?.edgeId === c.id || hoveredEdge === c.id,
        backward: !marks && isBackward(chapterAssign, c.from, c.to),
        dimmed: chapterDimmed.has(c.from) && chapterDimmed.has(c.to),
        hidden: chapterGone.has(c.from) || chapterGone.has(c.to),
        interaction: EDGE_INTERACTION.choice,
        onDragStart: (end: "source" | "target") =>
          startEdgeDrag(
            c.id,
            end,
            end === "source" ? c.from : c.to,
            end === "source"
              ? EDGE_INTERACTION.choice.sourceSides
              : EDGE_INTERACTION.choice.targetSides,
            true,
          ),
        onHover: (h: boolean) => setHoveredEdge(h ? c.id : null),
      },
      deletable: false,
      focusable: false,
      selectable: false,
    }));
    return [...guardEdges, ...choiceEdges];
  }, [
    graph,
    edgeKeys,
    declaredVars,
    edgeDrag,
    hoveredEdge,
    editEdge,
    startEdgeDrag,
    scrollChoices,
    chapterAssign,
    chapterDimmed,
    chapterGone,
    marks,
  ]);

  // ---------- 剧情长卷(ADR-053) ----------
  const formFactor = useFormFactor();
  const coarse = useCoarsePointer();
  const focusId = useMemo(() => nodes.find((n) => n.selected)?.id ?? null, [nodes]);
  const shotById = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);
  const scrollModel = useMemo(() => {
    if (!graph) return null;
    void prefsVersion; // 方位偏好变化时重算
    const edgePrefs = { ...prefsRef.current };
    const targetEdgePrefs = { ...targetPrefsRef.current };
    // 拖动轨道端点:按当前吸附的方位实时重排
    if (edgeDrag?.anchor) (edgeDrag.end === "source" ? edgePrefs : targetEdgePrefs)[edgeDrag.edgeId] = edgeDrag.side;
    return buildScrollModel<ScrollNodeStatus>({
      graph,
      choices: scrollChoices,
      hops: marks?.hops,
      // 轨道边上地方小,章名长的截短;全名在点开连线后的面板里
      chapterTitle: (c) => clipTitle(chapterTitle(c)),
      layout: Object.fromEntries(nodes.map((n) => [n.id, n.position])),
      edgePrefs,
      targetEdgePrefs,
      orientation: "lr",
      focus: focusId ?? undefined,
      status: (shotId, nodeId) => {
        const s = shotById.get(shotId);
        return {
          title: s?.title ?? shotId,
          thumbUrl: s?.thumbUrl ?? null,
          beats: s?.beats ?? [],
          missing: !s,
          ...(nodeId === focusId ? { marker: "当前编辑" } : {}),
        };
      },
    });
  }, [graph, scrollChoices, marks, chapterTitle, nodes, prefsVersion, edgeDrag, focusId, shotById]);

  // ---------- 视口(ADR-065):长卷默认横向浏览,「适应画布」整图入屏,底部概览条 ----------
  const [stageSize, setStageSize] = useState<Size | null>(null);
  const onStageSize = useCallback((size: Size) => setStageSize((p) => (p && p.w === size.w && p.h === size.h ? p : size)), []);
  const viewBox = useMemo(
    () => (scrollModel && scrollModel.nodes.length > 0 ? contentBox(scrollModel.bounds) : null),
    [scrollModel],
  );
  const startY = scrollModel?.nodes.find((n) => n.kind === "start")?.center.y;
  const viewStateRef = useRef<{ box: typeof viewBox; size: Size | null; startY?: number }>({ box: null, size: null });
  useEffect(() => {
    viewStateRef.current = { box: viewBox, size: stageSize, startY };
  }, [viewBox, stageSize, startY]);
  /** 「适应画布」:整图入屏,上下边距让开标题、工具条、进度条 */
  const fitAll = useCallback((duration = 320) => {
    const { box, size } = viewStateRef.current;
    if (!box || !size || !viewRef.current) return;
    viewRef.current.set(fitAllView(box, size, stageInsets(viewRef.current.root())), { duration });
  }, []);
  /** 默认视图:整图入屏看得清就整图入屏,否则按高度适应、从开始横向浏览(底部给概览条留位) */
  const resetView = useCallback((duration = 0) => {
    const { box, size, startY: sy } = viewStateRef.current;
    if (!box || !size || !viewRef.current) return;
    const { viewport } = defaultView(box, size, stageInsets(viewRef.current.root()), { startY: sy, reserveBottom: OVERVIEW_RESERVE });
    viewRef.current.set(viewport, { duration });
  }, []);
  useEffect(() => {
    if (viewResetTick > 0) resetView(320);
  }, [viewResetTick, resetView]);
  /** 「只看本章」点选:筛选之外再把视口移到这一章(全部 → 回到默认视图) */
  const focusChapter = useCallback(
    (filter: ChapterFilter) => {
      const { size } = viewStateRef.current;
      if (filter === "all") return resetView(420);
      const target = chapterFocusBox(nodesRef.current, chapterAssign, filter, SCROLL_BOX);
      if (!target || !size || !viewRef.current) return;
      // 右边给「回到选路页」留位
      if ([...(marksRef.current?.ends.values() ?? [])].some((e) => e.chapter === filter)) target.w += RETURN_ROOM;
      const insets = stageInsets(viewRef.current.root());
      // 画布够宽时把右边留给检查器:点开本章结束那一幕,「回到选路页」不会被压住
      if (marksRef.current && size.w >= NARROW_STAGE) insets.right = Math.max(insets.right, INSPECTOR_ROOM);
      viewRef.current.set(focusView(target, size, insets, OVERVIEW_RESERVE), { duration: 420 });
    },
    [chapterAssign, resetView],
  );
  /** 最小缩放:平时 0.15;长卷整图入屏需要更小时放宽(控件占位按偏大估,保证放得下) */
  const minZoom = useMemo(
    () => (viewBox && stageSize ? minZoomFor(viewBox, stageSize, { top: 260, right: 0, bottom: 160, left: 0 }) : 0.15),
    [viewBox, stageSize],
  );
  // 打开画布:画布尺寸与长卷模型都就绪后设一次默认视图;设好之前视口隐藏,免得先闪一帧原点
  const [viewPending, setViewPending] = useState(true);
  useEffect(() => {
    if (!viewPending || !viewBox || !stageSize) return;
    resetView(0);
    setViewPending(false);
  }, [viewPending, viewBox, stageSize, resetView]);
  /**
   * 走不到的地方(路径表):只在画布与已保存的草稿一致、且穷举没有截断时标注。
   * 「未接入」的分镜已由未接入区提示,不重复标。
   */
  const reach = useMemo(() => {
    if (pathRun.state !== "done" || dirty || !graph) return null;
    const r = pathRun.report;
    if (r.truncated) return { truncated: true as const, nodes: new Set<string>(), edges: new Map<string, string>() };
    const orphans = new Set(scrollModel?.orphans ?? []);
    const nodes = new Set(
      r.nodes.filter((n) => n.storylineId === activeLine && n.visits === 0 && !orphans.has(n.nodeId)).map((n) => n.nodeId),
    );
    const edges = new Map<string, string>();
    graph.edges.forEach((e, i) => {
      if (orphans.has(e.from)) return;
      const same = r.edges.filter((x) => x.storylineId === activeLine && x.from === e.from && x.to === e.to);
      // 本章结束那一幕原来接着的下一章:打开路线以后本来就不走,另有说明
      if (same.length === 0 || same.some((x) => x.taken > 0 || x.byRoute)) return;
      edges.set(
        edgeKeys[i]!,
        nodes.has(e.from)
          ? "出发的分镜走不到"
          : e.guard
            ? "任何选法下这条连线都没人走：条件从不成立，或总被前面的连线抢先"
            : "任何选法下这条连线都没人走：总被前面的连线抢先",
      );
    });
    return { truncated: false as const, nodes, edges };
  }, [pathRun, dirty, graph, scrollModel, activeLine, edgeKeys]);
  /** 交给 React Flow 的边:在交互边上叠加「没人走过」 */
  const flowEdges = useMemo(
    () =>
      reach && reach.edges.size > 0
        ? edges.map((e) => (reach.edges.has(e.id) ? { ...e, data: { ...e.data, unreached: reach.edges.get(e.id) } } : e))
        : edges,
    [edges, reach],
  );
  /** 节点上方的平台层提示:分镜不存在始终显示;缺首帧只在选中时提示;走不到始终显示 */
  const scrollWarnings = useMemo(() => {
    const out: Record<string, string> = {};
    for (const n of scrollModel?.nodes ?? []) {
      if (n.kind === "start") continue;
      if (n.status?.missing) out[n.id] = n.kind === "ending" ? "结局分镜不存在" : "分镜不存在";
      else if (reach?.nodes.has(n.id)) out[n.id] = n.kind === "ending" ? "结局走不到" : "走不到";
      else if (n.focus && !n.status?.thumbUrl) out[n.id] = n.kind === "ending" ? "缺结局画面 · 待生成" : "缺首帧 · 待生成";
    }
    return out;
  }, [scrollModel, reach]);
  /** 插入点:在这条边中间插入分镜(打开「添加分镜」,新分镜落在插入点并接到两段) */
  const splitRef = useRef<string | null>(null);
  const scrollCtx = useMemo<ScrollEditorContextValue>(
    () => ({
      model: scrollModel,
      warnings: scrollWarnings,
      unreached: reach?.nodes,
      readOnly: formFactor === "phone",
      onInsert: (edgeKey, at) => {
        splitRef.current = edgeKey;
        dropAtRef.current = { x: at.x - 80, y: at.y - 50 };
        setSidePanel("shot");
      },
      chapterOf: chapterMarks,
      dimmed: chapterDimmed,
      gone: chapterGone,
      marks,
      endOf,
    }),
    [scrollModel, scrollWarnings, reach, formFactor, chapterMarks, chapterDimmed, chapterGone, marks, endOf],
  );
  const [legendOpen, setLegendOpen] = useState(false);
  // 作品结构画布的「样式」入口带 ?style=1 跳来,直接打开样式面板(ADR-060)
  const styleQuery = useSearchParams().get("style") === "1";
  const [styleOpen, setStyleOpen] = useState(styleQuery);
  /** 样式面板预览:编辑视图同画布;玩家视图把路线标为已体验、其余未体验 */
  const buildPreview = useCallback(
    (view: PreviewView) => {
      if (!graph) return null;
      const layout = Object.fromEntries(nodes.map((n) => [n.id, n.position]));
      const firstShot = graph.nodes.find((n) => n.kind === "shot")?.id;
      const focus = focusId ?? firstShot;
      const base = { graph, choices: scrollChoices, hops: marks?.hops, chapterTitle, layout, edgePrefs: prefsRef.current, targetEdgePrefs: targetPrefsRef.current, orientation: "lr" as const, focus };
      const statusOf = (shotId: string): ScrollNodeStatus => {
        const s = shotById.get(shotId);
        return { title: s?.title ?? shotId, thumbUrl: s?.thumbUrl ?? null, beats: s?.beats ?? [], missing: !s };
      };
      if (view === "edit")
        return buildScrollModel<ScrollNodeStatus>({ ...base, status: (sid, nid) => ({ ...statusOf(sid), ...(nid === focus ? { marker: "当前编辑" } : {}) }) });
      const seen = new Set(buildScrollModel(base).route);
      return buildScrollModel<ScrollNodeStatus>({
        ...base,
        status: (sid, nid) => ({
          ...statusOf(sid),
          beats: [],
          missing: false,
          state: seen.has(nid) ? "seen" : "unseen",
          ...(seen.has(nid) ? {} : { plaqueText: "未体验" }),
          ...(nid === focus ? { marker: "你在这里" } : {}),
        }),
      });
    },
    [graph, nodes, focusId, scrollChoices, marks, shotById],
  );
  /** 样式面板「播放器」预览：作品信息 + 草稿片段（第一幕的标题与首帧、第一张选择卡的选项、第一个结局） */
  const playerPreview = useMemo<PlayerPreviewInput>(() => {
    const firstShot = graph?.nodes.find((n) => n.kind === "shot")?.shot;
    const ending = graph?.nodes.find((n) => n.kind === "ending")?.shot;
    const lines = data?.choiceLines ?? [];
    const options = lines.filter((l) => l.fromShot === lines[0]?.fromShot).map((l) => l.label);
    const first = firstShot ? shotById.get(firstShot) : undefined;
    return {
      meta: { title: project?.title ?? "", ...(project?.synopsis ? { synopsis: project.synopsis } : {}), ...(project?.titleImageUrl ? { titleImageUrl: project.titleImageUrl } : {}) },
      sample: {
        sceneTitle: first?.title ?? undefined,
        bgUrl: first?.thumbUrl ?? undefined,
        options,
        endingTitle: (ending ? shotById.get(ending)?.title : undefined) ?? undefined,
      },
      ...(project?.languages?.targets.some((t) => t.lang === "en")
        ? { english: { coverAssetId: project.coverAssetId, titleImageAssetId: project.titleImageAssetId ?? null } }
        : {}),
    };
  }, [graph, data, shotById, project?.title, project?.synopsis, project?.titleImageUrl, project?.languages, project?.coverAssetId, project?.titleImageAssetId]);
  const applyTheme = useCallback(
    async (theme: ThemeSpec | null) => {
      if (!project) return;
      // 契约入参是宽松对象(服务端经 normalizeTheme 归一),ThemeSpec 没有索引签名
      await api.creatorUpdateProject(id, { theme: theme as Record<string, unknown> | null, baseRevision: project.revision });
      await refetchProject();
    },
    [id, project, refetchProject],
  );

  // 拖拽中:锚点跟随鼠标在被拖端允许边上的投影;松手按所在边提交该端偏好,纯点击开编辑面板
  useEffect(() => {
    if (!edgeDrag) return;
    const onMove = (event: PointerEvent) => {
      const node = nodesRef.current.find((n) => n.id === edgeDrag.nodeId);
      if (!node) return;
      const rect = {
        x: node.position.x,
        y: node.position.y,
        w: node.measured?.width ?? 230,
        h: node.measured?.height ?? 80,
      };
      const canvas = screenToCanvas(event.clientX, event.clientY);
      const p = projectToEdge(rect, canvas, edgeDrag.sides);
      setEdgeDrag((d) =>
        d ? { ...d, anchor: { x: p.x, y: p.y }, side: p.side } : d,
      );
    };
    const onUp = () => {
      if (edgeDrag.anchor) {
        if (edgeDrag.end === "source") {
          setPrefs({ ...prefsRef.current, [edgeDrag.edgeId]: edgeDrag.side });
        } else {
          targetPrefsRef.current = {
            ...targetPrefsRef.current,
            [edgeDrag.edgeId]: edgeDrag.side,
          };
          bumpPrefs();
          setLayoutDirty(true);
        }
      } else if (!edgeDrag.noEdit) {
        // 未移动 = 点击:右侧滑出「编辑连线」面板(选择线等派生边无守卫可编,点击无动作)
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

  // ---------- 节点位置:拖动全程自由,松手吸附到最近列中心(ADR-040,snapColumn) ----------

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);

  /** 松手:x 吸附最近列(ADR-040) */
  const onNodeDragStop = useCallback(
    (_event: unknown, draggedNode: Node, draggedNodes: Node[]) => {
      const ids = new Set(
        (draggedNodes.length > 0 ? draggedNodes : [draggedNode]).map(
          (n) => n.id,
        ),
      );
      setNodes((ns) => {
        const snapped = ns.map((n) => {
          if (!ids.has(n.id)) return n;
          const sx = snapColumn(n.position.x);
          return sx === n.position.x
            ? n
            : { ...n, position: { ...n.position, x: sx } };
        });
        return snapped;
      });
      setLayoutDirty(true);
    },
    [],
  );

  /** 自动布局两档(ADR-065):rows 只整理上下(x 保留用户手调的列,ADR-040),all 全部重排(列也按剧情顺序重算)。
   *  节点位置用 requestAnimationFrame 逐帧插值(450ms ease-in-out)——
   *  连线与 label 基于节点实时位置重算,全程跟随滑动,与手拖体验一致;滑完回到默认视图。 */
  const autoLayout = useCallback((mode: RelayoutMode) => {
    const g = graphRef.current;
    if (!g) return;
    const startMap = new Map(
      nodesRef.current.map((n) => [n.id, { ...n.position }]),
    );
    const pos = relayout(g, choicesRef.current, prefsRef.current, mode, Object.fromEntries(startMap), marksRef.current?.hops);
    const duration = 450;
    const easeInOut = (t: number) =>
      t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeInOut(t);
      setNodes((ns) =>
        ns.map((n) => {
          const from = startMap.get(n.id);
          const to = pos[n.id];
          if (!from || !to) return n;
          return {
            ...n,
            position: { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e },
          };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else {
        setLayoutDirty(true);
        // 节点滑动结束后回到默认视图(短剧情整图入屏,长卷从开始横向浏览)
        bumpViewReset();
      }
    };
    requestAnimationFrame(step);
  }, []);

  // ---------- 结构编辑原语 ----------

  /** 连线:从源卡锚点拖到目标卡(去重/禁自环;新边经 ensureEdgeOrder 归位) */
  const onConnect = useCallback((conn: Connection) => {
    const { source, target } = conn;
    const g = graphRef.current;
    const next = g && source && target ? connectNodes(g, source, target, marksRef.current) : null;
    if (!next) return;
    setGraph(next);
    setDirty(true);
  }, []);

  /** 让本章在这一幕结束(ADR-097) */
  const endHere = useCallback((nid: string) => {
    const g = graphRef.current;
    if (!g) return;
    setGraph(endChapterAt(g, nid));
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
        const edges = g.edges.map((e, i) =>
          ks[i] === key ? { ...e, ...patch } : e,
        );
        return { ...g, edges: ensureEdgeOrder(edges) };
      });
      setDirty(true);
    },
    [],
  );

  /** 从列表的「在这一章加一幕」打开添加面板:加到哪一章(null = 未分章) */
  const addInRef = useRef<{ chapter: string | null } | null>(null);
  /** 新的一幕归哪一章:从列表加的听列表的;插在一章中间的归那一章;正在只看某一章时归那一章 */
  const newChapter = useCallback((): string | undefined => {
    if (addInRef.current) return addInRef.current.chapter ?? undefined;
    const g = graphRef.current;
    const cut = g && splitRef.current ? g.edges[stableEdgeKeys(g.edges).indexOf(splitRef.current)] : undefined;
    const from = cut && chapterAssign.get(cut.from)?.id;
    if (cut) return from === chapterAssign.get(cut.to)?.id ? from : undefined;
    return chapters.some((c) => c.id === activeFilter) ? activeFilter : undefined;
  }, [chapters, chapterAssign, activeFilter]);
  /** 新的一幕自动接在哪:故事还没开头就接开头;归了章的接在这一章唯一的结尾后面;打开了路线、又没归章的不猜 */
  const placeFor = useCallback(
    (chapter: string | undefined): { from: string; edge?: number } | null => {
      const g = graphRef.current;
      if (!g || splitRef.current) return null;
      const start = g.nodes.find((n) => n.kind === "start");
      if (start && !g.edges.some((e) => e.from === start.id)) return { from: start.id };
      const tail = chapter ? chapterTail(g, (nid) => chapterAssign.get(nid)?.id === chapter, choicesRef.current) : null;
      if (tail || marksRef.current) return tail;
      const from = openEndOf(g, choicesRef.current);
      return from ? { from } : null;
    },
    [chapterAssign],
  );
  /** 新节点落点:右键菜单打开位置优先,其次是会自动接上的那张卡右边一列,兜底视口中心(x 吸附列中心,与拖拽松手同一语义;纵向错开防叠卡) */
  const dropAtRef = useRef<{ x: number; y: number } | null>(null);
  const takeDropPos = useCallback((after?: string) => {
    const source = dropAtRef.current ? undefined : nodesRef.current.find((n) => n.id === after)?.position;
    const at = dropAtRef.current ?? (source ? { x: source.x + LAYER_GAP, y: source.y } : viewportCenter());
    dropAtRef.current = null;
    // 落在落点(长卷插入点或视口中心)所在列;与已有卡片重叠时上下交替让开,一行一行找空位
    const x = Math.round(at.x / LAYER_GAP) * LAYER_GAP;
    const taken = (y: number) => nodesRef.current.some((n) => Math.abs(n.position.x - x) < 160 && Math.abs(n.position.y - y) < 130);
    for (let k = 0; k < 24; k++) {
      const y = at.y + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * SLOT_GAP;
      if (!taken(y)) return { x, y };
    }
    return { x, y: at.y };
  }, []);

  const addToGraph = useCallback(
    (node: GraphNode, chapter: string | undefined) => {
      const place = placeFor(chapter);
      const pos = takeDropPos(place?.from);
      // 长卷插入点:原边一分为二(条件与选项文字留在前一段);在更新函数外取值,StrictMode 双调用安全
      const split = node.kind === "shot" ? splitRef.current : null;
      splitRef.current = null;
      setGraph((g) => {
        if (!g) return { nodes: [node], edges: [] };
        const next = { ...g, nodes: [...g.nodes, node] };
        const i = split ? stableEdgeKeys(g.edges).indexOf(split) : node.kind === "shot" ? (place?.edge ?? -1) : -1;
        if (i < 0) return place ? (connectNodes(next, place.from, node.id, marksRef.current) ?? next) : next;
        const e = g.edges[i]!;
        const edges = [...g.edges];
        edges.splice(i, 1, { ...e, to: node.id }, { from: node.id, to: e.to });
        return { ...next, edges: ensureEdgeOrder(edges) };
      });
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
            node.kind === "shot" || node.kind === "ending"
              ? { onOpen: (rect: DOMRect) => openShotCanvas(node.shot, rect) }
              : {},
          ),
        },
      ]);
      setDirty(true);
      // 自动接上的卡落在右边一列,可能在视口外:把接它的那张和它一起放进视野;在列表里就滚到它
      if (place) setTimeout(() => fitViewRef.current?.({ nodes: [{ id: place.from }, { id: node.id }], padding: 0.6, maxZoom: 1, duration: 320 }), 80);
      setTimeout(() => document.getElementById(`story-row-${node.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80);
    },
    [openShotCanvas, placeFor, takeDropPos],
  );

  /** 分镜归进一章(即时落库,同「改名与简介」) */
  const putInChapter = useCallback(
    async (shotId: string, chapter: string) => {
      const before = shotsRef.current.find((s) => s.id === shotId);
      if (!before) return;
      try {
        const res = await api.creatorShotOps(id, shotId, { batchId: crypto.randomUUID(), ops: shotInfoOps(before, { title: before.title ?? "", intent: before.intent ?? "", chapter }) });
        shotsRef.current = shotsRef.current.map((x) => (x.id === shotId ? { ...x, revision: res.revision, ...(res.shot.chapter ? { chapter: res.shot.chapter } : {}) } : x));
        setShots(shotsRef.current);
      } catch (err) {
        setSaveError(`没能分进这一章：${(err as Error).message}`);
      }
    },
    [id],
  );

  const pickShot = useCallback(
    (s: ShotSummary) => {
      const chapter = newChapter();
      addToGraph({ id: genId("n"), kind: "shot", shot: s.id }, chapter);
      if (chapter && !s.chapter) void putInChapter(s.id, chapter);
    },
    [addToGraph, newChapter, putInChapter],
  );

  const createShot = useCallback(
    async (title: string, intent: string): Promise<boolean> => {
      setCreatingShot(true);
      try {
        const chapter = newChapter();
        const s = await api.creatorCreateShot(id, {
          title,
          intent: intent || undefined,
          ...(chapter ? { chapter } : {}),
        });
        shotsRef.current = [...shotsRef.current, s]; // 同步镜像:addToGraph 立即可读
        setShots(shotsRef.current);
        addToGraph({ id: genId("n"), kind: "shot", shot: s.id }, chapter);
        return true;
      } catch (err) {
        setSaveError(`分镜创建失败：${(err as Error).message}`);
        return false;
      } finally {
        setCreatingShot(false);
      }
    },
    [id, addToGraph, newChapter],
  );

  /** 添加结局:结局 = 完整分镜(同构化),快速创建一行结局分镜并挂为 ending 节点 */
  const createEnding = useCallback(
    async (title: string): Promise<boolean> => {
      setCreatingEnding(true);
      try {
        const chapter = newChapter();
        const s = await api.creatorCreateShot(id, { title, intent: "结局", ...(chapter ? { chapter } : {}) });
        shotsRef.current = [...shotsRef.current, s];
        setShots(shotsRef.current);
        addToGraph({ id: genId("n"), kind: "ending", shot: s.id }, chapter);
        return true;
      } catch (err) {
        setSaveError(`结局创建失败：${(err as Error).message}`);
        return false;
      } finally {
        setCreatingEnding(false);
      }
    },
    [id, addToGraph, newChapter],
  );

  /** 空态起步:从唯一 start 节点开始搭建 */
  const startGraph = useCallback(() => {
    const startNode: GraphNode = { id: "start", kind: "start" };
    setGraph({ nodes: [startNode], edges: [] });
    setNodes([
      {
        id: startNode.id,
        type: "start",
        position: { x: 0, y: 0 },
        deletable: false,
        data: {},
      },
    ]);
    setDirty(true);
  }, []);

  /** 章节保存后(删章会清空分镜归属、分镜版本加一):只刷新分镜表,不动画布上未保存的结构 */
  const refreshShots = useCallback(async () => {
    try {
      const latest = await api.creatorProjectGraph(id, activeLineRef.current);
      shotsRef.current = latest.shots;
      setShots(latest.shots);
    } catch {
      // 刷新失败不影响编辑:下次进入页面会取到最新
    }
  }, [id]);

  /**
   * 编辑分镜(双击卡):标题、导演意图、所属章节即时落库(独立资源,不进结构 dirty),卡片同步刷新。
   * 走分镜操作(ADR-080):只发改了的项、带旧值;别处也改了同一项的,那一项不写,面板留着让人再点一次。
   */
  const saveShotEdit = useCallback(
    async (title: string, intent: string, chapter?: string | null) => {
      if (!editShot || editingShot) return;
      const before = shotsRef.current.find((s) => s.id === editShot);
      if (!before) return;
      const ops = shotInfoOps(before, { title, intent, chapter });
      const close = () => {
        setSidePanel(null);
        setEditShot(null);
      };
      if (ops.length === 0) return close();
      setEditingShot(true);
      try {
        const res = await api.creatorShotOps(id, editShot, { batchId: crypto.randomUUID(), ops });
        // 回包是库里的最新内容:冲突、被拒的项也照它显示;首帧、拍点等留画布上的
        const latest = { title: res.shot.title ?? null, intent: res.shot.intent, chapter: res.shot.chapter };
        shotsRef.current = shotsRef.current.map((x) => {
          if (x.id !== editShot) return x;
          const { chapter: _old, ...rest } = x;
          return { ...rest, revision: res.revision, title: latest.title, intent: latest.intent, ...(latest.chapter ? { chapter: latest.chapter } : {}) };
        });
        setShots(shotsRef.current);
        setNodes((ns) =>
          ns.map((n) =>
            (n.data as { shotId?: string } | undefined)?.shotId === editShot
              ? { ...n, data: { ...n.data, title: latest.title, intent: latest.intent } }
              : n,
          ),
        );
        const problem = shotInfoProblem(ops, res.outcomes);
        // 上一次没写成的提示,这次写成了就收掉(别的保存错误不动)
        const stale = shotProblemRef.current;
        shotProblemRef.current = problem;
        if (problem) setSaveError(problem);
        else {
          setSaveError((now) => (now !== null && now === stale ? null : now));
          close();
        }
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
      const res = await api.creatorGraphHistory(id, activeLineRef.current);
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
        const res = await api.creatorRestoreGraph(
          id,
          item.id,
          versionRef.current,
          activeLineRef.current,
        );
        versionRef.current = res.version;
        // 历史版本按快照全量重排(ADR-040 起语义不变;选择线参与,ADR-065)
        const pos = relayout(res.graph!, choiceEdgesFrom(res.graph!, res.choiceLines), prefsRef.current, "all", {}, routeMarks(res.graph!, res.shots, res.route)?.hops);
        setGraph(structuredClone(res.graph));
        lastSavedRef.current = structuredClone(res.graph);
        setNodes(
          toFlowNodes(res.graph!, res.shots, pos, nodeExtras(res.graph!)),
        );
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
      const issues = graphSaveIssues(ordered, {
        variables,
        shotIds: new Set(shots.map((s) => s.id)),
      });
      if (issues.length > 0) {
        const project = { codex: [], storylines: [{ id: activeLineRef.current, title: activeLineTitle, graph: ordered }], shots: shots.map((s) => ({ id: s.id, title: s.title ?? "" })) };
        setSaveError(`无法保存：${problemText(issues.map((i) => describeIssue(i, project)))}`);
        setSaving(false);
        return;
      }
      try {
        const res = await api.creatorSaveProjectGraph(
          id,
          { graph: ordered, baseVersion: versionRef.current },
          activeLineRef.current,
        );
        versionRef.current = res.version;
        setGraph(structuredClone(res.graph));
        lastSavedRef.current = structuredClone(res.graph);
        setShots(res.shots);
        setDirty(false);
        setEditEdge(null);
        void refreshPaths();
      } catch (err) {
        setSaveError((err as Error).message || "保存失败");
      }
    }
    if (layoutDirty && graphRef.current) {
      try {
        await api.creatorSaveProjectLayout(
          id,
          collectLayout(),
          activeLineRef.current,
        );
        setLayoutDirty(false);
      } catch (err) {
        setSaveError((err as Error).message || "布局保存失败");
      }
    }
    setSaving(false);
  }, [id, saving, dirty, layoutDirty, variables, shots, collectLayout, activeLineTitle]);

  const discard = useCallback(() => {
    const origin = lastSavedRef.current;
    const keepPos = Object.fromEntries(
      nodesRef.current.map((n) => [n.id, { ...n.position }]),
    );
    setGraph(origin ? structuredClone(origin) : null);
    setNodes(
      origin
        ? toFlowNodes(origin, shotsRef.current, keepPos, nodeExtras(origin))
        : [],
    );
    setDirty(false);
    setSaveError(null);
    setEditEdge(null);
  }, [nodeExtras]);

  useUnsavedChanges(dirty || layoutDirty);

  // ---------- 右键空白处:上下文菜单(功能入口;点选后右侧滑出对应面板) ----------
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    pos: { x: number; y: number };
  } | null>(null);
  useEffect(() => {
    if (!ctxMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".graph-contextmenu"))
        setCtxMenu(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [ctxMenu]);

  const openPaneMenu = useCallback(
    (
      event: React.MouseEvent | MouseEvent,
      position?: { x: number; y: number },
    ) => {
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
      if (n.kind === "ending")
        return `结局「${shots.find((s) => s.id === n.shot)?.title ?? n.shot}」`;
      return shots.find((s) => s.id === n.shot)?.title ?? n.shot;
    },
    [graph, shots],
  );

  // ---------- 图 / 列表(ADR-097);手机竖屏图只看不改,默认看列表(ADR-052,长按菜单在创作端壳层统一挂) ----------
  const [viewChoice, setViewChoice] = useState<"graph" | "list" | null>(initialView);
  const view = viewChoice ?? (formFactor === "phone" ? "list" : "graph");
  // 从列表切到图:打开时图藏着,默认视图没算上工具条的高度,第一次看到图时重算一次
  const graphShown = useRef(view === "graph");
  useEffect(() => {
    if (view !== "graph" || graphShown.current) return;
    graphShown.current = true;
    const t = requestAnimationFrame(() => (activeFilter === "all" ? resetView(0) : focusChapter(activeFilter)));
    return () => cancelAnimationFrame(t);
  }, [view, activeFilter, resetView, focusChapter]);
  const chips = useMemo(() => (chapters.length > 0 ? chapterChips(chapters, chapterAssign, chapterName) : []), [chapters, chapterAssign, chapterName]);
  const sections = useMemo(
    () => (graph && view === "list" ? listSections(sceneOrder(graph, data?.choiceLines, marks?.hops), chapters, chapterAssign, activeFilter, chapterName) : []),
    [graph, view, data?.choiceLines, marks, chapters, chapterAssign, activeFilter, chapterName],
  );
  // 小秘书的「当前」:这条剧情线、只看的章节、画布上选中的分镜(列表里没有选中这回事)
  const focusChapterLabel = activeFilter === "loose" ? "未分章" : chips.find((c) => c.id === activeFilter)?.label;
  useAssistantFocus(
    graph && {
      storyline: { id: activeLine, label: activeLineTitle },
      chapter: activeFilter !== "all" && focusChapterLabel ? { id: activeFilter, label: focusChapterLabel } : null,
      selected:
        view === "graph"
          ? nodes.flatMap((n): FocusItem[] => {
              const at = n.selected ? graph.nodes.find((x) => x.id === n.id) : undefined;
              if (!at) return [];
              return [at.kind === "start" ? { kind: "start", id: at.id, label: "开始" } : { kind: at.kind, id: at.shot, label: shotById.get(at.shot)?.title || at.shot }];
            })
          : [],
    },
  );
  const deleteNode = useCallback(
    (nid: string) => {
      setNodes((ns) => ns.filter((n) => n.id !== nid));
      onNodesDelete([{ id: nid } as Node]);
    },
    [onNodesDelete],
  );

  // 从路径表、试玩的问题清单跳来(?focus=节点):节点就位后选中并定位一次(须在提前返回之前,保持 hooks 顺序)
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (focusedOnce.current || !initialFocus || !nodes.some((n) => n.id === initialFocus)) return;
    focusedOnce.current = true;
    const nid = initialFocus;
    const t = setTimeout(() => {
      setNodes((ns) => ns.map((n) => (n.selected === (n.id === nid) ? n : { ...n, selected: n.id === nid })));
      fitViewRef.current?.({ nodes: [{ id: nid }], padding: 1.2, maxZoom: 1.1, duration: 320 });
      document.getElementById(`story-row-${nid}`)?.scrollIntoView({ block: "center" }); // 列表里滚到这一行
    }, 350);
    return () => clearTimeout(t);
  }, [initialFocus, nodes]);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  // 长卷舞台随作品主题渲染:作品数据到达前不渲染,避免先闪凌波再换色(规格 §6)
  // 作品详情失败时不阻塞编辑,舞台按凌波渲染
  if (isLoading || (!project && !projectFailed)) return <Loading />;
  if (isError || !data)
    return (
      <main className="admin-content">
        <p className="form-error">分支图加载失败，请返回列表重试</p>
      </main>
    );

  const usedShotIds = new Set(
    graph?.nodes
      .filter((n) => n.kind === "shot" || n.kind === "ending")
      .map((n) => (n as { shot: string }).shot) ?? [],
  );

  const theme = project?.theme ?? DEFAULT_THEME;
  const addItems: IslandMenuItem[] = [
    { key: "shot", label: "分镜", icon: "shot", note: "新的一幕，接在任意分镜后面", onSelect: () => setSidePanel("shot") },
    { key: "ending", label: "结局", icon: "ending", note: "剧情的终点", onSelect: () => setSidePanel("ending") },
  ];
  /** 当前线改名:替换航标岛里的当前层胶囊 */
  const lineRenameEditor = (
    <span className="isl-rename">
      <input
        autoFocus
        value={lineRename ?? ""}
        maxLength={200}
        placeholder="剧情线名称"
        aria-label="剧情线名称"
        onChange={(e) => setLineRename(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitLineRename();
          if (e.key === "Escape") setLineRename(null);
        }}
      />
      <IslandButton
        primary
        label={renameLine.isPending ? "…" : "保存"}
        disabled={renameLine.isPending || !lineRename?.trim()}
        onClick={commitLineRename}
      />
      <IslandButton label="取消" onClick={() => setLineRename(null)} />
    </span>
  );
  /** 窄画布:概览条与进度条收进右下角(圆按钮上方),不与左下的未接入、走不到提示抢底边 */
  const dockedBottom = stageSize !== null && stageSize.w < NARROW_STAGE;
  const focusNode = focusId ? graph?.nodes.find((n) => n.id === focusId) : undefined;
  const locate = (nid: string | null) => {
    if (!nid) {
      fitAll();
      return;
    }
    setNodes((ns) => ns.map((n) => (n.selected === (n.id === nid) ? n : { ...n, selected: n.id === nid })));
    fitViewRef.current?.({ nodes: [{ id: nid }], padding: 1.2, maxZoom: 1.1, duration: 320 });
  };

  const phone = formFactor === "phone";
  const viewSwitch = (
    <Tabs<"graph" | "list">
      className="story-mode"
      label="画布的看法"
      value={view}
      onChange={setViewChoice}
      items={[
        { value: "graph", label: "图", icon: <IslandIcon name="graph" size={16} />, title: "看分镜怎么连" },
        { value: "list", label: "列表", icon: <IslandIcon name="list" size={16} />, title: "一章一章往下看" },
      ]}
    />
  );
  const pickChapter = (filter: ChapterFilter) => {
    setChapterFilter(filter);
    // 打开了路线时别的章整个藏起来,选中的那一幕也藏了就收起检查器
    if (marks && filter !== "all" && focusId && (chapterAssign.get(focusId)?.id ?? "loose") !== filter)
      setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
    if (view === "graph") focusChapter(filter);
  };
  const chapterBar = chips.length > 0 && (
    <div className="isl chapter-chips" role="group" aria-label="只看本章">
      <span>只看本章</span>
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className={`chapter-chip${chip.id === "loose" ? " loose" : ""}${activeFilter === chip.id ? " active" : ""}`}
          aria-pressed={activeFilter === chip.id}
          onClick={() => pickChapter(chip.id)}
        >
          {chip.id !== "all" && <i aria-hidden="true" style={{ background: chip.color }} />}
          {chip.label}
        </button>
      ))}
    </div>
  );
  /** 编辑岛:图和列表共用,自动布局只有图里有 */
  const editIsland = (
    <Island className="isl-edit" role="toolbar" aria-label="编辑">
      <IslandMenu icon="plus" label="添加" ariaLabel="添加" collapsible items={addItems} />
      {view === "graph" && (
        <IslandMenu
          icon="layout"
          label="自动布局"
          ariaLabel="自动布局"
          collapsible
          items={[
            {
              key: "rows",
              label: "只整理上下",
              note: "每个分镜留在现在的列，只重排上下位置",
              onSelect: () => autoLayout("rows"),
            },
            {
              key: "all",
              label: "全部重排",
              note: "列与上下都按剧情顺序重排，手动挪过的列会被覆盖；点「保存」前可刷新放弃",
              onSelect: () => autoLayout("all"),
            },
          ]}
        />
      )}
      <IslandButton
        icon="chapter"
        label="章节"
        collapsible
        aria-label="章节"
        aria-pressed={sidePanel === "chapters"}
        title="作品的章节：各条线共用，在这里分章、写章节结算"
        onClick={() => setSidePanel(sidePanel === "chapters" ? null : "chapters")}
      />
      <IslandSep />
      {view === "list" && dirty && <IslandButton icon="undo" label="放弃" collapsible title="放弃还没保存的改动" onClick={discard} />}
      <SaveStatus
        dirty={dirty || layoutDirty}
        saving={saving}
        collapsible
        dirtyText={dirty && layoutDirty ? "结构与布局未保存" : dirty ? "结构未保存" : "布局未保存"}
        onSave={save}
      />
    </Island>
  );
  const goRoute = async (chapter?: string) => {
    if (!(await confirmNavigation())) return;
    vtRouter.push(`/create/projects/${id}/route?${new URLSearchParams({ storyline: activeLine, ...(chapter ? { chapter } : {}) })}`);
  };
  const bands = chapterBands(nodes, chapterAssign, chapters, SCROLL_BOX, marks && activeFilter !== "all" ? { x: 20, top: 72, bottom: 24 } : undefined, chapterName);
  const focusEnd = focusId ? marks?.ends.get(focusId) : undefined;
  // 航标岛:桌面浮在画布左上;手机竖屏收起后放进工作栏,代替标题(ADR-071)
  const stackNav = (compact: boolean) => (
    <CanvasStackNav
      compact={compact}
      variant={compact ? "inline" : "float"}
      titles={{ project: project?.title ?? "作品" }}
      actions={[
        { key: "rename", label: "重命名这条线", icon: "rename", onSelect: () => setLineRename(activeLineTitle) },
        { key: "backdrop", label: "画卷背景", icon: "image", onSelect: () => setSidePanel("backdrop") },
      ]}
      editor={lineRename === null ? undefined : lineRenameEditor}
      trailing={
        <>
        {graph && viewSwitch}
        <IslandButton
          className="isl-style"
          collapsible
          title="更换作品主题"
          aria-label={`样式：${theme.name}`}
          label={`样式 · ${theme.name}`}
          onClick={() => setStyleOpen(true)}
        >
          <span className="isl-swatches" aria-hidden>
            {[theme.palette.primary, theme.palette.exit, theme.palette.accent].map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
        </IslandButton>
        </>
      }
    />
  );
  return (
    <div className="graph-page scroll-mode">
      <div className="canvas-workspace-bar">
        {phone ? (
          <div className="canvas-bar-nav">{stackNav(true)}</div>
        ) : (
          <div className="canvas-bar-title">
            <span className="eyebrow">{project?.title ?? " "}</span>
            <strong>剧情</strong>
          </div>
        )}
        <StoryTabs projectId={id} value="canvas" storyline={activeLine} />
        <div className="canvas-bar-actions">
          <button
            className="graph-btn"
            type="button"
            onClick={() => void openHistory()}
          >
            历史版本
          </button>
        </div>
      </div>
      <div className="canvas-frame" {...islandFrameProps(theme)}>
      {/* 航标岛:必须在画布容器之外(DOM 与转场组都独立于 canvas-stage,
          否则画布收缩会带着球一起跑,ADR-017/071) */}
      {!phone && stackNav(false)}
      {phone && graph && (
        <div className="story-phone-bar">
          {chips.length > 0 ? (
            <Select<ChapterFilter>
              value={activeFilter}
              ariaLabel="只看哪一章"
              options={chips.map((c) => ({
                value: c.id,
                label:
                  c.id === "all" ? (
                    "全部章节"
                  ) : (
                    <span className="story-phone-chapter">
                      <i aria-hidden style={{ background: c.color }} />
                      {c.label}
                    </span>
                  ),
              }))}
              onChange={pickChapter}
            />
          ) : (
            <span />
          )}
          {viewSwitch}
        </div>
      )}
      {graph ? (
        <ScrollThemeScope
          theme={theme}
          className={`graph-canvas scroll-stage${view === "list" ? " list-view" : ""}${phone ? " phone" : ""}${activeFilter === "all" ? "" : " one-chapter"}${viewPending ? " view-pending" : ""}${stageSize && stageSize.w < NARROW_STAGE ? " stage-narrow" : ""}${stageSize && stageSize.w < COMPACT_STAGE ? " stage-compact" : ""}`}
        >
          <ReactFlowProvider>
            <ScrollBackdrop coverUrl={project?.coverUrl} />
            <FitViewBridge fitViewRef={fitViewRef} />
            <ViewportBridge actionsRef={viewRef} onSize={onStageSize} />
            <ScrollEditorContext.Provider value={scrollCtx}>
            <ReactFlow
              nodes={nodes}
              edges={flowEdges}
              nodeTypes={scrollNodeTypes}
              edgeTypes={scrollEdgeTypes}
              onNodesChange={onNodesChange}
              onNodeDragStop={onNodeDragStop}
              onConnect={onConnect}
              onPaneContextMenu={openPaneMenu}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                if (node.type === "shot" || node.type === "ending") {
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
              // 手机竖屏画布只看不改:结构改动走列表(ADR-052)
              nodesConnectable={formFactor !== "phone"}
              nodesDraggable={formFactor !== "phone"}
              deleteKeyCode={["Backspace", "Delete"]}
              // 默认视图由 resetView 设(长卷横向浏览,ADR-065);长卷「适应画布」需要时放宽最小缩放
              minZoom={minZoom}
            >
              <Panel position="top-right">
                <div className="graph-toolbar-col">
                  {view === "graph" && editIsland}
                  {renameLine.error && (
                    <span className="form-error">
                      {renameLine.error instanceof Error ? renameLine.error.message : "改名失败，请重试"}
                    </span>
                  )}
                  {focusNode && focusNode.kind !== "start" && sidePanel === null && (
                    <ScrollInspector
                      key={focusNode.id}
                      index={graph.nodes.filter((n) => n.kind === "shot").findIndex((n) => n.id === focusNode.id) + 1}
                      kind={focusNode.kind}
                      shot={shotById.get(focusNode.shot)}
                      status={scrollModel?.nodes.find((n) => n.id === focusNode.id)?.status}
                      exits={exitsOf(focusNode.id, graph, focusNode.shot, data.choiceLines ?? [], edgeKeys, nodeTitle, nodeOfShot, chapterTitle)}
                      cast={castOf(focusNode.shot)}
                      {...(marks && focusNode.kind === "shot"
                        ? {
                            chapterEnd: {
                              on: Boolean(focusEnd),
                              open: marks.open.has(focusNode.id),
                              goes: endOf(focusNode.id),
                              recap: Boolean(focusEnd?.chapter && chapters.find((c) => c.id === focusEnd.chapter)?.recap),
                              guarded: graph.edges.some((e) => e.from === focusNode.id && e.guard),
                              next: graph.nodes
                                .filter((n) => n.kind !== "start" && n.id !== focusNode.id && chapterAssign.get(n.id)?.id === chapterAssign.get(focusNode.id)?.id)
                                .map((n) => ({ value: n.id, label: nodeTitle(n.id) })),
                              onEnd: () => endHere(focusNode.id),
                              onCarryOn: (to) => onConnect({ source: focusNode.id, target: to, sourceHandle: null, targetHandle: null }),
                              onRoute: () => void goRoute(chapterAssign.get(focusNode.id)?.id),
                            },
                          }
                        : {})}
                      onOpen={() => {
                        const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(focusNode.id)}"]`);
                        openShotCanvas(focusNode.shot, el?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2, window.innerHeight / 2, 0, 0));
                      }}
                      onEdit={() => openEditShot(focusNode.shot)}
                      onEditExit={(key) => {
                        setEditEdge(key);
                        setSidePanel("edge");
                      }}
                      onClose={() => setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))}
                    />
                  )}
                </div>
              </Panel>
              <Panel position="top-left">
                {!phone && view === "graph" && chapterBar}
              </Panel>
              {chapters.length > 0 && (
                <ViewportPortal>
                  <div className="chapter-bands" aria-hidden="true">
                    {bands.map((b) => (
                      <div
                        key={b.id}
                        className={`chapter-band${activeFilter === "all" || activeFilter === b.id ? "" : marks ? " gone" : " dim"}`}
                        style={{ left: b.x, top: b.y, width: b.w, height: b.h, ["--band" as string]: b.color }}
                      >
                        <span>{b.label}</span>
                      </div>
                    ))}
                    {marks && <RouteReturn band={bands.find((b) => b.id === activeFilter)} />}
                  </div>
                </ViewportPortal>
              )}
                  {!dockedBottom && (
                    <Panel position="bottom-center">
                      <div className="scroll-bottom-center">
                        <ScrollOverview model={scrollModel} colorOf={overviewColor} docked={false} />
                        <ProgressBar progress={lineProgress(graph, shots, scrollModel)} />
                      </div>
                    </Panel>
                  )}
                  <Panel position="bottom-right">
                    <div className="scroll-corner">
                      {legendOpen && <Legend onClose={() => setLegendOpen(false)} />}
                      {dockedBottom && (
                        <div className="scroll-bottom-center docked">
                          <ScrollOverview model={scrollModel} colorOf={overviewColor} docked />
                          <ProgressBar progress={lineProgress(graph, shots, scrollModel)} />
                        </div>
                      )}
                      <ViewIsland
                        onFit={() => locate(null)}
                        onLocate={() => locate(focusId)}
                        legendOpen={legendOpen}
                        onLegend={() => setLegendOpen((o) => !o)}
                      />
                    </div>
                  </Panel>
                  <Panel position="bottom-left">
                    <div className="scroll-corner-left">
                      <OrphanPanel ids={scrollModel?.orphans ?? []} titleOf={nodeTitle} onLocate={locate} />
                      <ReachPanel
                        running={pathRun.state === "running"}
                        failed={pathRun.state === "failed" ? pathRun.error : null}
                        dirty={dirty}
                        truncated={reach?.truncated ?? false}
                        nodes={[...(reach?.nodes ?? [])]}
                        edgeCount={reach?.edges.size ?? 0}
                        titleOf={nodeTitle}
                        onLocate={locate}
                        pathsHref={`/create/projects/${id}/paths`}
                      />
                    </div>
                  </Panel>
            </ReactFlow>
            </ScrollEditorContext.Provider>
            {view === "graph" && graph.nodes.length <= 1 && sidePanel === null && (
              <div className="graph-first-shot">
                <h3>从第一个分镜开始</h3>
                <p>一个分镜是一小段剧情。加好以后会自动接在「开始」后面。</p>
                <button type="button" className="graph-btn primary" onClick={() => setSidePanel("shot")}>
                  添加第一个分镜
                </button>
              </div>
            )}
            {coarse && view === "graph" && (
              <TouchNodeBar
                nodes={nodes}
                nodeTitle={nodeTitle}
                onOpen={openShotCanvas}
                onEdit={openEditShot}
                onDelete={deleteNode}
                readOnly={formFactor === "phone"}
              />
            )}
            {view === "list" && (
              <div className="story-list-page">
                {!phone && (
                  <div className="story-list-top">
                    {editIsland}
                    {chapterBar}
                  </div>
                )}
                <StoryList
                  graph={graph}
                  sections={sections}
                  shots={shots}
                  choiceLines={data.choiceLines ?? []}
                  edgeKeys={edgeKeys}
                  marks={marks}
                  endOf={endOf}
                  unreached={reach?.nodes}
                  phone={phone}
                  titleOf={nodeTitle}
                  chapterOf={(nid) => chapterAssign.get(nid)?.id}
                  guardText={(guard) => conditionText(guard, entityName, chapters)}
                  onOpen={openShotCanvas}
                  onEdit={openEditShot}
                  onEditEdge={(key) => {
                    setEditEdge(key);
                    setSidePanel("edge");
                  }}
                  onConnect={(from, to) => onConnect({ source: from, target: to, sourceHandle: null, targetHandle: null })}
                  onEndHere={endHere}
                  onDelete={deleteNode}
                  onAdd={(chapter) => {
                    addInRef.current = { chapter };
                    setSidePanel("shot");
                  }}
                  onRoute={(chapter) => void goRoute(chapter)}
                />
                {phone && (
                  <div className="story-fab">
                    <button type="button" className="graph-btn primary" onClick={() => setSidePanel("shot")}>
                      <IslandIcon name="plus" size={18} />
                      加一幕
                    </button>
                  </div>
                )}
                {phone && dirty && (
                  <div className="story-savebar">
                    <span>有未保存的改动</span>
                    <button type="button" className="graph-btn" onClick={discard}>
                      放弃
                    </button>
                    <button type="button" className="graph-btn primary" disabled={saving} onClick={save}>
                      {saving ? "保存中…" : "保存"}
                    </button>
                  </div>
                )}
              </div>
            )}
            {ctxMenu && (
              <div
                className="graph-contextmenu"
                style={{ left: ctxMenu.x, top: ctxMenu.y }}
              >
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
              guardChanges={sidePanel !== "chapters"}
              title={
                sidePanel === "chapters"
                  ? `章节 · ${project?.title ?? ""}`
                  : sidePanel === "backdrop"
                  ? `画卷背景 · ${activeLineTitle}`
                  : sidePanel === "edge"
                  ? "编辑连线"
                  : sidePanel === "history"
                    ? "历史版本"
                    : sidePanel === "edit-shot"
                      ? "编辑分镜"
                      : sidePanel === "shot"
                        ? "添加分镜"
                        : "添加结局"
              }
              onClose={async () => {
                // 章节面板保存后仍开着,自己报告有没有没保存的改动
                if (sidePanel === "chapters" && !(await confirmDiscardChanges(chaptersDirtyRef.current))) return;
                splitRef.current = null;
                addInRef.current = null;
                setSidePanel(null);
              }}
            >
              {sidePanel === "chapters" && project && (
                <ChaptersPanel
                  projectId={id}
                  revision={project.revision}
                  chapters={chapters}
                  shots={shots}
                  loose={looseNodes(chapters, chapterAssign).map((nid) => ({ nodeId: nid, title: nodeTitle(nid) }))}
                  onLocate={(nid) => {
                    setChapterFilter("loose");
                    locate(nid);
                  }}
                  onSaved={() => void refreshShots()}
                  onDirty={setChaptersDirty}
                  variables={variables}
                  routed={marks !== null}
                />
              )}
              {sidePanel === "backdrop" && (
                <StorylineBackdropPanel
                  key={activeLine}
                  projectId={id}
                  slug={activeLine}
                  lineTitle={activeLineTitle}
                  backdrop={lines.find((l) => l.slug === activeLine)?.backdrop ?? null}
                />
              )}
              {sidePanel === "shot" && (
                <ShotControls
                  shots={shots}
                  usedShotIds={usedShotIds}
                  busy={creatingShot}
                  onPickShot={pickShot}
                  onCreateShot={createShot}
                />
              )}
              {sidePanel === "ending" && (
                <EndingControls busy={creatingEnding} onSubmit={createEnding} />
              )}
              {sidePanel === "history" && (
                <HistoryControls
                  loading={historyLoading}
                  items={history ?? []}
                  onRestore={restoreHistory}
                />
              )}
              {sidePanel === "edge" && panelEdge && (
                <EdgeEditPanel
                  fromTitle={nodeTitle(panelEdge.edge.from)}
                  toTitle={nodeTitle(panelEdge.edge.to)}
                  label={panelEdge.edge.label ?? ""}
                  guard={panelEdge.edge.guard}
                  variables={variables}
                  entityName={entityName}
                  chapters={chapters}
                  onPatch={(patch) => patchEdge(editEdge!, patch)}
                  onDelete={() => {
                    deleteEdgeKeys(new Set([editEdge!]));
                    setSidePanel(null);
                    setEditEdge(null);
                  }}
                  onClose={() => setSidePanel(null)}
                />
              )}
              {sidePanel === "edit-shot" &&
                editShot &&
                (() => {
                  const shot = shots.find((x) => x.id === editShot);
                  return shot ? (
                    <EditShotControls
                      shot={shot}
                      busy={editingShot}
                      chapters={chapters}
                      chapterName={chapterName}
                      onSave={saveShotEdit}
                    />
                  ) : null;
                })()}
            </SideSheet>
            {styleOpen && (
              <StylePanel
                projectId={id}
                current={project?.theme ?? null}
                coverUrl={project?.coverUrl}
                buildPreview={buildPreview}
                playerPreview={playerPreview}
                onApply={applyTheme}
                onClose={() => setStyleOpen(false)}
              />
            )}
            {saveError && (
              <div className="graph-error" role="alert">
                {saveError}
                {saveError.includes("其他会话") && (
                  <ConflictReview
                    local={graph}
                    load={() =>
                      api.creatorProjectGraph(id, activeLineRef.current)
                    }
                    onReload={(latest) => {
                      versionRef.current = latest.version;
                      lastSavedRef.current = structuredClone(latest.graph);
                      setGraph(structuredClone(latest.graph));
                      setShots(latest.shots);
                      setNodes(
                        latest.graph
                          ? toFlowNodes(
                              latest.graph,
                              latest.shots,
                              {},
                              nodeExtras(latest.graph),
                            )
                          : [],
                      );
                      setDirty(false);
                      setSaveError(null);
                    }}
                    onRebase={(latest) => {
                      versionRef.current = latest.version;
                      lastSavedRef.current = structuredClone(latest.graph);
                      setSaveError(null);
                    }}
                  />
                )}
                <button type="button" onClick={() => setSaveError(null)}>
                  ✕
                </button>
              </div>
            )}
          </ReactFlowProvider>
        </ScrollThemeScope>
      ) : (
        <div className="graph-canvas">
          <div className="graph-empty">
            <h3>还没有分支图</h3>
            <p className="hint">
              从开始点出发，用右上角的「添加」搭建剧情流。
            </p>
            <button
              type="button"
              className="graph-btn primary"
              onClick={startGraph}
            >
              开始搭建分支图
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

/**
 * 触屏选中节点后的操作条(ADR-052):代替双击下钻与右键编辑。
 * 删除与列表共用 deleteNode(同步移除画布节点与图中节点及其连线)。
 */
function TouchNodeBar({
  nodes,
  nodeTitle,
  onOpen,
  onEdit,
  onDelete,
  readOnly,
}: {
  nodes: Node[];
  nodeTitle: (nodeId: string) => string;
  onOpen: (shotId: string, rect: DOMRect) => void;
  onEdit: (shotId: string) => void;
  onDelete: (nodeId: string) => void;
  readOnly: boolean;
}) {
  const node = nodes.find((n) => n.selected && (n.type === "shot" || n.type === "ending"));
  const shotId = (node?.data as { shotId?: string } | undefined)?.shotId;
  if (!node || !shotId) return null;
  return (
    <div className="touch-node-bar" role="toolbar" aria-label={`已选中：${nodeTitle(node.id)}`}>
      <span>{nodeTitle(node.id)}</span>
      <button
        type="button"
        className="graph-btn primary"
        onClick={(e) => onOpen(shotId, e.currentTarget.getBoundingClientRect())}
      >
        打开分镜
      </button>
      <button type="button" className="graph-btn" onClick={() => onEdit(shotId)}>
        改名
      </button>
      {!readOnly && (
        <button type="button" className="graph-btn danger" onClick={() => onDelete(node.id)}>
          删除
        </button>
      )}
    </div>
  );
}
