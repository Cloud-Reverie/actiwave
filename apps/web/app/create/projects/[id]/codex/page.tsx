"use client";

/**
 * 设定集画布 · 页面编排(画布栈第二层,/codex,与剧情流平级)。
 * 中心设定集卡 + 人物/场景/物品实体卡,全部连向中心;流光边与全站统一。
 * 实体卡是独立资源(逐行 CRUD):双击 SideSheet 编辑,提交即 PATCH,无需画布草稿;
 * 位置视图态(环形自动布局 + localStorage 拖动缓存),右键画布添加实体卡。
 */
import {
  useCreatorCodex,
  useCreatorCodexCreate,
  useCreatorCodexSetSlot,
  useCreatorCodexUpdate,
  useCreatorImageset,
  creatorProjectsQueryRoot,
} from "@actiwave/api/react";
import type { AssetFile, CodexEntityInfo } from "@actiwave/api";
import { PROFILE_EXPAND_SKILL_OF_TYPE } from "@actiwave/api";
import Link from "next/link";
import { VISUAL_SLOT_TEMPLATES, MAIN_IMAGE_SLOT_ORDER } from "@actiwave/dsl";
import { ConflictReview } from "@/components/conflict-review";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { Background, Controls, MiniMap, Panel, ReactFlow, ReactFlowProvider, applyNodeChanges, type Edge, type Node, type NodeChange } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { SideSheet } from "@/components/side-sheet";
import { Select } from "@/components/select";
import { slotLabel } from "@/lib/slot-label";
import { edgeTypes } from "../canvas-parts";
import { FitViewBridge } from "../graph/flow-parts";
import { AssetPickerOverlay } from "./asset-picker";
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
  const [focusSlot, setFocusSlot] = useState<string | null>(null);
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

  const openEdit = useCallback((slug: string, slot?: string) => {
    setEditSlug(slug);
    setFocusSlot(slot ?? null);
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
      ...entities.map((e, i) => {
        // 槽位条(ADR-025):类型模板槽在前,卡上已有槽(含自定义)补后;url 从 media.slots 解析
        const templateSlots = (VISUAL_SLOT_TEMPLATES[e.type] ?? VISUAL_SLOT_TEMPLATES.custom).map((t) => t.slot);
        const urlOf = new Map(e.media.slots.map((s) => [s.slot, s.url]));
        const extraSlots = e.media.slots.map((s) => s.slot).filter((s) => !templateSlots.includes(s));
        return {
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
            slots: [...templateSlots, ...extraSlots].map((slot) => ({
              slot,
              label: slotLabel(slot),
              url: urlOf.get(slot) ?? null,
            })),
            onEdit: () => cbsRef.current.openEdit(e.slug),
            onSlotClick: (slot: string) => cbsRef.current.openEdit(e.slug, slot),
          },
        };
      }),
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
        style: { stroke: "#93a4bd", strokeWidth: 2 },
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
    <div className="graph-page realm-ripple">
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
            <Background gap={24} color="#22304a" />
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
            width={480}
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
                focusSlot={focusSlot}
                busy={updateEntity.isPending}
                error={panelError}
                onSubmit={async (input) => {
                  try {
                    await updateEntity.mutateAsync({ id, slug: editingEntity.slug, baseRevision: input.baseRevision ?? editingEntity.revision, name: input.name, profile: input.profile });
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

/** 实体卡表单:新建可选类型;编辑态带 AI 触点(简介扩写 SSE / 槽位级生成与换图,ADR-025)。
 *  AI 产出一律先进表单草稿(可改再存),不直接落库——AI 是副驾不是自动驾驶。
 *  生图 prompt 由 server 端 imageset skill 渲染(ADR-020 配置,admin 可改);前端只选槽位。
 *  换图:点槽位 → 选图浮层(全项目文件卡)→ 确认框(带预览)→ 立即落库;AI 图组文件经 variant 引用。 */
function EntityControls({
  projectId,
  initial,
  focusSlot,
  allowType,
  busy,
  error,
  onSubmit,
}: {
  projectId: string;
  initial?: CodexEntityInfo;
  /** 从画布卡槽位条进入时定位/高亮的目标槽位 */
  focusSlot?: string | null;
  allowType?: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (input: { type: "character" | "scene" | "item" | "custom"; name: string; profile: string; baseRevision?: number }) => void;
}) {
  const formRevision = useRef(initial?.revision ?? 1);
  const [type, setType] = useState<CodexEntityInfo["type"]>(initial?.type ?? "character");
  const [name, setName] = useState(initial?.name ?? "");
  const [profile, setProfile] = useState(initial?.profile ?? "");
  const slotTemplates = VISUAL_SLOT_TEMPLATES[(type as keyof typeof VISUAL_SLOT_TEMPLATES) ?? "custom"] ?? VISUAL_SLOT_TEMPLATES.custom;
  // AI 简介扩写:SSE 增量进 textarea(可改再存)
  const [expanding, setExpanding] = useState(false);
  const [confirmingExpand, setConfirmingExpand] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // AI 立绘:generate → 轮询 → ready 预览 → adopt(slot 记录发起槽位,便于文案)
  const [image, setImage] = useState<{ assetId: string; status: string; url: string | null; slot?: string } | null>(null);
  const queryClient = useQueryClient();
  // 设定集图组(imageset skill):单槽位重生成 + 全套生成(任务队列页查看/采纳)
  const imageset = useCreatorImageset();
  const [imagesetBusy, setImagesetBusy] = useState(false);
  const [imagesetNotice, setImagesetNotice] = useState<string | null>(null);
  // 换图(ADR-025):选图浮层 + 确认框
  const setSlotImage = useCreatorCodexSetSlot();
  const [picker, setPicker] = useState<{ slot: string; label: string } | null>(null);
  const [confirming, setConfirming] = useState<{ slot: string; label: string; file: AssetFile } | null>(null);

  // 槽位行数据:模板槽在前 + 卡上已有槽补后(与画布卡槽位条同规则)
  const slotRows = useMemo(() => {
    if (!initial) return [];
    const templateSlots = slotTemplates.map((t) => t.slot);
    const urlOf = new Map(initial.media.slots.map((s) => [s.slot, s.url]));
    const extra = initial.media.slots.map((s) => s.slot).filter((s) => !templateSlots.includes(s));
    return [...templateSlots, ...extra].map((slot) => ({
      slot,
      label: slotLabel(slot),
      url: urlOf.get(slot) ?? null,
    }));
  }, [initial, slotTemplates]);

  // 画布槽位条进入:滚动定位 + 高亮
  useEffect(() => {
    if (!focusSlot) return;
    document.getElementById(`entity-slot-row-${focusSlot}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusSlot, slotRows.length]);

  const generateImagesetAll = async () => {
    if (!initial?.slug) return;
    setAiError(null);
    setImagesetNotice(null);
    setImagesetBusy(true);
    try {
      const res = await imageset.mutateAsync({ id: projectId, entitySlug: initial.slug });
      setImagesetNotice(`已发起设定集生成任务(${res.slots.length} 张一套,在任务队列查看进度,完成后可整组采纳)`);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "生成发起失败");
    } finally {
      setImagesetBusy(false);
    }
  };

  const expandProfile = () => {
    // 已有内容(手写或上一轮 AI)时先确认:重生成会整段替换,防误触丢稿
    if (profile.trim()) {
      setConfirmingExpand(true);
      return;
    }
    void doExpand();
  };

  const doExpand = async () => {
    setConfirmingExpand(false);
    setExpanding(true);
    setAiError(null);
    setProfile("");
    try {
      // skill 按实体类型拆分(character/scene/item 各自模板,类型纪律所见即所得)
      for await (const ev of api.runSkillStream(projectId, PROFILE_EXPAND_SKILL_OF_TYPE[type], {
        name,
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

  const generatePortrait = async (targetSlot: string) => {
    setAiError(null);
    try {
      // 编辑态恒有 slug:走 imageset skill(server 用 skill 配置渲染 prompt,类型模板+槽位构图)
      const res = await imageset.mutateAsync({ id: projectId, entitySlug: initial!.slug, slots: [targetSlot] });
      setImage({ assetId: res.id, status: "pending", url: null, slot: targetSlot });
      // 轮询(最多 60s;MVP 轮询,agent 队列版不变此接口)
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const st = await api.creatorGetAsset(projectId, res.id);
        setImage((prev) => (prev ? { ...prev, status: st.status, url: st.url } : prev));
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

  /** 换图确认:写 AssetRef(图组文件带 variant 定位来源槽位),立即落库并刷新画布 */
  const applySlotFile = async () => {
    if (!confirming || !initial) return;
    setAiError(null);
    try {
      const updated = await setSlotImage.mutateAsync({
        id: projectId,
        slug: initial.slug,
        baseRevision: formRevision.current,
        slot: confirming.slot,
        assetId: confirming.file.assetId,
        variant: confirming.file.variant ?? undefined,
      });
      formRevision.current = updated.revision;
      setConfirming(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "槽位切换失败");
    }
  };

  /** 清空槽位(移除 visual.slots 中的引用;文件仍在资产库)。确认走应用内 Modal(内嵌 webview 无原生 confirm) */
  const [clearing, setClearing] = useState<{ slot: string; label: string } | null>(null);
  const submitClearSlot = async () => {
    if (!initial || !clearing) return;
    setAiError(null);
    try {
      const updated = await setSlotImage.mutateAsync({ id: projectId, slug: initial.slug, baseRevision: formRevision.current, slot: clearing.slot, assetId: null });
      formRevision.current = updated.revision;
      setClearing(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "清空失败");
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
        <Select<CodexEntityInfo["type"]>
          value={type}
          onChange={setType}
          options={[
            { value: "character", label: "角色 character" },
            { value: "scene", label: "场景 scene" },
            { value: "item", label: "物品 item" },
            { value: "custom", label: "自定义 custom" },
          ]}
        />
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
        <section className="entity-slot-section" aria-label="视觉槽位">
          <header className="entity-slot-header">
            <span className="entity-slot-title">视觉槽位(点击「换图」选用资产库图片)</span>
            <button
              type="button"
              className="graph-btn"
              disabled={expanding || imagesetBusy || !name.trim()}
              title="按类型生成全套槽位(人物=头像特写+前后左右全身 5 张;场景=全景定场;物品=本体图),在任务队列页查看进度与采纳"
              onClick={generateImagesetAll}
            >
              {imagesetBusy ? "已发起…" : "🎞 生成全套"}
            </button>
          </header>
          <div className="entity-slot-list">
            {slotRows.map((row) => (
              <div
                key={row.slot}
                id={`entity-slot-row-${row.slot}`}
                className={`entity-slot-row${focusSlot === row.slot ? " focus" : ""}`}
              >
                {row.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="entity-slot-thumb" src={row.url} alt={row.label} />
                ) : (
                  <span className="entity-slot-thumb empty" aria-hidden>
                    🖼
                  </span>
                )}
                <div className="entity-slot-info">
                  <span className="entity-slot-name">{row.label}</span>
                  <span className="entity-slot-hint">{row.url ? "已挂图" : "未设置"}</span>
                </div>
                <div className="entity-slot-ops">
                  <button
                    type="button"
                    className="graph-btn"
                    disabled={setSlotImage.isPending}
                    title="从资产库(上传/AI 生成)选一张挂到此槽位"
                    onClick={() => setPicker({ slot: row.slot, label: row.label })}
                  >
                    换图
                  </button>
                  <button
                    type="button"
                    className="graph-btn"
                    disabled={expanding || !name.trim() || image?.status === "pending" || image?.status === "generating"}
                    title={`AI 生成此槽位图,预览后采纳(${row.label})`}
                    onClick={() => void generatePortrait(row.slot)}
                  >
                    AI
                  </button>
                  {row.url && (
                    <button
                      type="button"
                      className="graph-btn ghost"
                      disabled={setSlotImage.isPending}
                      onClick={() => setClearing({ slot: row.slot, label: row.label })}
                      title="移除此槽位的引用(文件保留在资产库)"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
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
      {(error || aiError) && <p className="form-error">{error ?? aiError}</p>}{initial && (error ?? aiError)?.includes('其他会话') && <ConflictReview local={{ name, profile }} load={async () => (await api.creatorCodexList(projectId)).entities.find(e => e.slug === initial.slug)!} onReload={latest => { formRevision.current = latest.revision; setName(latest.name); setProfile(latest.profile); }} onRebase={latest => { formRevision.current = latest.revision; }} />}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !name.trim()}
          onClick={() => onSubmit({ type: type as "character", name: name.trim(), profile: profile.trim(), baseRevision: formRevision.current })}
        >
          {busy ? "保存中…" : allowType ? "创建实体卡" : "保存"}
        </button>
      </div>

      {/* 换图浮层与确认框(fixed 定位,挂在表单末尾不影响布局) */}
      {picker && (
        <AssetPickerOverlay
          projectId={projectId}
          slotName={picker.label}
          onClose={() => setPicker(null)}
          onPick={(file) => {
            setConfirming({ slot: picker.slot, label: picker.label, file });
            setPicker(null); // 选中即收起浮层,再弹确认框(用户交互定稿)
          }}
        />
      )}
      {confirming && confirming.file.url && (
        <Modal title="切换槽位图" onClose={() => setConfirming(null)}>
          <div className="slot-confirm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={confirming.file.url} alt={confirming.file.name} />
            <p>
              将槽位「<strong>{confirming.label}</strong>」切换为:
              <br />
              <span className="slot-confirm-path">{confirming.file.path}</span>
            </p>
            {(error || aiError) && <p className="form-error">{error ?? aiError}</p>}
            <div className="slot-confirm-actions">
              <button type="button" className="graph-btn ghost" onClick={() => setConfirming(null)}>
                取消
              </button>
              <button
                type="button"
                className="graph-btn primary"
                disabled={setSlotImage.isPending}
                onClick={() => void applySlotFile()}
              >
                {setSlotImage.isPending ? "切换中…" : "确认切换"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {clearing && (
        <Modal title="清空槽位" onClose={() => setClearing(null)}>
          <div className="slot-confirm">
            <p>
              清空槽位「<strong>{clearing.label}</strong>」的图?
              <br />
              <span className="hint">文件保留在资产库,可随时重新挂上。</span>
            </p>
            <div className="slot-confirm-actions">
              <button type="button" className="graph-btn ghost" onClick={() => setClearing(null)}>
                取消
              </button>
              <button
                type="button"
                className="graph-btn danger"
                disabled={setSlotImage.isPending}
                onClick={() => void submitClearSlot()}
              >
                {setSlotImage.isPending ? "清空中…" : "确认清空"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {confirmingExpand && (
        <Modal title="重新生成简介" onClose={() => setConfirmingExpand(false)}>
          <div className="slot-confirm">
            <p>
              当前简介已有内容,重新生成将<strong>整段替换</strong>(以落库版本为底稿)。
              <br />
              <span className="hint">生成结果先进草稿,可改再存;不想替换就点取消。</span>
            </p>
            {(error || aiError) && <p className="form-error">{error ?? aiError}</p>}
            <div className="slot-confirm-actions">
              <button type="button" className="graph-btn ghost" onClick={() => setConfirmingExpand(false)}>
                取消
              </button>
              <button
                type="button"
                className="graph-btn primary"
                disabled={expanding}
                onClick={() => void doExpand()}
              >
                {expanding ? "生成中…" : "替换并重新生成"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
