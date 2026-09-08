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
import type { StorylineSummary } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import type { ProjectUpdateInput } from "@actiwave/api";
import { displayVar, validateVariables, type VariableDecl } from "@actiwave/dsl";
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
import { FitViewBridge } from "./graph/flow-parts";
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
  const { data: storylinesView } = useCreatorStorylines(id);
  // useMemo 必须有:query 未就绪时 ?? [] 每渲染新引用,会把下游 setNodes effect 拖进无限循环
  const lines = useMemo(() => storylinesView?.storylines ?? [], [storylinesView]);
  const { data: codexData } = useCreatorCodex(id);
  const entities = codexData?.entities ?? [];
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
  const fitViewRef = useRef<((opts?: { padding?: number; duration?: number }) => void) | null>(null);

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
    const varIds = d.variables.map((v) => `${v.entity ?? ""}.${v.key}`);
    const base = projectCanvasLayout(varIds);
    setNodes(buildNodes(d, usage, lines, base, callbacksRef.current, mergeLayout(base, loadLocalPositions(posKeyRef.current))));
    setDirty(false);
    setSaveError(null);
    // usage 异步后到:节点徽标等 usage 数据就绪后同步一次
  }, [project, usage]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 回调(稳定引用,注入节点 data) ----------
  const openPanel = useCallback((panel: string) => setSidePanel(panel), []);
  const openVarEdit = useCallback((varId: string | null) => {
    setEditVarKey(varId);
    setSidePanel("var");
  }, []);
  const vtRouter = useTransitionRouter();

  /** 双击入口卡 → 方向感知转场下钻(剧情流/设定集;新画布自卡片扩散,本画布收进「作」球) */
  const openSubCanvas = useCallback(
    (branch: "graph" | "codex", rect: DOMRect) => {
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
      vtRouter.push(`/create/projects/${id}/${branch}`);
    },
    [dirty, id, vtRouter],
  );

  const callbacksRef = useRef({ openPanel, openVarEdit, openSubCanvas });
  callbacksRef.current = { openPanel, openVarEdit, openSubCanvas };

  // ---------- 草稿变更 → 同步节点(保留现有位置;新变量落自动位) ----------
  useEffect(() => {
    if (!draft) return;
    setNodes((prev) => {
      const cur = positionsOf(prev);
      const varIds = draft.variables.map((v) => `${v.entity ?? ""}.${v.key}`);
      const base = projectCanvasLayout(varIds);
      return buildNodes(draft, usage, lines, base, callbacksRef.current, mergeLayout(base, cur));
    });
  }, [draft, usage, lines]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const commitVar = useCallback((decl: VariableDecl) => {
    const varId = `${decl.entity ?? ""}.${decl.key}`;
    setDraft((d) => {
      if (!d) return d;
      const i = d.variables.findIndex((v) => `${v.entity ?? ""}.${v.key}` === varId);
      const variables =
        i >= 0
          ? d.variables.map((v) => (`${v.entity ?? ""}.${v.key}` === varId ? decl : v))
          : [...d.variables, decl];
      return { ...d, variables };
    });
    setSidePanel(null);
    setEditVarKey(null);
  }, []);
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
    const to = projectCanvasLayout(d.variables.map((v) => `${v.entity ?? ""}.${v.key}`));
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
  }, [draft]);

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
      draft.variables.map((v) => `${v.entity ?? ""}.${v.key}`),
      positionsOf(nodes),
    ).map((e) => ({ ...e, type: "flow", deletable: false, focusable: false }));
  }, [draft, nodes]);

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
                          ? `编辑变量 ${editVarKey}`
                          : "添加变量"
                        : sidePanel === "selection"
                          ? "选角卡(开局选角)"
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
                existingKeys={draft.variables.map((v) => `${v.entity ?? ""}.${v.key}`)}
                usage={usage}
                decl={editingVar}
                entities={entities}
                onCommit={commitVar}
                onDelete={deleteVar}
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

/** 节点集合构建:固定六卡 + 变量子卡;data 注入回调与显示字段 */
function buildNodes(
  d: Draft,
  usage: Record<string, number>,
  lines: StorylineSummary[],
  _base: LayoutMap,
  cbs: {
    openPanel: (p: string) => void;
    openVarEdit: (k: string | null) => void;
    openSubCanvas: (branch: "graph" | "codex", rect: DOMRect) => void;
  },
  pos: LayoutMap,
): Node[] {
  const at = (id: string) => pos[id] ?? { x: 0, y: 0 };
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
      type: "entry",
      position: at("selection"),
      data: {
        icon: "🎭",
        title: "选角卡",
        subtitle: lines.length >= 2 ? "开局选角 · 点击编辑" : "多线后启用 · 点击查看",
        onOpen: () => cbs.openPanel("selection"),
      },
    },
    {
      id: "graph",
      type: "entry",
      position: at("graph"),
      data: {
        icon: "🧭",
        title: "剧情流",
        subtitle: lines.length >= 2 ? `${lines.length} 条剧情线` : "分支图画布",
        onOpen: (rect: DOMRect) => cbs.openSubCanvas("graph", rect),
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
  for (const v of d.variables) {
    nodes.push({
      id: `var:${v.entity ?? ""}.${v.key}`,
      type: "var",
      position: at(`var:${v.entity ?? ""}.${v.key}`),
      data: {
        varKey: displayVar(v.entity, v.key),
        type: v.type,
        initial: typeof v.initial === "boolean" ? String(v.initial) : String(v.initial),
        usage: usage[displayVar(v.entity, v.key)] ?? 0,
        onEdit: () => cbs.openVarEdit(`${v.entity ?? ""}.${v.key}`),
      },
    });
  }
  return nodes.map((n) => ({ ...n, deletable: false }));
}
