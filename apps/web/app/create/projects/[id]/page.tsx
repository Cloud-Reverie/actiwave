"use client";
import { ScrollBackdrop, ScrollThemeScope } from "@actiwave/runtime-react/scroll";
import { DEFAULT_THEME } from "@actiwave/theme";
import { useUnsavedChanges } from "@/lib/unsaved-changes";
import Link from "next/link";

/**
 * 作品结构画布 · 页面编排(画布栈栈底,ADR-017;ADR-060 改版)。
 * 从左到右:根基(故事设定 / 画风 / 设定集)→ 作品 → 主角 → 剧情线,底部玩法变量条;卡片随作品主题。
 * 编辑模型与分支图画布一致:内存草稿(premise/stylePrompt/variables/title/synopsis)
 * + 顶栏手动「保存」(PATCH /projects/:id,validateVariables 前置)+ 右键「放弃」回滚。
 * 卡片位置是视图态:自动布局可算,手动拖动存 localStorage(不落库)。
 */
import {
  useCreatorCodex,
  useCreatorProject,
  useCreatorStorylines,
  useCreatorVariableUsage,
} from "@actiwave/api/react";
import type { CodexEntityInfo, StorylineSummary } from "@actiwave/api";
import { ConflictReview } from "@/components/conflict-review";
import { api } from "@actiwave/api/client";
import type { ProjectUpdateInput } from "@actiwave/api";
import {
  displayVar,
  MAIN_IMAGE_SLOT_ORDER,
  validateVariables,
  type VariableDecl,
} from "@actiwave/dsl";
import { useTransitionRouter } from "next-view-transitions";
import {
  Panel,
  ReactFlow,
  useReactFlow,
  type FitViewOptions,
  ReactFlowProvider,
  applyNodeChanges,
  type Edge,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import {
  HubControls,
  SelectionControls,
  TextControls,
  VarControls,
  VarsListControls,
} from "./canvas-panels";
import { nodeTypes, structureEdgeTypes, type VarChipView } from "./canvas-parts";
import { StageTitle } from "./graph/scroll-stage";
import {
  buildVarGroups,
  canvasPosKeyOf,
  loadLocalPositions,
  mergeLayout,
  positionsOf,
  projectCanvasEdges,
  projectCanvasLayout,
  saveLocalPositions,
  summarize,
  VARS_WIDTH,
  type LayoutMap,
  type VarGroupView,
  type VarRefView,
} from "./canvas-layout";

interface Draft {
  status: string;
  title: string;
  synopsis: string;
  premise: string;
  stylePrompt: string;
  variables: VariableDecl[];
}

/** 主角集展示行:候选行 join codex 实体后的渲染数据(内嵌主角集大卡;ADR-028 主角集改造) */
interface CastRowView {
  name: string;
  avatarUrl: string | null;
  lineSlug: string;
  /** 玩家在选角画面看到的介绍:行内 intro,缺省回落实体卡 profile(与 assemblePlayBundle 同优先级);卡面截断展示。
   *  绑定线名不展示——连线已表达(用户拍板 2026-09-13)。 */
  intro: string | null;
}

type FitViewAction = (opts?: FitViewOptions) => void;

/** 把 fitView 递给 Provider 外的页面层(整图入屏、定位作品卡) */
function FitViewBridge({ fitViewRef }: { fitViewRef: React.RefObject<FitViewAction | null> }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitViewRef.current = (opts) => void fitView(opts);
  }, [fitView, fitViewRef]);
  return null;
}

/** 整图入屏的留白:上方让出舞台标题与工具条,下方让出完整度条与圆形按钮 */
const FIT_PADDING = { top: "112px", bottom: "76px", x: "40px" } as const;

const TYPE_LABELS: Record<string, string> = { number: "数值", boolean: "开关", string: "文本" };

const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
};

function draftOf(p: {
  status: string;
  title: string;
  synopsis: string | null;
  premise: string;
  stylePrompt: string;
  variables: VariableDecl[];
}): Draft {
  return {
    status: p.status,
    title: p.title,
    synopsis: p.synopsis ?? "",
    premise: p.premise,
    stylePrompt: p.stylePrompt,
    variables: structuredClone(p.variables),
  };
}

function sameContent(a: Draft, b: Draft): boolean {
  return (
    a.status === b.status &&
    a.title === b.title &&
    a.synopsis === b.synopsis &&
    a.premise === b.premise &&
    a.stylePrompt === b.stylePrompt &&
    a.variables.length === b.variables.length &&
    a.variables.every(
      (v, i) => JSON.stringify(v) === JSON.stringify(b.variables[i]),
    )
  );
}

export default function ProjectCanvasPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project, isLoading, isError } = useCreatorProject(id);
  const { data: usageData } = useCreatorVariableUsage(id);
  const usage = useMemo<Record<string, number>>(
    () => usageData?.usage ?? {},
    [usageData],
  );
  const byLine = useMemo<Record<string, Record<string, number>>>(
    () => usageData?.byLine ?? {},
    [usageData],
  );
  const { data: storylinesView } = useCreatorStorylines(id);
  const lines = useMemo(
    () => storylinesView?.storylines ?? [],
    [storylinesView],
  );
  const { data: codexView } = useCreatorCodex(id);
  const codexEntities = useMemo(() => codexView?.entities ?? [], [codexView]);

  /** 主角集展示行(ADR-028 主角集改造):候选行 join codex 实体(头像特写/名),内嵌主角集大卡 */
  const castRows = useMemo<CastRowView[]>(() => {
    const sel = storylinesView?.selection;
    if (!sel) return [];
    return sel.candidates.map((c) => {
      const entity = codexEntities.find((e) => e.slug === c.character);
      const avatarUrl =
        entity?.media.slots.find(
          (s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot),
        )?.url ??
        entity?.media.slots.find((s) => s.url)?.url ??
        null;
      return {
        name: entity?.name ?? c.character,
        avatarUrl,
        lineSlug: c.storyline,
        intro:
          (c.intro?.trim() || entity?.profile?.trim() || "").slice(0, 300) ||
          null,
      };
    });
  }, [storylinesView, codexEntities, lines]);
  /** 边表用的行数据(行序→绑线;与 castRows 同序) */
  const castEdgeRows = useMemo(
    () => castRows.map((r, i) => ({ index: i, lineSlug: r.lineSlug })),
    [castRows],
  );
  const lineSlugs = useMemo(() => lines.map((l) => l.slug), [lines]);
  /** 每位主角绑定的线(布局按主角排行) */
  const castLines = useMemo(() => castRows.map((r) => r.lineSlug), [castRows]);
  /** 变量 → 引用它的线(带主角头像;变量卡第三行小卡数据源) */
  const varRefs = useMemo<Record<string, VarRefView[]>>(() => {
    const out: Record<string, VarRefView[]> = {};
    for (const [varId, per] of Object.entries(byLine)) {
      out[varId] = Object.entries(per).map(([slug, count]) => {
        const line = lines.find((l) => l.slug === slug);
        const row = castRows.find((r) => r.lineSlug === slug);
        return {
          lineSlug: slug,
          lineTitle: line?.title ?? slug,
          count,
          name: row?.name ?? line?.title ?? slug,
          avatarUrl: row?.avatarUrl ?? null,
        };
      });
    }
    return out;
  }, [byLine, castRows, lines]);

  // ---------- 状态 ----------
  const [draft, setDraft] = useState<Draft | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useUnsavedChanges(dirty);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 右侧滑入面板:"hub"|"premise"|"style"|"vars"|"var"|"codex" */
  const [sidePanel, setSidePanel] = useState<string | null>(null);
  /** 编辑中的变量复合锚 `${entity ?? ""}.${key}`(实体变量后 key 不再全局唯一);null=新建 */
  const [editVarKey, setEditVarKey] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  /** fitView 动作(经 FitViewBridge 从 store 递出;自动布局完成后整图入屏) */
  const fitViewRef = useRef<FitViewAction | null>(null);

  /** 最近一次保存(或首次加载)的草稿——「放弃」的回滚锚点 */
  const lastSavedRef = useRef<Draft | null>(null);
  const revisionRef = useRef(1);
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const initializedRef = useRef(false);
  const coverRef = useRef<string | null>(null);
  coverRef.current = project?.coverUrl ?? null;
  const codexCountRef = useRef({ characters: 0, scenes: 0 });
  codexCountRef.current = {
    characters: codexEntities.filter((e) => e.type === "character").length,
    scenes: codexEntities.filter((e) => e.type === "scene").length,
  };
  const posKey = canvasPosKeyOf(id);
  const posKeyRef = useRef(posKey);
  posKeyRef.current = posKey;

  // ---------- 初始加载:草稿 + 节点(自动布局为基,localStorage 覆盖) ----------
  useEffect(() => {
    if (!project || initializedRef.current) return;
    initializedRef.current = true;
    revisionRef.current = project.revision;
    const d = draftOf(project);
    lastSavedRef.current = structuredClone(d);
    setDraft(d);
    const groups = buildVarGroups(d.variables, varRefs, usage);
    const base = projectCanvasLayout(castLines, lineSlugs);
    setNodes(
      buildNodes(
        d,
        lines,
        castRows,
        groups,
        coverRef.current,
        codexCountRef.current,
        callbacksRef.current,
        mergeLayout(base, loadLocalPositions(posKeyRef.current)),
      ),
    );
    setDirty(false);
    setSaveError(null);
    // usage/主角集/剧情线异步后到:数据就绪后由下方同步 effect 重建
  }, [project]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 回调(稳定引用,注入节点 data) ----------
  const openPanel = useCallback((panel: string) => setSidePanel(panel), []);
  const openVarEdit = useCallback((varId: string | null) => {
    setEditVarKey(varId);
    setSidePanel("var");
  }, []);
  /** 变量卡点引用小卡 → 定位到该主角的剧情线卡(单节点聚焦) */
  const focusStoryline = useCallback((slug: string) => {
    fitViewRef.current?.({
      nodes: [{ id: `line:${slug}` }],
      padding: 3,
      duration: 400,
      maxZoom: 1,
    });
  }, []);
  const vtRouter = useTransitionRouter();

  /** 双击入口卡 → 方向感知转场下钻(设定集/剧情线;新画布自卡片扩散,本画布收进「作」球)。
   *  剧情线可带 slug 直达该线(主角链 storyline 卡下钻)。 */
  const openSubCanvas = useCallback(
    (branch: "graph" | "codex", rect: DOMRect, storyline?: string) => {
      if (dirty) {
        setSaveError("有未保存的修改,请先「保存」或「放弃」再进入下级画布");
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
      const qs = storyline ? `?storyline=${encodeURIComponent(storyline)}` : "";
      vtRouter.push(`/create/projects/${id}/${branch}${qs}`);
    },
    [dirty, id, vtRouter],
  );

  const callbacksRef = useRef({
    openPanel,
    openVarEdit,
    openSubCanvas,
    focusStoryline,
  });
  callbacksRef.current = {
    openPanel,
    openVarEdit,
    openSubCanvas,
    focusStoryline,
  };

  // ---------- 草稿/usage/主角集/剧情线变更 → 同步节点(保留现有位置;新卡落自动位) ----------
  const chainFitRef = useRef(false);
  useEffect(() => {
    if (!draft) return;
    setNodes((prev) => {
      const cur = positionsOf(prev);
      const groups = buildVarGroups(draft.variables, varRefs, usage);
      const base = projectCanvasLayout(castLines, lineSlugs);
      return buildNodes(
        draft,
        lines,
        castRows,
        groups,
        coverRef.current,
        codexCountRef.current,
        callbacksRef.current,
        mergeLayout(base, cur),
      );
    });
    // 主角链(行卡/线卡)query 异步后到时首挂载 fitView 已过时——链路就位后重框一次
    if (!chainFitRef.current && castRows.length + lines.length > 0) {
      chainFitRef.current = true;
      requestAnimationFrame(() =>
        fitViewRef.current?.({ padding: FIT_PADDING, duration: 300 }),
      );
    }
  }, [draft, usage, lines, castRows, varRefs, lineSlugs, castLines, codexEntities.length, project?.coverUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 面板提交(写画布草稿;顶栏「保存」才落库) ----------
  const commitPremise = useCallback((text: string) => {
    setDraft((d) => (d ? { ...d, premise: text } : d));
    setSidePanel(null);
  }, []);
  const commitStyle = useCallback((text: string) => {
    setDraft((d) => (d ? { ...d, stylePrompt: text } : d));
    setSidePanel(null);
  }, []);
  const commitHub = useCallback((title: string, synopsis: string) => {
    setDraft((d) => (d ? { ...d, title, synopsis } : d));
    setSidePanel(null);
  }, []);
  const varIdOf = (v: VariableDecl) => `${v.entity ?? ""}.${v.key}`;
  const editingVar = useMemo(
    () => draft?.variables.find((v) => varIdOf(v) === editVarKey) ?? null,
    [draft, editVarKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** 编辑按打开时的旧复合锚(editVarKey)定位替换——改名/改类型都更新原声明;无锚即追加
   *  (新建实体变量提交的是全主角多行) */
  const commitVar = useCallback(
    (decls: VariableDecl[]) => {
      setDraft((d) => {
        if (!d) return d;
        const head = decls[0];
        if (!head) return d;
        const i = editVarKey
          ? d.variables.findIndex(
              (v) => `${v.entity ?? ""}.${v.key}` === editVarKey,
            )
          : -1;
        const variables =
          i >= 0
            ? d.variables.map((v, j) => (j === i ? head : v))
            : [...d.variables, ...decls];
        return { ...d, variables };
      });
      setSidePanel(null);
      setEditVarKey(null);
    },
    [editVarKey],
  );
  /** 编辑态切换归属主角:目标主角尚无同名声明时,按当前声明配置补一行草稿(顶栏保存落库) */
  const selectVarOwner = useCallback(
    (slug: string) => {
      const src = editingVar;
      if (!src || !slug) return;
      const targetId = `${slug}.${src.key}`;
      setDraft((d) => {
        if (!d) return d;
        if (d.variables.some((v) => `${v.entity ?? ""}.${v.key}` === targetId))
          return d;
        return {
          ...d,
          variables: [
            ...d.variables,
            { ...structuredClone(src), entity: slug },
          ],
        };
      });
      setEditVarKey(targetId);
    },
    [editingVar],
  );
  const deleteVar = useCallback(
    (varId: string) => {
      const src = draft?.variables.find(
        (v) => `${v.entity ?? ""}.${v.key}` === varId,
      );
      if (!draft || !src) return;
      // 实体变量删除=整组(全主角同名声明);全局删单行。引用合计按 displayVar 键统计
      const targets = src.entity
        ? draft.variables.filter((v) => v.key === src.key && v.entity)
        : draft.variables.filter((v) => `${v.entity ?? ""}.${v.key}` === varId);
      const total = targets.reduce(
        (sum, v) => sum + (usage[displayVar(v.entity, v.key)] ?? 0),
        0,
      );
      if (total > 0) {
        setSaveError(`变量 "${src.key}" 被 ${total} 处守卫/效果引用,不能删除`);
        return;
      }
      const ids = new Set(targets.map((v) => `${v.entity ?? ""}.${v.key}`));
      setDraft((d) =>
        d
          ? {
              ...d,
              variables: d.variables.filter(
                (v) => !ids.has(`${v.entity ?? ""}.${v.key}`),
              ),
            }
          : d,
      );
      setSidePanel(null);
      setEditVarKey(null);
    },
    [draft, usage],
  );

  // ---------- 节点拖动:自由定位,停手即写 localStorage ----------
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);
  const onNodeDragStop = useCallback(() => {
    saveLocalPositions(posKeyRef.current, positionsOf(nodesRef.current));
  }, []);

  /** 自动布局:rAF 插值回自动位(与分支图画布同一手感),完成后整图入屏 */
  const autoLayout = useCallback(() => {
    const d = draft;
    if (!d) return;
    const to = projectCanvasLayout(castLines, lineSlugs);
    const startMap = new Map(
      nodesRef.current.map((n) => [n.id, { ...n.position }]),
    );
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
          const target = to[n.id];
          if (!from || !target) return n;
          return {
            ...n,
            position: {
              x: from.x + (target.x - from.x) * e,
              y: from.y + (target.y - from.y) * e,
            },
          };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else {
        saveLocalPositions(posKeyRef.current, to);
        fitViewRef.current?.({ padding: FIT_PADDING, duration: 300 });
      }
    };
    requestAnimationFrame(step);
  }, [draft, castLines, lineSlugs]);

  // ---------- 保存 / 放弃 ----------
  const contentDirty =
    draft && lastSavedRef.current
      ? !sameContent(draft, lastSavedRef.current)
      : false;

  const save = useCallback(async () => {
    const d = draft;
    if (!d || contentDirty === false) return;
    const issues = validateVariables(d.variables);
    if (issues.length > 0) {
      setSaveError(issues.map((i) => `${i.at}: ${i.message}`).join("; "));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const saved = lastSavedRef.current!;
      const patch: ProjectUpdateInput = {
        baseRevision: revisionRef.current,
        premise: d.premise,
        stylePrompt: d.stylePrompt,
        variables: d.variables,
      };
      if (d.title !== saved.title) patch.title = d.title;
      if (d.synopsis !== saved.synopsis) patch.synopsis = d.synopsis || null;
      const res = await api.creatorUpdateProject(id, patch);
      revisionRef.current = res.revision;
      const next = draftOf(res);
      lastSavedRef.current = structuredClone(next);
      setDraft(next);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败,请重试");
    } finally {
      setSaving(false);
    }
  }, [draft, contentDirty, id]);

  const discard = useCallback(() => {
    const origin = lastSavedRef.current;
    if (!origin) return;
    setDraft(structuredClone(origin));
    setSaveError(null);
    // 位置也回自动位?位置是视图态,放弃只回滚内容——布局保留用户习惯
  }, []);

  // ---------- 边(结构固定;不可拖连/删除) ----------
  const edges = useMemo<Edge[]>(() => {
    if (!draft) return [];
    return projectCanvasEdges(castEdgeRows, lineSlugs);
  }, [draft, castEdgeRows, lineSlugs]);

  const [addOpen, setAddOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !project)
    return (
      <main className="admin-content">
        <p className="form-error">作品不存在(或不属于你)</p>
      </main>
    );

  const theme = project.theme ?? DEFAULT_THEME;
  const playDraft = () => {
    if (dirty) {
      setSaveError("有未保存的修改,请先「保存」或「放弃」再试玩");
      return;
    }
    vtRouter.push(`/create/projects/${id}/play`);
  };
  const linesWithShots = lines.filter((l) => l.shotCount > 0).length;
  const milestones: [string, boolean][] = draft
    ? [
        ["故事设定", draft.premise.trim().length > 0],
        ["画风", draft.stylePrompt.trim().length > 0],
        [`设定集 ${codexEntities.length}`, codexEntities.length > 0],
        [`主角 ${castRows.length}`, castRows.length > 0],
        [`剧情线 ${linesWithShots}/${lines.length}`, lines.length > 0 && linesWithShots === lines.length],
      ]
    : [];
  const percent = milestones.length ? Math.round((milestones.filter(([, ok]) => ok).length / milestones.length) * 100) : 0;

  return (
    <div className="graph-page realm-hub">
      <div className="canvas-workspace-bar">
        <div>
          <span className="eyebrow">STORY ARCHITECTURE</span>
          <strong>{draft?.title ?? project.title}</strong>
        </div>
        <div className="canvas-bar-actions">
          {/* 回上一级(作品列表 → 作品概览 → 作品结构);未保存修改由全局链接守卫确认 */}
          <Link className="graph-btn" href={`/create/projects/${id}/overview`}>
            ← 作品概览
          </Link>
          <div className="structure-add">
            <button
              type="button"
              className="graph-btn"
              aria-haspopup="menu"
              aria-expanded={addOpen}
              onClick={() => setAddOpen((o) => !o)}
            >
              ＋ 添加
            </button>
            {addOpen && (
              <div className="structure-add-menu" role="menu" onMouseLeave={() => setAddOpen(false)}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddOpen(false);
                    openVarEdit(null);
                  }}
                >
                  玩法变量
                  <small>信任、线索、选择的后果</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddOpen(false);
                    openPanel("selection");
                  }}
                >
                  主角与剧情线
                  <small>开局可选的视角</small>
                </button>
              </div>
            )}
          </div>
          <button type="button" className="graph-btn primary" onClick={playDraft}>
            ▶ 试玩草稿
          </button>
        </div>
      </div>
      {/* 画布栈悬浮球:必须在画布容器之外(转场组独立于 canvas-stage,ADR-017) */}
      <CanvasStackNav titles={{ project: draft?.title ?? project.title }} />
      {/* 作品主题全量档(ADR-053):没有主题按凌波渲染,与剧情长卷一致 */}
      <ScrollThemeScope theme={project.theme} className="graph-canvas scroll-stage structure-stage">
        <ReactFlowProvider>
          <ScrollBackdrop coverUrl={project.coverUrl} />
          <FitViewBridge fitViewRef={fitViewRef} />
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={structureEdgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(event, node) => {
              const activate = (node.data as { onActivate?: (rect: DOMRect) => void }).onActivate;
              if (!activate) return;
              const el = (event.target as Element).closest(".react-flow__node");
              activate(el?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2, window.innerHeight / 2, 0, 0));
            }}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              setCtxMenu({
                x: Math.min(event.clientX, window.innerWidth - 190),
                y: Math.min(event.clientY, window.innerHeight - 100),
              });
            }}
            nodesConnectable={false}
            edgesFocusable={false}
            deleteKeyCode={null}
            minZoom={0.2}
            maxZoom={1.6}
            fitView
            fitViewOptions={{ padding: FIT_PADDING }}
          >
            <Panel position="top-left">
              <StageTitle
                title={draft?.title ?? project.title}
                label="作品结构"
                themeName={theme.name}
                swatches={[theme.palette.primary, theme.palette.exit, theme.palette.accent]}
                onStyle={() => {
                  if (dirty) {
                    setSaveError("有未保存的修改,请先「保存」或「放弃」再换样式");
                    return;
                  }
                  vtRouter.push(`/create/projects/${id}/graph?style=1`);
                }}
              />
            </Panel>
            <Panel position="top-right">
              <div className="graph-toolbar">
                <button type="button" className="graph-btn" onClick={() => fitViewRef.current?.({ padding: FIT_PADDING, duration: 320 })}>
                  适应画布
                </button>
                <button type="button" className="graph-btn" onClick={autoLayout}>
                  自动布局
                </button>
                <button
                  type="button"
                  className={`graph-btn primary save one-line${contentDirty ? " attention" : ""}`}
                  disabled={!contentDirty || saving}
                  onClick={save}
                >
                  <span className="save-main">{saving ? "保存中…" : "保存"}</span>
                  <span className="save-sub">{saving ? "…" : contentDirty ? "有改动" : "已保存"}</span>
                </button>
              </div>
            </Panel>
            <Panel position="bottom-center">
              <div className="scroll-progress" role="group" aria-label="作品结构完整度">
                <span className="scroll-progress-label">
                  结构完整度 <strong>{percent}%</strong>
                </span>
                <span className="scroll-progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${percent}%` }} />
                </span>
                {milestones.map(([text, done]) => (
                  <span key={text} className={`scroll-milestone${done ? " done" : ""}`}>
                    <span aria-hidden>{done ? "✓" : "○"}</span>
                    {text}
                  </span>
                ))}
              </div>
            </Panel>
            <Panel position="bottom-right">
              <div className="scroll-corner">
                {helpOpen && (
                  <div className="scroll-legend structure-help" role="dialog" aria-label="作品结构说明">
                    <header>
                      <strong>怎么用</strong>
                      <button type="button" onClick={() => setHelpOpen(false)} aria-label="关闭说明">
                        ✕
                      </button>
                    </header>
                    <ul>
                      <li>从左往右读:根基 → 作品 → 主角 → 剧情线,玩法变量在最下方。</li>
                      <li>单击卡片编辑;单击剧情线或设定集进入下一层画布。</li>
                      <li>拖动卡片自由摆放,位置只记在这台设备上;「自动布局」恢复默认位置。</li>
                      <li>虚线表示还没有主角绑定的剧情线。</li>
                      <li>右键空白处可以放弃未保存的修改。</li>
                    </ul>
                  </div>
                )}
                <div className="scroll-round-buttons">
                  <button
                    type="button"
                    className={`scroll-round${helpOpen ? " active" : ""}`}
                    aria-pressed={helpOpen}
                    onClick={() => setHelpOpen((o) => !o)}
                    title="使用说明"
                  >
                    <svg viewBox="0 0 20 20" aria-hidden>
                      <circle cx="10" cy="10" r="7.5" />
                      <path d="M10,9v5M10,6.2v.1" />
                    </svg>
                    <span>说明</span>
                  </button>
                  <button
                    type="button"
                    className="scroll-round"
                    onClick={() => fitViewRef.current?.({ nodes: [{ id: "hub" }], padding: 1.2, maxZoom: 1.1, duration: 320 })}
                    title="把作品卡移到视口中央"
                  >
                    <svg viewBox="0 0 20 20" aria-hidden>
                      <circle cx="10" cy="10" r="5" />
                      <path d="M10,1.5v4M10,14.5v4M1.5,10h4M14.5,10h4" />
                    </svg>
                    <span>定位</span>
                  </button>
                  <button type="button" className="scroll-round primary" onClick={playDraft} title="试玩草稿(未保存的修改需先保存)">
                    <svg viewBox="0 0 20 20" aria-hidden>
                      <path d="M7,5l8,5l-8,5z" />
                    </svg>
                    <span>试玩</span>
                  </button>
                </div>
              </div>
            </Panel>
          </ReactFlow>
          {saveError && (
            <div className="graph-error" role="alert">
              {saveError}
              {saveError.includes("其他会话") && (
                <ConflictReview
                  local={draft}
                  load={() => api.creatorProject(id)}
                  onReload={(latest) => {
                    revisionRef.current = latest.revision;
                    const d = draftOf(latest);
                    setDraft(d);
                    lastSavedRef.current = structuredClone(d);
                    setSaveError(null);
                  }}
                  onRebase={(latest) => {
                    revisionRef.current = latest.revision;
                    lastSavedRef.current = draftOf(latest);
                    setSaveError(null);
                  }}
                />
              )}
              <button type="button" onClick={() => setSaveError(null)}>
                ✕
              </button>
            </div>
          )}
          {ctxMenu && (
            <div
              className="graph-contextmenu"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
            >
              <button
                type="button"
                disabled={!contentDirty}
                onClick={() => {
                  discard();
                  setCtxMenu(null);
                }}
              >
                ↩ 放弃未保存的编辑
              </button>
            </div>
          )}
          <SideSheet
            open={sidePanel !== null}
            title={
              sidePanel === "hub"
                ? "作品信息"
                : sidePanel === "premise"
                  ? "故事设定"
                  : sidePanel === "style"
                    ? "画风"
                    : sidePanel === "vars"
                      ? "变量管理"
                      : sidePanel === "var"
                        ? editVarKey
                          ? `编辑变量 ${editVarKey.replace(/^\./, "")}` // 全局变量复合锚带前导点,展示去掉
                          : "添加变量"
                        : sidePanel === "selection"
                          ? "主角集(开局选角)"
                          : "设定集"
            }
            onClose={() => setSidePanel(null)}
          >
            {sidePanel === "hub" && draft && (
              <HubControls
                title={draft.title}
                synopsis={draft.synopsis}
                busy={saving}
                onCommit={commitHub}
              />
            )}
            {sidePanel === "premise" && draft && (
              <TextControls
                label="世界设定/时代/基调/禁忌——生成与改写剧情时注入的最顶层上下文。"
                value={draft.premise}
                max={20000}
                busy={saving}
                onCommit={commitPremise}
              />
            )}
            {sidePanel === "style" && draft && (
              <TextControls
                label="全局画风锚点——跨镜头画风一致的根。"
                value={draft.stylePrompt}
                max={2000}
                rows={6}
                busy={saving}
                onCommit={commitStyle}
              />
            )}
            {sidePanel === "vars" && draft && (
              <VarsListControls
                groups={buildVarGroups(draft.variables, varRefs, usage)}
                onEdit={(varId) => openVarEdit(varId)}
                onAdd={() => openVarEdit(null)}
              />
            )}
            {sidePanel === "var" && draft && (
              <VarControls
                key={editVarKey ?? "new"}
                existingKeys={draft.variables.map(
                  (v) => `${v.entity ?? ""}.${v.key}`,
                )}
                deleteUsage={
                  editingVar
                    ? (buildVarGroups(draft.variables, varRefs, usage).find(
                        (g) => g.firstDeclId === editVarKey,
                      )?.usageTotal ??
                      usage[displayVar(editingVar.entity, editingVar.key)] ??
                      0)
                    : 0
                }
                decl={editingVar}
                entities={codexEntities}
                onCommit={commitVar}
                onDelete={deleteVar}
                onSelectOwner={selectVarOwner}
              />
            )}
            {sidePanel === "selection" && (
              <SelectionControls id={id} lines={lines} />
            )}
          </SideSheet>
        </ReactFlowProvider>
      </ScrollThemeScope>
    </div>
  );
}

/** 节点集合构建(ADR-060):根基三卡 + 作品 + 主角(每位一张;没有主角时一张占位卡)+ 剧情线 + 变量条 */
function buildNodes(
  d: Draft,
  lines: StorylineSummary[],
  castRows: CastRowView[],
  varGroups: VarGroupView[],
  coverUrl: string | null,
  codexCount: { characters: number; scenes: number },
  cbs: {
    openPanel: (p: string) => void;
    openVarEdit: (k: string | null) => void;
    openSubCanvas: (branch: "graph" | "codex", rect: DOMRect, storyline?: string) => void;
    focusStoryline: (slug: string) => void;
  },
  pos: LayoutMap,
): Node[] {
  const at = (id: string) => pos[id] ?? { x: 0, y: 0 };
  const lineTitle = new Map(lines.map((l) => [l.slug, l.title]));
  const nodes: Node[] = [
    {
      id: "hub",
      type: "hub",
      position: at("hub"),
      data: {
        title: d.title,
        status: STATUS_LABELS[d.status] ?? d.status,
        coverUrl,
        onActivate: () => cbs.openPanel("hub"),
      },
    },
    {
      id: "premise",
      type: "root",
      position: at("premise"),
      data: {
        title: "故事设定",
        text: summarize(d.premise, 70),
        empty: "还没写。世界、时代、基调与禁忌,生成剧情时都会参考",
        hint: "故事设定:单击编辑",
        onActivate: () => cbs.openPanel("premise"),
      },
    },
    {
      id: "style",
      type: "root",
      position: at("style"),
      data: {
        title: "画风",
        text: summarize(d.stylePrompt, 70),
        empty: "还没定。全片画面风格的锚点",
        hint: "画风:单击编辑",
        onActivate: () => cbs.openPanel("style"),
      },
    },
    {
      id: "codex",
      type: "root",
      position: at("codex"),
      data: {
        title: "设定集",
        text:
          codexCount.characters + codexCount.scenes > 0
            ? `角色 ${codexCount.characters} · 场景 ${codexCount.scenes} · 单击进入设定集`
            : "",
        empty: "还没有角色和场景。单击进入设定集",
        hint: "设定集:单击进入",
        onActivate: (rect: DOMRect) => cbs.openSubCanvas("codex", rect),
      },
    },
  ];
  if (castRows.length === 0) {
    nodes.push({
      id: "selection",
      type: "castPlaceholder",
      position: at("selection"),
      data: { lineCount: lines.length, onActivate: () => cbs.openPanel("selection") },
    });
  }
  castRows.forEach((r, i) => {
    nodes.push({
      id: `cast:${i}`,
      type: "cast",
      position: at(`cast:${i}`),
      data: { name: r.name, avatarUrl: r.avatarUrl, intro: r.intro, onActivate: () => cbs.openPanel("selection") },
    });
  });
  for (const line of lines) {
    nodes.push({
      id: `line:${line.slug}`,
      type: "storyline",
      position: at(`line:${line.slug}`),
      data: {
        title: line.title,
        shots: line.shotCount,
        endings: line.endingCount ?? 0,
        thumbUrl: line.thumbUrl ?? null,
        onActivate: (rect: DOMRect) => cbs.openSubCanvas("graph", rect, line.slug),
      },
    });
  }
  const chips: VarChipView[] = varGroups.map((g) => ({
    id: g.id,
    key: g.displayKey,
    type: TYPE_LABELS[g.type] ?? g.type,
    entity: g.isEntity,
    entityCount: g.entityCount,
    lines: g.refs.map((r) => lineTitle.get(r.lineSlug) ?? r.lineTitle),
    declId: g.firstDeclId,
  }));
  nodes.push({
    id: "vars",
    type: "vars",
    position: at("vars"),
    draggable: false,
    selectable: false,
    data: {
      width: VARS_WIDTH,
      chips,
      onList: () => cbs.openPanel("vars"),
      onEdit: (declId: string | null) => cbs.openVarEdit(declId),
    },
  });
  return nodes.map((n) => ({ ...n, deletable: false }));
}
