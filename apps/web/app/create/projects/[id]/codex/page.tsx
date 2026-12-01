"use client";

/**
 * 设定集画布 · 页面编排(画布栈第二层,/codex,与剧情流平级)。
 * 中心设定集卡 + 人物/场景/物品实体卡,全部连向中心;流光边与全站统一。
 * 实体卡是独立资源(逐行 CRUD):双击 SideSheet 编辑,提交即 PATCH,无需画布草稿;
 * 位置视图态(环形自动布局 + localStorage 拖动缓存),右键画布添加实体卡。
 */
import { WorkBanner } from "@/components/work-banner";
import { CodexLabelsButton } from "./codex-labels";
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
import { useParams, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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

import { CodexLibrary } from "./codex-library";
import { EntityControls } from "./entity-controls";
import { confirmDiscardChanges } from "@/lib/unsaved-changes";
import { useFormFactor } from "@/lib/form-factor";

interface LayoutMap {
  [id: string]: { x: number; y: number };
}

// v2:分区布局语义与 v1(环形)不兼容,升版本让旧缓存自然作废
const codexPosKeyOf = (projectId: string) =>
  `actiwave.codex-canvas:v2:${projectId}`;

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
function codexLayout(
  entities: Array<{ slug: string; type: string }>,
): LayoutMap {
  const pos: LayoutMap = { hub: { x: 0, y: 0 } };
  const row = (
    items: Array<{ slug: string }>,
    cx: number,
    cy: number,
    vertical: boolean,
  ) => {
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
  return (
    <Suspense fallback={<Loading />}>
      <CodexContent />
    </Suspense>
  );
}
function CodexContent() {
  const search = useSearchParams();
  // 手机竖屏未指定视图时默认档案视图;画布在小屏上只适合浏览(ADR-052)
  const formFactor = useFormFactor();
  const viewParam = search.get("view");
  const libraryView = viewParam === "library" || (viewParam !== "canvas" && formFactor === "phone");
  const formDirty = useRef(false);
  const onDirtyChange = useCallback((dirty: boolean) => {
    formDirty.current = dirty;
  }, []);
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data, isLoading, isError } = useCreatorCodex(id);
  const createEntity = useCreatorCodexCreate();
  const updateEntity = useCreatorCodexUpdate();
  /** 进节点 effect 的依赖:设定集没到时也要引用稳定(P-39) */
  const entities = useMemo(() => data?.entities ?? [], [data]);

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
  const fitViewRef = useRef<
    ((opts?: { padding?: number; duration?: number }) => void) | null
  >(null);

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
        const templateSlots = (
          VISUAL_SLOT_TEMPLATES[e.type] ?? VISUAL_SLOT_TEMPLATES.custom
        ).map((t) => t.slot);
        const urlOf = new Map(e.media.slots.map((s) => [s.slot, s.url]));
        const extraSlots = e.media.slots
          .map((s) => s.slot)
          .filter((s) => !templateSlots.includes(s));
        return {
          id: `ent:${e.slug}`,
          type: "entity",
          position: posOf(`ent:${e.slug}`, i),
          deletable: false,
          data: {
            type: e.type,
            name: e.name,
            profile:
              e.profile.length > 72 ? `${e.profile.slice(0, 72)}…` : e.profile,
            images: e.media.images,
            audio: e.media.audio,
            // 主图(ADR-021):按展示优先级取第一个命中槽位(portrait > 全身 > 定场 > 本体)
            mainImage:
              e.media.slots.find(
                (s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot),
              )?.url ??
              e.media.slots.find((s) => s.url)?.url ??
              null,
            slots: [...templateSlots, ...extraSlots].map((slot) => ({
              slot,
              label: slotLabel(slot),
              url: urlOf.get(slot) ?? null,
            })),
            onEdit: () => cbsRef.current.openEdit(e.slug),
            onSlotClick: (slot: string) =>
              cbsRef.current.openEdit(e.slug, slot),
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
    const pos = Object.fromEntries(
      nodesRef.current.map((n) => [n.id, { x: n.position.x, y: n.position.y }]),
    );
    saveLocalPositions(posKeyRef.current, pos);
  }, []);
  const autoLayout = useCallback(() => {
    const to = codexLayout(entities);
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
        fitViewRef.current?.({ padding: 0.2, duration: 300 });
      }
    };
    requestAnimationFrame(step);
  }, [entities]);

  // ---------- 边:实体卡连向中心(流光;方位随相对位置) ----------
  const edges = useMemo<Edge[]>(() => {
    void nodes;
    const marker = { type: "arrowclosed" as const, color: "var(--edge-arrow)" };
    return entities.map((e) => {
      const h = entityHandleOf(e.type);
      const targetHandle =
        e.type === "scene"
          ? "in-t"
          : e.type === "character"
            ? "in-b"
            : e.type === "item"
              ? "in-l"
              : "in-r";
      return {
        id: `ent:${e.slug}->hub`,
        type: "flow",
        source: `ent:${e.slug}`,
        target: "hub",
        sourceHandle: h.id,
        targetHandle,
        style: { stroke: "var(--edge)", strokeWidth: 2 },
        markerEnd: marker,
        deletable: false,
        focusable: false,
      } satisfies Edge;
    });
  }, [entities, nodes]);

  const editingEntity = useMemo(
    () => entities.find((e) => e.slug === editSlug) ?? null,
    [entities, editSlug],
  );

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError)
    return (
      <main className="admin-content">
        <p className="form-error">设定集加载失败,请返回重试</p>
      </main>
    );

  return (
    <div
      className={
        libraryView
          ? "graph-page codex-library-page"
          : "graph-page realm-ripple"
      }
    >
      <WorkBanner projectId={id} compact />
      {/* 画布栈悬浮球:必须在画布容器之外(ADR-017) */}
      {!libraryView && <CanvasStackNav />}
      {libraryView && (
        <CodexLibrary
          id={id}
          entities={entities}
          onEdit={openEdit}
          onCreate={openCreate}
        />
      )}
      <div className={`graph-canvas${libraryView ? " canvas-dormant" : ""}`}>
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
              setCtxMenu({
                x: Math.min(event.clientX, window.innerWidth - 190),
                y: Math.min(event.clientY, window.innerHeight - 100),
              });
            }}
            nodesConnectable={false}
            deleteKeyCode={null}
            minZoom={0.2}
            fitView
          >
            <Panel position="top-right">
              <div className="graph-toolbar">
                <Link
                  className="graph-btn"
                  href={`/create/projects/${id}/codex?view=library`}
                >
                  档案浏览
                </Link>
                <button
                  type="button"
                  className="graph-btn"
                  onClick={autoLayout}
                >
                  自动布局
                </button>
                <CodexLabelsButton projectId={id} className="graph-btn" />
              </div>
            </Panel>
            <Panel position="bottom-center">
              <span className="graph-hint">
                双击实体卡编辑 · 双击中心卡添加实体卡 · 右键画布:添加实体卡 ·
                拖动卡片自由布局
              </span>
            </Panel>
            <Background gap={24} color="var(--canvas-grid)" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
          {ctxMenu && (
            <div
              className="graph-contextmenu"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
            >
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
            guardChanges={false}
            open={sidePanel !== null}
            title={sidePanel === "create" ? "添加实体卡" : "编辑实体卡"}
            onClose={async () => {
              if (await confirmDiscardChanges(formDirty.current))
                setSidePanel(null);
            }}
            width={480}
          >
            {sidePanel === "create" && (
              <EntityControls
                onDirtyChange={onDirtyChange}
                projectId={id}
                allowType
                busy={createEntity.isPending}
                error={panelError}
                onSubmit={async (input) => {
                  try {
                    await createEntity.mutateAsync({ id, ...input });
                    setSidePanel(null);
                  } catch (err) {
                    setPanelError(
                      err instanceof Error ? err.message : "创建失败,请重试",
                    );
                  }
                }}
              />
            )}
            {sidePanel === "edit" && editingEntity && (
              <EntityControls
                key={editingEntity.slug}
                onDirtyChange={onDirtyChange}
                projectId={id}
                initial={editingEntity}
                focusSlot={focusSlot}
                busy={updateEntity.isPending}
                error={panelError}
                onSubmit={async (input) => {
                  try {
                    await updateEntity.mutateAsync({
                      id,
                      slug: editingEntity.slug,
                      baseRevision:
                        input.baseRevision ?? editingEntity.revision,
                      name: input.name,
                      profile: input.profile,
                      ...(input.visualPrompt !== undefined ? { visualPrompt: input.visualPrompt } : {}),
                      ...(input.player !== undefined ? { player: input.player } : {}),
                    });
                    setSidePanel(null);
                  } catch (err) {
                    setPanelError(
                      err instanceof Error ? err.message : "保存失败,请重试",
                    );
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
