"use client";

/**
 * 设定集画布 · 页面编排(画布栈第二层,/codex,与剧情流平级)。
 * 中心设定集卡 + 人物/场景/物品实体卡,全部连向中心;流光边与全站统一。
 * 实体卡是独立资源(逐行 CRUD):双击 SideSheet 编辑,提交即 PATCH,无需画布草稿;
 * 位置视图态(环形自动布局 + localStorage 拖动缓存),右键画布添加实体卡。
 */
import { useCreatorCodex, useCreatorCodexCreate, useCreatorCodexUpdate, useCreatorImageset, creatorProjectsQueryRoot } from "@actiwave/api/react";
import Link from "next/link";
import { VISUAL_SLOT_TEMPLATES, MAIN_IMAGE_SLOT_ORDER } from "@actiwave/dsl";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { Background, Controls, MiniMap, Panel, ReactFlow, ReactFlowProvider, applyNodeChanges, type Edge, type Node, type NodeChange } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { edgeTypes } from "../canvas-parts";
import { FitViewBridge } from "../graph/flow-parts";
import { codexNodeTypes, codexTypeLabel, entityHandleOf } from "./codex-parts";

interface LayoutMap {
  [id: string]: { x: number; y: number };
}

// v2:分区布局语义与 v1(环形)不兼容,升版本让旧缓存自然作废
const codexPosKeyOf = (projectId: string) => `actiwave.codex-canvas:v2:${projectId}`;

function loadLocalPositions(key: string): LayoutMap {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "{}") as LayoutMap;
  } catch {
    return {};
  }
}

function saveLocalPositions(key: string, pos: LayoutMap): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(pos));
  } catch {
    // 视图态缓存,静默放弃
  }
}

/**
 * 分区自动布局(用户定义):场景排上方、人物排下方、物品排左边、其它排右边;
 * 同区卡横向/纵向等距居中排开。key 与节点 id 对齐(ent:{slug})。
 */
const ROW_GAP = 300; // 上/下区距中心的纵向距离
const COL_GAP = 470; // 左/右区距中心的横向距离
function codexLayout(entities: Array<{ slug: string; type: string }>): LayoutMap {
  const pos: LayoutMap = { hub: { x: 0, y: 0 } };
  const row = (items: Array<{ slug: string }>, cx: number, cy: number, vertical: boolean) => {
    const n = items.length;
    items.forEach((it, i) => {
      const off = (i - (n - 1) / 2) * 280;
      pos[`ent:${it.slug}`] = vertical
        ? { x: cx, y: Math.round(cy + off) }
        : { x: Math.round(cx + off), y: cy };
    });
  };
  const byType = (t: string) => entities.filter((e) => e.type === t);
  row(byType("scene"), 0, -ROW_GAP, false); // 上方横排
  row(byType("character"), 0, ROW_GAP, false); // 下方横排
  row(byType("item"), -COL_GAP, 0, true); // 左侧竖排
  row(byType("custom"), COL_GAP, 0, true); // 右侧竖排
  return pos;
}

export default function CodexCanvasPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data, isLoading, isError } = useCreatorCodex(id);
  const createEntity = useCreatorCodexCreate();
  const updateEntity = useCreatorCodexUpdate();
  const entities = data?.entities ?? [];

  const [nodes, setNodes] = useState<Node[]>([]);
  const [sidePanel, setSidePanel] = useState<"edit" | "create" | null>(null);
  const [editSlug, setEditSlug] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const initializedRef = useRef(false);
  const posKey = codexPosKeyOf(id);
  const posKeyRef = useRef(posKey);
  posKeyRef.current = posKey;
  const fitViewRef = useRef<((opts?: { padding?: number; duration?: number }) => void) | null>(null);

  const openEdit = useCallback((slug: string) => {
    setEditSlug(slug);
    setPanelError(null);
    setSidePanel("edit");
  }, []);
  const openCreate = useCallback(() => {
    setEditSlug(null);
    setPanelError(null);
    setSidePanel("create");
  }, []);
  const cbsRef = useRef({ openEdit });
  cbsRef.current = { openEdit };

  // ---------- 数据 → 节点(位置:环形布局为基,localStorage 覆盖) ----------
  useEffect(() => {
    if (!data) return;
    const saved = loadLocalPositions(posKeyRef.current);
    const base = codexLayout(entities);
    const posOf = (key: string, i: number) =>
      saved[key] ?? base[key] ?? { x: i * 260, y: 300 };
    setNodes([
      {
        id: "hub",
        type: "codexCenter",
        position: saved.hub ?? base.hub!,
        deletable: false,
        data: { count: entities.length, onEdit: openCreate },
      },
      ...entities.map((e, i) => ({
        id: `ent:${e.slug}`,
        type: "entity",
        position: posOf(`ent:${e.slug}`, i),
        deletable: false,
        data: {
          type: e.type,
          name: e.name,
          profile: e.profile.length > 72 ? `${e.profile.slice(0, 72)}…` : e.profile,
          images: e.media.images,
          audio: e.media.audio,
          // 主图(ADR-021):按展示优先级取第一个命中槽位(portrait > 全身 > 定场 > 本体)
          mainImage: e.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))?.url ?? e.media.slots.find((s) => s.url)?.url ?? null,
          slotLabels: e.media.slots.map((s) => s.slot),
          onEdit: () => cbsRef.current.openEdit(e.slug),
        },
      })),
    ]);
  }, [data, entities, openEdit]);

  // ---------- 拖动与自动布局 ----------
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);
  const onNodeDragStop = useCallback(() => {
    const pos = Object.fromEntries(nodesRef.current.map((n) => [n.id, { x: n.position.x, y: n.position.y }]));
    saveLocalPositions(posKeyRef.current, pos);
  }, []);
  const autoLayout = useCallback(() => {
    const to = codexLayout(entities);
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
  }, [entities]);

  // ---------- 边:实体卡连向中心(流光;方位随相对位置) ----------
  const edges = useMemo<Edge[]>(() => {
    void nodes;
    const marker = { type: "arrowclosed" as const, color: "#64748b" };
    return entities.map((e) => {
      const h = entityHandleOf(e.type);
      const targetHandle =
        e.type === "scene" ? "in-t" : e.type === "character" ? "in-b" : e.type === "item" ? "in-l" : "in-r";
      return {
        id: `ent:${e.slug}->hub`,
        type: "flow",
        source: `ent:${e.slug}`,
        target: "hub",
        sourceHandle: h.id,
        targetHandle,
        style: { stroke: "#94a3b8", strokeWidth: 2 },
        markerEnd: marker,
        deletable: false,
        focusable: false,
      } satisfies Edge;
    });
  }, [entities, nodes]);

  const editingEntity = useMemo(() => entities.find((e) => e.slug === editSlug) ?? null, [entities, editSlug]);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError)
    return (
      <main className="admin-content">
        <p className="form-error">设定集加载失败,请返回重试</p>
      </main>
    );

  return (
    <div className="graph-page">
      {/* 画布栈悬浮球:必须在画布容器之外(ADR-017) */}
      <CanvasStackNav />
      <div className="graph-canvas">
        <ReactFlowProvider>
          <FitViewBridge fitViewRef={fitViewRef} />
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={codexNodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              setCtxMenu({ x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 100) });
            }}
            nodesConnectable={false}
            deleteKeyCode={null}
            minZoom={0.2}
            fitView
          >
            <Panel position="top-right">
              <div className="graph-toolbar">
                <button type="button" className="graph-btn" onClick={autoLayout}>
                  自动布局
                </button>
              </div>
            </Panel>
            <Panel position="bottom-center">
              <span className="graph-hint">
                双击实体卡编辑 · 双击中心卡添加实体卡 · 右键画布:添加实体卡 · 拖动卡片自由布局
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
                  openCreate();
                  setCtxMenu(null);
                }}
              >
                ➕ 添加实体卡
              </button>
            </div>
          )}
          <SideSheet
            open={sidePanel !== null}
            title={sidePanel === "create" ? "添加实体卡" : "编辑实体卡"}
            onClose={() => setSidePanel(null)}
          >
            {sidePanel === "create" && (
              <EntityControls
                projectId={id}
                allowType
                busy={createEntity.isPending}
                error={panelError}
                onSubmit={async (input) => {
                  try {
                    await createEntity.mutateAsync({ id, ...input });
                    setSidePanel(null);
                  } catch (err) {
                    setPanelError(err instanceof Error ? err.message : "创建失败,请重试");
                  }
                }}
              />
            )}
            {sidePanel === "edit" && editingEntity && (
              <EntityControls
                key={editingEntity.slug}
                projectId={id}
                initial={editingEntity}
                busy={updateEntity.isPending}
                error={panelError}
                onSubmit={async (input) => {
                  try {
                    await updateEntity.mutateAsync({ id, slug: editingEntity.slug, name: input.name, profile: input.profile });
                    setSidePanel(null);
                  } catch (err) {
                    setPanelError(err instanceof Error ? err.message : "保存失败,请重试");
                  }
                }}
              />
            )}
          </SideSheet>
        </ReactFlowProvider>
      </div>
    </div>
  );
}

/** 实体卡表单:新建可选类型;编辑态带 AI 触点(简介扩写 SSE / 立绘生成预览)。
 *  AI 产出一律先进表单草稿(可改再存),不直接落库——AI 是副驾不是自动驾驶。
 *  生图 prompt 由 server 端 imageset skill 渲染(ADR-020 配置,admin 可改);前端只选槽位。 */
function EntityControls({
  projectId,
  initial,
  allowType,
  busy,
  error,
  onSubmit,
}: {
  projectId: string;
  initial?: { slug: string; type: string; name: string; profile: string };
  allowType?: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (input: { type: "character" | "scene" | "item" | "custom"; name: string; profile: string }) => void;
}) {
  const [type, setType] = useState<string>(initial?.type ?? "character");
  const [name, setName] = useState(initial?.name ?? "");
  const [profile, setProfile] = useState(initial?.profile ?? "");
  // 生成槽位(ADR-021 类型模板):默认取该类型第一个模板槽,已挂资产的同名槽重生成=覆盖
  const slotTemplates = VISUAL_SLOT_TEMPLATES[(type as keyof typeof VISUAL_SLOT_TEMPLATES) ?? "custom"] ?? VISUAL_SLOT_TEMPLATES.custom;
  const [slot, setSlot] = useState<string>(slotTemplates[0]!.slot);
  // AI 简介扩写:SSE 增量进 textarea(可改再存)
  const [expanding, setExpanding] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // AI 立绘:generate → 轮询 → ready 预览 → adopt
  const [image, setImage] = useState<{ assetId: string; status: string; url: string | null } | null>(null);
  const queryClient = useQueryClient();
  // 设定集图组(imageset skill):单槽位重生成 + 全套生成(任务队列页查看/采纳)
  const imageset = useCreatorImageset();
  const [imagesetBusy, setImagesetBusy] = useState(false);
  const [imagesetNotice, setImagesetNotice] = useState<string | null>(null);

  const generateImagesetAll = async () => {
    if (!initial?.slug) return;
    setAiError(null);
    setImagesetNotice(null);
    setImagesetBusy(true);
    try {
      const res = await imageset.mutateAsync({ id: projectId, entitySlug: initial.slug });
      setImagesetNotice(`已发起 ${res.tasks.length} 个生成任务(在任务队列查看进度,完成后可采纳挂卡)`);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "生成发起失败");
    } finally {
      setImagesetBusy(false);
    }
  };

  const expandProfile = async () => {
    setExpanding(true);
    setAiError(null);
    setProfile("");
    try {
      for await (const ev of api.runSkillStream(projectId, "codex.profile.expand", {
        name,
        type,
        profile: initial?.profile ?? "",
      })) {
        if (ev.type === "delta") setProfile((p) => p + ev.text);
        if (ev.type === "error") setAiError(ev.message);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "AI 扩写失败");
    } finally {
      setExpanding(false);
    }
  };

  const generatePortrait = async () => {
    setAiError(null);
    try {
      // 编辑态恒有 slug:走 imageset skill(server 用 skill 配置渲染 prompt,类型模板+槽位构图)
      const res = await imageset.mutateAsync({ id: projectId, entitySlug: initial!.slug, slots: [slot] });
      const started = res.tasks[0];
      if (!started) throw new Error("任务发起失败");
      setImage({ assetId: started.id, status: "pending", url: null });
      // 轮询(最多 60s;MVP 轮询,agent 队列版不变此接口)
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const st = await api.creatorGetAsset(projectId, started.id);
        setImage({ assetId: started.id, status: st.status, url: st.url });
        if (st.status === "ready" || st.status === "failed") break;
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "立绘生成失败");
      setImage(null);
    }
  };

  const adoptPortrait = async () => {
    if (!image) return;
    setAiError(null);
    try {
      const res = await api.creatorAdoptAsset(projectId, image.assetId);
      setImage({ ...image, url: res.url, status: "adopted" });
      // 采纳已回填实体卡槽位(server),刷新画布让卡上缩略图立即可见
      await queryClient.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "采纳失败");
    }
  };

  return (
    <>
      {initial && (
        <p className="graph-panel-hint dim">
          slug:{initial.slug}(分镜/beat 引用它,不可改)
        </p>
      )}
      {allowType && (
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="character">角色 character</option>
          <option value="scene">场景 scene</option>
          <option value="item">物品 item</option>
          <option value="custom">自定义 custom</option>
        </select>
      )}
      <input value={name} maxLength={100} placeholder="资产名称" onChange={(e) => setName(e.target.value)} />
      <textarea
        className="graph-panel-textarea"
        rows={10}
        maxLength={20000}
        placeholder="profile——人设/性格/口吻,或场景氛围;生成台词与画面时注入"
        value={profile}
        onChange={(e) => setProfile(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn"
          disabled={expanding || allowType || !name.trim()}
          title={allowType ? "先创建实体卡后再用 AI 扩写" : "AI 生成简介草稿,可改再存"}
          onClick={expandProfile}
        >
          {expanding ? "AI 扩写中…" : "✨ AI 扩写简介"}
        </button>
      {initial && (
        <div className="admin-inline-form">
          <select value={slot} onChange={(e) => setSlot(e.target.value)} title="视觉槽位(ADR-021):采纳后挂到实体卡对应槽">
            {slotTemplates.map((t) => (
              <option key={t.slot} value={t.slot}>
                槽位:{t.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="graph-btn"
            disabled={expanding || !name.trim() || image?.status === "pending" || image?.status === "generating"}
            title="AI 生成立绘/场景图,预览后采纳(采纳即挂到所选槽位)"
            onClick={generatePortrait}
          >
            {image && (image.status === "pending" || image.status === "generating") ? "生成中…" : "🖼 AI 生成图"}
          </button>
          <button
            type="button"
            className="graph-btn"
            disabled={expanding || imagesetBusy || !name.trim()}
            title="按类型生成全套槽位(人物=头像特写+前后左右全身 5 张;场景=全景定场;物品=本体图),在任务队列页查看进度与采纳"
            onClick={generateImagesetAll}
          >
            {imagesetBusy ? "已发起…" : "🎞 生成全套设定图"}
          </button>
        </div>
      )}
      {imagesetNotice && (
        <p className="graph-panel-hint">
          {imagesetNotice}
          <Link href="/create/tasks" className="task-queue-link">
            前往任务队列 →
          </Link>
        </p>
      )}
      </div>
      {image && (image.status === "ready" || image.status === "adopted") && image.url && (
        <div className="entity-portrait">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.url} alt="AI 生成预览" />
          {image.status === "ready" && (
            <button type="button" className="graph-btn primary" onClick={adoptPortrait}>
              采纳这张
            </button>
          )}
          {image.status === "adopted" && <p className="graph-panel-hint">已采纳(转正存储)</p>}
        </div>
      )}
      <p className="graph-panel-hint dim">{profile.length} / 20000 · 修改后点保存落库</p>
      {(error || aiError) && <p className="form-error">{error ?? aiError}</p>}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !name.trim()}
          onClick={() => onSubmit({ type: type as "character", name: name.trim(), profile: profile.trim() })}
        >
          {busy ? "保存中…" : allowType ? "创建实体卡" : "保存"}
        </button>
      </div>
    </>
  );
}
