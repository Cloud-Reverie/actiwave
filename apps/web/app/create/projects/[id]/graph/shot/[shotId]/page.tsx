"use client";

/**
 * 分镜画布(画布栈第三层,ADR-018 分镜表):上方 @ 引用资产卡(复用设定集卡样式,
 * 双击跳设定集画布)、中间分镜卡(title/intent)、下方 beats 大表卡。
 * 拍 = 表行(时长/情节描述/镜位/运镜/光影/对白旁白/音效);镜号 = 行序号。
 * 编辑模型:草稿(双击卡片/表行 → SideSheet)+ 顶栏保存(PATCH);
 * 「自动布局」重排三段并整图入屏(资产卡随 @ 引用实时增删)。
 */
import { useCreatorProject, useCreatorShot } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import type { CodexEntityInfo } from "@actiwave/api";
import { CameraMove, MENTION_RE, ShotSize, extractMentions, type Beat, type Shot } from "@actiwave/dsl";
import { useTransitionRouter } from "next-view-transitions";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { FitViewBridge } from "../../flow-parts";
import { edgeTypes } from "../../../canvas-parts";
import { codexTypeLabel } from "../../../codex/codex-parts";

const SHOT_SIZES = ShotSize.options;
const CAMERA_MOVES = CameraMove.options;

/** @ 高亮渲染:命中实体蓝、未命中红(保存会被服务端校验拦) */
function renderMentions(text: string, entityIndex: Map<string, CodexEntityInfo>) {
  if (!text) return null;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const token = m[1]!;
    parts.push(
      <span key={k++} className={entityIndex.has(token) ? "mention" : "mention unknown"}>
        @{token}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** 分镜卡:标题/导演意图;双击编辑 */
function ShotCardNode({ data }: NodeProps) {
  const d = data as { title: string; intent: string; onEdit?: () => void };
  return (
    <div className="canvas-node hub shot" onDoubleClick={() => d.onEdit?.()} title="双击编辑分镜信息">
      <Handle id="in-b" type="target" position={Position.Top} />
      <Handle id="out-b" type="source" position={Position.Bottom} />
      <span className="canvas-node-kind">分镜</span>
      <h3>{d.title}</h3>
      {d.intent && <p className="canvas-node-body">{d.intent}</p>}
    </div>
  );
}

/** 资产卡:@ 引用的实体(复用设定集卡样式);双击跳设定集画布 */
function AssetCardNode({ data }: NodeProps) {
  const d = data as {
    type: string;
    name: string;
    profile: string;
    onOpen?: (rect: DOMRect) => void;
  };
  return (
    <div
      className="canvas-node entity"
      onDoubleClick={(e) => d.onOpen?.(e.currentTarget.getBoundingClientRect())}
      title="双击打开设定集画布"
    >
      <Handle id="b" type="source" position={Position.Bottom} />
      <div className="canvas-entity-head">
        <span className={`canvas-entity-type t-${d.type}`}>{codexTypeLabel(d.type)}</span>
        <h4>{d.name}</h4>
      </div>
      {d.profile && (
        <p className="canvas-node-body">{d.profile.length > 48 ? `${d.profile.slice(0, 48)}…` : d.profile}</p>
      )}
    </div>
  );
}

/** beats 大表卡:每行一拍,双击行编辑;表尾加拍 */
function BeatsTableNode({ data }: NodeProps) {
  const d = data as {
    beats: Beat[];
    entityIndex: Map<string, CodexEntityInfo>;
    onRowEdit?: (index: number) => void;
    onAdd?: () => void;
  };
  return (
    <div className="canvas-node beats-table">
      <Handle id="t" type="target" position={Position.Top} />
      <div className="beats-table-head">
        <h4>分镜表</h4>
        <button type="button" className="graph-btn ghost" onClick={() => d.onAdd?.()}>
          ➕ 加一拍
        </button>
      </div>
      <table className="beats-table-grid">
        <thead>
          <tr>
            <th>镜号</th>
            <th>时长</th>
            <th className="col-desc">情节描述</th>
            <th>镜位</th>
            <th>运镜</th>
            <th className="col-desc">光影氛围</th>
            <th className="col-desc">对白 / 旁白</th>
            <th>音效</th>
          </tr>
        </thead>
        <tbody>
          {d.beats.map((b, i) => (
            <tr key={i} onDoubleClick={() => d.onRowEdit?.(i)} title="双击编辑本拍">
              <td className="num">{i + 1}</td>
              <td className="num">{(b.durationMs / 1000).toFixed(1)}s</td>
              <td className="col-desc">{renderMentions(b.description, d.entityIndex) || <em>—</em>}</td>
              <td>{b.shotSize}</td>
              <td>{b.cameraMove}</td>
              <td className="col-desc">{b.lighting || <em>—</em>}</td>
              <td className="col-desc">
                {b.dialogue.length === 0 ? (
                  <em>—</em>
                ) : (
                  b.dialogue.map((line, j) => (
                    <p key={j} className="beat-line">
                      <strong>{renderMentions(line.speaker, d.entityIndex)}:</strong>
                      {renderMentions(line.text, d.entityIndex)}
                    </p>
                  ))
                )}
              </td>
              <td>{b.sfx || <em>—</em>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="beats-table-foot">双击行编辑 · @实体名 引用资产(自动布局展示关联卡)</p>
    </div>
  );
}

const nodeTypes = { shotCard: ShotCardNode, asset: AssetCardNode, beatsTable: BeatsTableNode };

export default function ShotCanvasPage() {
  const params = useParams<{ id: string; shotId: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const shotId = typeof params?.shotId === "string" ? params.shotId : "";
  const { data: project } = useCreatorProject(id);
  const { data, isLoading, isError } = useCreatorShot(id, shotId);

  // ---------- 草稿(Shot 副本) ----------
  const [draft, setDraft] = useState<Shot | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sidePanel, setSidePanel] = useState<"info" | "beat" | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [editBeat, setEditBeat] = useState<number | null>(null); // 编辑中的拍下标;null=新拍
  const [nodes, setNodes] = useState<Node[]>([]);
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const lastSavedRef = useRef<Shot | null>(null);
  const initializedRef = useRef(false);
  const fitViewRef = useRef<((opts?: { padding?: number; duration?: number }) => void) | null>(null);
  const vtRouter = useTransitionRouter();

  const entities = data?.entities ?? [];
  /** 实体索引:name 与 slug 双键(@ 解析) */
  const entityIndex = useMemo(() => {
    const m = new Map<string, CodexEntityInfo>();
    for (const e of entities) {
      m.set(e.slug, e);
      m.set(e.name, e);
    }
    return m;
  }, [entities]);

  useEffect(() => {
    if (!data || initializedRef.current) return;
    initializedRef.current = true;
    lastSavedRef.current = structuredClone(data.shot);
    setDraft(structuredClone(data.shot));
  }, [data]);

  /** @ 引用并集(草稿全文扫描)→ 上方资产卡数据 */
  const referenced = useMemo(() => {
    if (!draft) return [];
    const tokens = new Set<string>();
    for (const b of draft.beats) {
      extractMentions(b.description).forEach((t) => tokens.add(t));
      for (const line of b.dialogue) {
        extractMentions(line.speaker).forEach((t) => tokens.add(t));
        extractMentions(line.text).forEach((t) => tokens.add(t));
      }
    }
    const out: CodexEntityInfo[] = [];
    for (const t of tokens) {
      const e = entityIndex.get(t);
      if (e && !out.some((x) => x.slug === e.slug)) out.push(e);
    }
    return out;
  }, [draft, entityIndex]);

  // ---------- 回调 ----------
  const openInfo = useCallback(() => {
    setSaveError(null);
    setSidePanel("info");
  }, []);
  const openBeat = useCallback((index: number | null) => {
    setSaveError(null);
    setEditBeat(index);
    setSidePanel("beat");
  }, []);
  const contentDirty =
    draft && lastSavedRef.current
      ? JSON.stringify(draft) !== JSON.stringify(lastSavedRef.current)
      : false;

  /** 资产卡双击 → 设定集画布(方向感知:本画布收「镜」球,codex 自卡片扩散) */
  const openCodex = useCallback(
    (rect: DOMRect) => {
      if (contentDirtyRef.current) {
        setSaveError("有未保存的修改,请先「保存」或「放弃」再跳转");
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
      vtRouter.push(`/create/projects/${id}/codex`);
    },
    [id, vtRouter],
  );
  const contentDirtyRef = useRef(false);
  contentDirtyRef.current = contentDirty;
  const cbsRef = useRef({ openInfo, openBeat, openCodex });
  cbsRef.current = { openInfo, openBeat, openCodex };

  /** 节点重建:保留现有位置;新节点落自动位(资产横排上方 / 表卡固定下方) */
  useEffect(() => {
    if (!draft) return;
    setNodes((prev) => {
      const cur = Object.fromEntries(prev.map((n) => [n.id, { ...n.position }]));
      const n = referenced.length;
      const assetPos = (i: number) => ({ x: i * 270 - ((n - 1) * 270) / 2, y: -360 });
      const base: Record<string, { x: number; y: number }> = {
        shot: { x: 0, y: 0 },
        table: { x: 0, y: 360 },
        ...Object.fromEntries(referenced.map((_, i) => [`asset:${i}`, assetPos(i)])),
      };
      const mk = (
        nodeId: string,
        type: string,
        data: Record<string, unknown>,
      ): Node => ({
        id: nodeId,
        type,
        position: cur[nodeId] ?? base[nodeId] ?? { x: 0, y: 0 },
        deletable: false,
        data,
      });
      return [
        ...referenced.map((e, i) =>
          mk(`asset:${e.slug}`, "asset", {
            type: e.type,
            name: e.name,
            profile: e.profile,
            onOpen: (rect: DOMRect) => cbsRef.current.openCodex(rect),
          }),
        ),
        mk("shot", "shotCard", {
          title: draft.title ?? draft.id,
          intent: draft.intent,
          onEdit: () => cbsRef.current.openInfo(),
        }),
        mk("table", "beatsTable", {
          beats: draft.beats,
          entityIndex,
          onRowEdit: (i: number) => cbsRef.current.openBeat(i),
          onAdd: () => cbsRef.current.openBeat(null),
        }),
      ];
    });
  }, [draft, referenced, entityIndex]);

  // ---------- 拖动 / 自动布局 ----------
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);
  const autoLayout = useCallback(() => {
    const startMap = new Map(nodesRef.current.map((n) => [n.id, { ...n.position }]));
    const n = referenced.length;
    const to: Record<string, { x: number; y: number }> = {
      shot: { x: 0, y: 0 },
      table: { x: 0, y: 360 },
    };
    referenced.forEach((_, i) => {
      to[`asset:${i}`] = { x: i * 270 - ((n - 1) * 270) / 2, y: -360 };
    });
    const duration = 450;
    const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeInOut(t);
      setNodes((ns) =>
        ns.map((node) => {
          const from = startMap.get(node.id);
          const target = to[node.id];
          if (!from || !target) return node;
          return { ...node, position: { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e } };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else fitViewRef.current?.({ padding: 0.15, duration: 300 });
    };
    requestAnimationFrame(step);
  }, [referenced]);

  // ---------- 边:资产→分镜卡(汇入顶锚),分镜卡→表(底锚出) ----------
  const edges = useMemo<Edge[]>(() => {
    void nodes;
    const marker = { type: "arrowclosed" as const, color: "#64748b" };
    return [
      ...referenced.map((e) => ({
        id: `asset:${e.slug}->shot`,
        type: "flow" as const,
        source: `asset:${e.slug}`,
        target: "shot",
        sourceHandle: "b",
        targetHandle: "in-b",
        style: { stroke: "#94a3b8", strokeWidth: 2 },
        markerEnd: marker,
        deletable: false,
        focusable: false,
      })),
      {
        id: "shot->table",
        type: "flow" as const,
        source: "shot",
        target: "table",
        sourceHandle: "out-b",
        targetHandle: "t",
        style: { stroke: "#6366f1", strokeWidth: 2 },
        markerEnd: marker,
        deletable: false,
        focusable: false,
      },
    ];
  }, [referenced, nodes]);

  // ---------- 编辑(写草稿;顶栏保存落库) ----------

  const commitInfo = useCallback((title: string, intent: string) => {
    setDraft((d) => (d ? { ...d, title, intent } : d));
    setSidePanel(null);
  }, []);
  const commitBeat = useCallback(
    (index: number | null, beat: Beat | null) => {
      setDraft((d) => {
        if (!d) return d;
        if (index === null) return { ...d, beats: [...d.beats, beat ?? emptyBeat()] };
        if (beat === null) return { ...d, beats: d.beats.filter((_, i) => i !== index) };
        return { ...d, beats: d.beats.map((b, i) => (i === index ? beat : b)) };
      });
      setSidePanel(null);
      setEditBeat(null);
    },
    [],
  );

  const save = useCallback(async () => {
    const d = draft;
    if (!d || !contentDirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.creatorUpdateShot(id, shotId, {
        title: d.title ?? "",
        intent: d.intent,
        beats: d.beats,
        ...(d.bgm ? { bgm: d.bgm } : {}),
      });
      lastSavedRef.current = structuredClone(d);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败,请重试");
    } finally {
      setSaving(false);
    }
  }, [draft, contentDirty, id, shotId]);

  const discard = useCallback(() => {
    const origin = lastSavedRef.current;
    if (!origin) return;
    setDraft(structuredClone(origin));
    setSaveError(null);
  }, []);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !data)
    return (
      <main className="admin-content">
        <p className="form-error">分镜加载失败,请返回重试</p>
      </main>
    );

  const editingBeat = editBeat !== null ? (draft?.beats[editBeat] ?? null) : null;

  return (
    <div className="graph-page">
      <CanvasStackNav titles={{ project: project?.title ?? "作品", shot: draft?.title ?? shotId }} />
      <div className="graph-canvas">
        <ReactFlowProvider>
          <FitViewBridge fitViewRef={fitViewRef} />
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              setCtxMenu({ x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 100) });
            }}
            nodesConnectable={false}
            deleteKeyCode={null}
            minZoom={0.1}
            fitView
          >
            <Panel position="top-right">
              <div className="graph-toolbar">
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
                双击表行编辑拍 · 情节描述/对白用 @实体名 引用资产 · 自动布局展示关联卡并整图入屏 · 双击资产卡进设定集
              </span>
            </Panel>
            <Background gap={24} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
          {ctxMenu && (
            <div className="graph-contextmenu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
              <button type="button" onClick={() => { openBeat(null); setCtxMenu(null); }}>
                ➕ 加一拍
              </button>
              <button
                type="button"
                disabled={!contentDirty}
                onClick={() => { discard(); setCtxMenu(null); }}
              >
                ↩ 放弃未保存的编辑
              </button>
            </div>
          )}
          {saveError && (
            <div className="graph-error" role="alert">
              {saveError}
              <button type="button" onClick={() => setSaveError(null)}>
                ✕
              </button>
            </div>
          )}
          <SideSheet
            open={sidePanel !== null}
            title={sidePanel === "info" ? "分镜信息" : editBeat !== null ? `编辑第 ${editBeat + 1} 拍` : "添加一拍"}
            onClose={() => setSidePanel(null)}
          >
            {sidePanel === "info" && draft && (
              <ShotInfoControls
                title={draft.title ?? ""}
                intent={draft.intent}
                busy={saving}
                onCommit={commitInfo}
              />
            )}
            {sidePanel === "beat" && draft && (
              <BeatControls
                key={editBeat ?? "new"}
                beat={editingBeat}
                entityNames={[...entityIndex.keys()]}
                busy={saving}
                onCommit={(beat, remove) => commitBeat(editBeat, remove ? null : beat)}
              />
            )}
          </SideSheet>
        </ReactFlowProvider>
      </div>
    </div>
  );
}

function emptyBeat(): Beat {
  return { durationMs: 2000, description: "", shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" };
}

/** 分镜信息(标题/导演意图) */
function ShotInfoControls({
  title: initTitle,
  intent: initIntent,
  busy,
  onCommit,
}: {
  title: string;
  intent: string;
  busy: boolean;
  onCommit: (title: string, intent: string) => void;
}) {
  const [title, setTitle] = useState(initTitle);
  const [intent, setIntent] = useState(initIntent);
  return (
    <>
      <input value={title} maxLength={100} placeholder="分镜标题" onChange={(e) => setTitle(e.target.value)} />
      <textarea
        className="graph-panel-textarea"
        rows={4}
        maxLength={2000}
        placeholder="导演意图:本镜要达成什么"
        value={intent}
        onChange={(e) => setIntent(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim() || (title === initTitle && intent === initIntent)}
          onClick={() => onCommit(title.trim(), intent.trim())}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
      </div>
    </>
  );
}

/** 单拍编辑:时长/描述/镜位/运镜/光影/对白列表/音效;编辑态可删本拍 */
function BeatControls({
  beat,
  entityNames,
  busy,
  onCommit,
}: {
  beat: Beat | null;
  entityNames: string[];
  busy: boolean;
  onCommit: (beat: Beat, remove?: boolean) => void;
}) {
  const [draft, setDraft] = useState<Beat>(beat ?? emptyBeat());
  const set = <K extends keyof Beat>(k: K, v: Beat[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const unknownMentions = new Set<string>();
  for (const text of [draft.description, ...draft.dialogue.flatMap((l) => [l.speaker, l.text])]) {
    for (const t of extractMentions(text)) if (!entityNames.includes(t)) unknownMentions.add(t);
  }
  return (
    <>
      <div className="graph-panel-row">
        <label className="graph-panel-field">
          时长(秒)
          <input
            type="number"
            min={0.1}
            step={0.5}
            value={draft.durationMs / 1000}
            onChange={(e) => set("durationMs", Math.max(100, Math.round(Number(e.target.value) * 1000)))}
          />
        </label>
        <label className="graph-panel-field">
          镜位
          <select value={draft.shotSize} onChange={(e) => set("shotSize", e.target.value as Beat["shotSize"])}>
            {SHOT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="graph-panel-field">
          运镜
          <select value={draft.cameraMove} onChange={(e) => set("cameraMove", e.target.value as Beat["cameraMove"])}>
            {CAMERA_MOVES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <textarea
        className="graph-panel-textarea"
        rows={3}
        maxLength={2000}
        placeholder="情节描述(可 @实体名 引用资产)"
        value={draft.description}
        onChange={(e) => set("description", e.target.value)}
      />
      <input
        maxLength={2000}
        placeholder="光影氛围(如:顶光,硬阴影,雾气泛蓝)"
        value={draft.lighting}
        onChange={(e) => set("lighting", e.target.value)}
      />
      <input maxLength={500} placeholder="音效(如:远处汽笛,由远及近)" value={draft.sfx} onChange={(e) => set("sfx", e.target.value)} />
      <div className="graph-panel-sep" />
      <p className="graph-panel-hint">对白 / 旁白(说话人可 @角色名;旁白填「旁白」)</p>
      {draft.dialogue.map((line, i) => (
        <div key={i} className="graph-panel-row beat-line-edit">
          <input
            value={line.speaker}
            maxLength={100}
            placeholder="说话人"
            onChange={(e) =>
              set("dialogue", draft.dialogue.map((l, j) => (j === i ? { ...l, speaker: e.target.value } : l)))
            }
          />
          <input
            value={line.text}
            maxLength={2000}
            placeholder="台词"
            onChange={(e) => set("dialogue", draft.dialogue.map((l, j) => (j === i ? { ...l, text: e.target.value } : l)))}
          />
          <button type="button" className="graph-btn ghost" onClick={() => set("dialogue", draft.dialogue.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn"
          disabled={draft.dialogue.length >= 8}
          onClick={() => set("dialogue", [...draft.dialogue, { speaker: "旁白", text: "" }])}
        >
          ➕ 加一句
        </button>
      </div>
      {unknownMentions.size > 0 && (
        <p className="form-error">未知引用:{[...unknownMentions].map((t) => `@${t}`).join("、")}(不在设定集,保存会被拦截)</p>
      )}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || draft.dialogue.some((l) => !l.text.trim() || !l.speaker.trim())}
          onClick={() => onCommit(draft)}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
        {beat && (
          <button type="button" className="graph-btn danger" disabled={busy} onClick={() => onCommit(draft, true)}>
            🗑 删除本拍
          </button>
        )}
      </div>
      <p className="graph-panel-hint dim">面板内的修改先落在画布草稿,顶栏「保存」才写入数据库。</p>
    </>
  );
}
