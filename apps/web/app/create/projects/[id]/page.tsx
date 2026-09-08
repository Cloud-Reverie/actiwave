"use client";

/**
 * 作品画布 · 页面编排(画布栈栈底,ADR-017)。
 * 中心作品卡 + premise/style/vars/codex/graph 五卫星 + 变量子卡,全部连向作品卡。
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
import { api } from "@actiwave/api/client";
import type { ProjectUpdateInput } from "@actiwave/api";
import { displayVar, MAIN_IMAGE_SLOT_ORDER, validateVariables, type VariableDecl } from "@actiwave/dsl";
import { useTransitionRouter } from "next-view-transitions";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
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
import { PublishModal } from "./publish-modal";
import { edgeTypes, nodeTypes } from "./canvas-parts";
import { FitViewBridge, type FitViewAction } from "./graph/flow-parts";
import {
  canvasPosKeyOf,
  loadLocalPositions,
  mergeLayout,
  positionsOf,
  projectCanvasEdges,
  projectCanvasLayout,
  saveLocalPositions,
  summarize,
  type LayoutMap,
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
  lineTitle: string | null;
}

/** 变量卡引用小卡:引用该变量的剧情线(主角头像/名兜底线名) */
interface VarRefView {
  lineSlug: string;
  lineTitle: string;
  count: number;
  name: string;
  avatarUrl: string | null;
}

/** 变量卡分组(ADR-028 变量卡合卡):全局变量一张卡,同名实体变量合成一张组卡;
 *  全局与实体同名时仍是两张卡(语义不同),组卡引用小卡按线合并(count 相加)。 */
interface VarGroupView {
  /** 节点 id / 布局锚:var:g:{key} | var:e:{key} */
  id: string;
  displayKey: string;
  isEntity: boolean;
  entityCount: number;
  type: string;
  /** 各声明初值去重;不同值以 / 连接 */
  initialText: string;
  /** 全部声明为 number 且 min/max 一致才显示 */
  range: string | null;
  refs: VarRefView[];
  /** 单声明 → 复合锚(双击直达编辑);多声明 → null(双击开变量列表) */
  editTarget: string | null;
}

function buildVarGroups(variables: VariableDecl[], varRefs: Record<string, VarRefView[]>): VarGroupView[] {
  const map = new Map<string, VariableDecl[]>();
  for (const v of variables) {
    const gk = v.entity ? `e:${v.key}` : `g:${v.key}`;
    const bucket = map.get(gk);
    if (bucket) bucket.push(v);
    else map.set(gk, [v]);
  }
  const out: VarGroupView[] = [];
  for (const [gk, decls] of map) {
    const isEntity = gk.startsWith("e:");
    // refs 组内合并:同线 count 相加,保持首见顺序
    const merged = new Map<string, VarRefView>();
    for (const dcl of decls) {
      for (const r of varRefs[displayVar(dcl.entity, dcl.key)] ?? []) {
        const ex = merged.get(r.lineSlug);
        merged.set(r.lineSlug, ex ? { ...r, count: ex.count + r.count } : { ...r });
      }
    }
    // 初值去重;number 范围仅当全部声明一致才展示
    const v0 = decls[0];
    if (!v0) continue;
    const initials = [...new Set(decls.map((v) => String(v.initial)))];
    let range: string | null = null;
    if (decls.every((v) => v.type === "number")) {
      const bounds = decls.map((v) => `${v.min ?? ""}|${v.max ?? ""}`);
      if (new Set(bounds).size === 1 && (v0.min !== undefined || v0.max !== undefined)) {
        range = `${v0.min ?? "-∞"} ~ ${v0.max ?? "∞"}`;
      }
    }
    out.push({
      id: `var:${gk}`,
      displayKey: v0.key,
      isEntity,
      entityCount: isEntity ? decls.length : 1,
      type: v0.type,
      initialText: initials.join("/"),
      range,
      refs: [...merged.values()],
      editTarget: decls.length === 1 ? `${v0.entity ?? ""}.${v0.key}` : null,
    });
  }
  return out;
}

const STATUS_LABELS: Record<string, string> = { draft: "草稿", published: "已发布" };

function draftOf(p: { status: string; title: string; synopsis: string | null; premise: string; stylePrompt: string; variables: VariableDecl[] }): Draft {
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
    a.variables.every((v, i) => JSON.stringify(v) === JSON.stringify(b.variables[i]))
  );
}

export default function ProjectCanvasPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project, isLoading, isError } = useCreatorProject(id);
  const { data: usageData } = useCreatorVariableUsage(id);
  const usage = useMemo<Record<string, number>>(() => usageData?.usage ?? {}, [usageData]);
  const byLine = useMemo<Record<string, Record<string, number>>>(() => usageData?.byLine ?? {}, [usageData]);
  const { data: storylinesView } = useCreatorStorylines(id);
  const lines = useMemo(() => storylinesView?.storylines ?? [], [storylinesView]);
  const { data: codexView } = useCreatorCodex(id);
  const codexEntities = useMemo(() => codexView?.entities ?? [], [codexView]);

  /** 主角集展示行(ADR-028 主角集改造):候选行 join codex 实体(头像特写/名),内嵌主角集大卡 */
  const castRows = useMemo<CastRowView[]>(() => {
    const sel = storylinesView?.selection;
    if (!sel) return [];
    return sel.candidates.map((c) => {
      const entity = codexEntities.find((e) => e.slug === c.character);
      const avatarUrl =
        entity?.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))?.url ??
        entity?.media.slots.find((s) => s.url)?.url ??
        null;
      return {
        name: entity?.name ?? c.character,
        avatarUrl,
        lineSlug: c.storyline,
        lineTitle: lines.find((l) => l.slug === c.storyline)?.title ?? null,
      };
    });
  }, [storylinesView, codexEntities, lines]);
  /** 边表用的行数据(行序→绑线;与 castRows 同序) */
  const castEdgeRows = useMemo(
    () => castRows.map((r, i) => ({ index: i, lineSlug: r.lineSlug })),
    [castRows],
  );
  const lineSlugs = useMemo(() => lines.map((l) => l.slug), [lines]);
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
  const [publishOpen, setPublishOpen] = useState(false);

  // ---------- 状态 ----------
  const [draft, setDraft] = useState<Draft | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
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
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const initializedRef = useRef(false);
  const posKey = canvasPosKeyOf(id);
  const posKeyRef = useRef(posKey);
  posKeyRef.current = posKey;

  // ---------- 初始加载:草稿 + 节点(自动布局为基,localStorage 覆盖) ----------
  useEffect(() => {
    if (!project || initializedRef.current) return;
    initializedRef.current = true;
    const d = draftOf(project);
    lastSavedRef.current = structuredClone(d);
    setDraft(d);
    const groups = buildVarGroups(d.variables, varRefs);
    const base = projectCanvasLayout(groups.map((g) => g.id), lineSlugs);
    setNodes(buildNodes(d, usage, lines, castRows, groups, base, callbacksRef.current, mergeLayout(base, loadLocalPositions(posKeyRef.current))));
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
    fitViewRef.current?.({ nodes: [{ id: `line:${slug}` }], padding: 3, duration: 400, maxZoom: 1 });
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

  const callbacksRef = useRef({ openPanel, openVarEdit, openSubCanvas, focusStoryline });
  callbacksRef.current = { openPanel, openVarEdit, openSubCanvas, focusStoryline };

  // ---------- 草稿/usage/主角集/剧情线变更 → 同步节点(保留现有位置;新卡落自动位) ----------
  const chainFitRef = useRef(false);
  useEffect(() => {
    if (!draft) return;
    setNodes((prev) => {
      const cur = positionsOf(prev);
      const groups = buildVarGroups(draft.variables, varRefs);
      const base = projectCanvasLayout(groups.map((g) => g.id), lineSlugs);
      return buildNodes(draft, usage, lines, castRows, groups, base, callbacksRef.current, mergeLayout(base, cur));
    });
    // 主角链(行卡/线卡)query 异步后到时首挂载 fitView 已过时——链路就位后重框一次
    if (!chainFitRef.current && castRows.length + lines.length > 0) {
      chainFitRef.current = true;
      requestAnimationFrame(() => fitViewRef.current?.({ padding: 0.2, duration: 300 }));
    }
  }, [draft, usage, lines, castRows, varRefs, lineSlugs]); // eslint-disable-line react-hooks/exhaustive-deps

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
  /** 编辑按打开时的旧复合锚(editVarKey)定位替换——改名/改类型都更新原声明;无锚即新增 */
  const commitVar = useCallback(
    (decl: VariableDecl) => {
      setDraft((d) => {
        if (!d) return d;
        const i = editVarKey
          ? d.variables.findIndex((v) => `${v.entity ?? ""}.${v.key}` === editVarKey)
          : -1;
        const variables =
          i >= 0 ? d.variables.map((v, j) => (j === i ? decl : v)) : [...d.variables, decl];
        return { ...d, variables };
      });
      setSidePanel(null);
      setEditVarKey(null);
    },
    [editVarKey],
  );
  const deleteVar = useCallback(
    (varId: string) => {
      const used = usage[varId] ?? 0;
      if (used > 0) {
        setSaveError(`变量 "${varId}" 被 ${used} 处守卫/效果引用,不能删除`);
        return;
      }
      setDraft((d) => (d ? { ...d, variables: d.variables.filter((v) => `${v.entity ?? ""}.${v.key}` !== varId) } : d));
      setSidePanel(null);
      setEditVarKey(null);
    },
    [usage],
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
    const to = projectCanvasLayout(
      buildVarGroups(d.variables, varRefs).map((g) => g.id),
      lineSlugs,
    );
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
          const target = to[n.id];
          if (!from || !target) return n;
          return { ...n, position: { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e } };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else {
        saveLocalPositions(posKeyRef.current, to);
        fitViewRef.current?.({ padding: 0.2, duration: 300 });
      }
    };
    requestAnimationFrame(step);
  }, [draft, castRows, lineSlugs, varRefs]);

  // ---------- 保存 / 放弃 ----------
  const contentDirty = draft && lastSavedRef.current ? !sameContent(draft, lastSavedRef.current) : false;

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
        premise: d.premise,
        stylePrompt: d.stylePrompt,
        variables: d.variables,
      };
      if (d.title !== saved.title) patch.title = d.title;
      if (d.synopsis !== saved.synopsis) patch.synopsis = d.synopsis || null;
      const res = await api.creatorUpdateProject(id, patch);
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
    void nodes; // 出发点方位随节点位置重算
    return projectCanvasEdges(
      buildVarGroups(draft.variables, varRefs).map((g) => g.id),
      positionsOf(nodes),
      castEdgeRows,
      lineSlugs,
    ).map((e) => ({ ...e, type: "flow", deletable: false, focusable: false }));
  }, [draft, nodes, castEdgeRows, lineSlugs, varRefs]);

  const varIdOf = (v: VariableDecl) => `${v.entity ?? ""}.${v.key}`;
  const editingVar = useMemo(
    () => draft?.variables.find((v) => varIdOf(v) === editVarKey) ?? null,
    [draft, editVarKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !project)
    return (
      <main className="admin-content">
        <p className="form-error">作品不存在(或不属于你)</p>
      </main>
    );

  return (
    <div className="graph-page">
      {/* 画布栈悬浮球:必须在画布容器之外(转场组独立于 canvas-stage,ADR-017) */}
      <CanvasStackNav titles={{ project: draft?.title ?? project.title }} />
      <div className="graph-canvas">
        <ReactFlowProvider>
          <FitViewBridge fitViewRef={fitViewRef} />
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              setCtxMenu({ x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 100) });
            }}
            nodesConnectable={false}
            edgesFocusable={false}
            deleteKeyCode={null}
            minZoom={0.2}
            fitView
          >
            <Panel position="top-right">
              <div className="graph-toolbar">
                <button
                  type="button"
                  className="graph-btn"
                  title="试玩当前内容(未保存的修改需先保存)"
                  onClick={() => {
                    if (dirty) {
                      setSaveError("有未保存的修改,请先「保存」或「放弃」再试玩");
                      return;
                    }
                    vtRouter.push(`/create/projects/${id}/play`);
                  }}
                >
                  ▶ 试玩
                </button>
                <button
                  type="button"
                  className="graph-btn"
                  title="发布到消费端(校验→版本快照)"
                  onClick={() => {
                    if (dirty) {
                      setSaveError("有未保存的修改,请先「保存」或「放弃」再发布");
                      return;
                    }
                    setPublishOpen(true);
                  }}
                >
                  {project.status === "published" ? "发布新版本" : "发布"}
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
                  <span className="save-sub">{saving ? "…" : contentDirty ? "❌ 内容" : "✅ 内容"}</span>
                </button>
              </div>
            </Panel>
            <Panel position="bottom-center">
              <span className="graph-hint">
                双击卡片编辑 · 双击「剧情流」进入分支图画布 · 拖动卡片自由布局 · 右键画布:放弃未保存的修改
              </span>
            </Panel>
            <Background gap={24} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
          {saveError && (
            <div className="graph-error" role="alert">
              {saveError}
              <button type="button" onClick={() => setSaveError(null)}>
                ✕
              </button>
            </div>
          )}
          {ctxMenu && (
            <div className="graph-contextmenu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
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
                  ? "叙事根 premise"
                  : sidePanel === "style"
                    ? "画风 style"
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
                variables={draft.variables}
                usage={usage}
                onEdit={(key) => openVarEdit(key)}
                onAdd={() => openVarEdit(null)}
              />
            )}
            {sidePanel === "var" && draft && (
              <VarControls
                key={editVarKey ?? "new"}
                existingKeys={draft.variables.map((v) => `${v.entity ?? ""}.${v.key}`)}
                usage={usage}
                decl={editingVar}
                siblings={
                  editingVar
                    ? draft.variables.filter(
                        (v) => v.key === editingVar.key && Boolean(v.entity) === Boolean(editingVar.entity),
                      )
                    : []
                }
                entities={codexEntities}
                onCommit={commitVar}
                onDelete={deleteVar}
                onSelectSibling={(varId) => setEditVarKey(varId)}
              />
            )}
            {sidePanel === "selection" && <SelectionControls id={id} lines={lines} />}
          </SideSheet>
          <PublishModal open={publishOpen} onClose={() => setPublishOpen(false)} id={id} project={project} />
        </ReactFlowProvider>
      </div>
    </div>
  );
}

/** 节点集合构建:固定卡 + 主角链(主角集卡→角色行卡×N→剧情线卡×N) + 变量子卡 */
function buildNodes(
  d: Draft,
  usage: Record<string, number>,
  lines: StorylineSummary[],
  castRows: CastRowView[],
  varGroups: VarGroupView[],
  _base: LayoutMap,
  cbs: {
    openPanel: (p: string) => void;
    openVarEdit: (k: string | null) => void;
    openSubCanvas: (branch: "graph" | "codex", rect: DOMRect, storyline?: string) => void;
    focusStoryline: (slug: string) => void;
  },
  pos: LayoutMap,
): Node[] {
  const at = (id: string) => pos[id] ?? { x: 0, y: 0 };
  const hasSelection = castRows.length > 0;
  const nodes: Node[] = [
    {
      id: "hub",
      type: "hub",
      position: at("hub"),
      draggable: true,
      data: {
        title: d.title,
        status: STATUS_LABELS[d.status] ?? d.status,
        onEdit: () => cbs.openPanel("hub"),
      },
    },
    {
      id: "premise",
      type: "info",
      position: at("premise"),
      data: {
        title: "叙事根",
        text: summarize(d.premise),
        empty: "尚未撰写——点击填写世界设定",
        onEdit: () => cbs.openPanel("premise"),
      },
    },
    {
      id: "style",
      type: "info",
      position: at("style"),
      data: {
        title: "画风",
        text: summarize(d.stylePrompt, 48),
        empty: "尚未设定——点击填写画风锚点",
        onEdit: () => cbs.openPanel("style"),
      },
    },
    {
      id: "codex",
      type: "entry",
      position: at("codex"),
      data: {
        icon: "📖",
        title: "设定集",
        subtitle: "角色 / 场景实体卡",
        onOpen: (rect: DOMRect) => cbs.openSubCanvas("codex", rect),
      },
    },
    {
      id: "selection",
      type: "cast",
      position: at("selection"),
      data: {
        subtitle: hasSelection ? `${castRows.length} 位可选主角` : "开局选视角",
        rows: castRows.map((r) => ({ name: r.name, avatarUrl: r.avatarUrl, lineTitle: r.lineTitle })),
        emptyHint:
          lines.length >= 2 ? `${lines.length} 条剧情线 · 点击配置主角` : "多线后启用 · 点击查看",
        onEdit: () => cbs.openPanel("selection"),
      },
    },
    {
      id: "vars",
      type: "vars",
      position: at("vars"),
      data: {
        count: d.variables.length,
        onEdit: () => cbs.openPanel("vars"),
      },
    },
  ];
  for (const line of lines) {
    nodes.push({
      id: `line:${line.slug}`,
      type: "storyline",
      position: at(`line:${line.slug}`),
      data: {
        title: line.title,
        shotHint: "双击进入分支图",
        onOpen: (rect: DOMRect) => cbs.openSubCanvas("graph", rect, line.slug),
      },
    });
  }
  for (const g of varGroups) {
    void usage; // 删除拦截计数在面板层按声明取用;卡面展示走组内合并 refs
    nodes.push({
      id: g.id,
      type: "var",
      position: at(g.id),
      data: {
        varKey: g.displayKey,
        isEntity: g.isEntity,
        entityCount: g.entityCount,
        type: g.type,
        initial: g.initialText,
        range: g.range,
        refs: g.refs,
        onFocusLine: (slug: string) => cbs.focusStoryline(slug),
        // 单声明直达该声明编辑;同名实体组开变量列表逐个编辑
        onEdit: () => (g.editTarget ? cbs.openVarEdit(g.editTarget) : cbs.openPanel("vars")),
      },
    });
  }
  return nodes.map((n) => ({ ...n, deletable: false }));
}
