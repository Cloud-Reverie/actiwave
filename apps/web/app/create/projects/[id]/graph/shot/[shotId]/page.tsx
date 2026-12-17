"use client";
import Link from "next/link";
import { StatusPage } from "@/components/status-page";

/**
 * 分镜画布(画布栈第三层,ADR-018 分镜表):上方 @ 引用资产卡(复用设定集卡样式,
 * 双击跳设定集画布)、中间分镜卡(title/intent)、下方 beats 大表卡、表左侧交互选择卡(ADR-023,
 * 连到锚定 beat 行)与其派生变量卡。拍 = 表行(时长/情节描述/镜位/运镜/光影/对白旁白/音效);镜号 = 行序号。
 * 编辑模型:草稿 + 顶栏保存(PATCH);双击单元格 → SideSheet 只编辑该拍该列,
 * 表头加号加一拍(默认行),行尾 ✕ 删拍(挂选择卡的拍不让删);「自动布局」重排各段并整图入屏。
 */
import { ConditionEditor } from "../../condition-editor";
import { varLabel, type EntityName } from "../../chapter-view";
import {
  useCreatorAssetFiles,
  useCreatorAssetVideo,
  useCreatorAssetWatch,
  useCreatorBeatVideoPrompt,
  useCreatorProject,
  useCreatorProjectGraph,
  useCreatorShot,
  useCreatorStorylines,
  creatorProjectsQueryRoot,
} from "@actiwave/api/react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { ConflictReview } from "@/components/conflict-review";
import { AUDIO_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { api } from "@actiwave/api/client";
import type { CodexEntityInfo } from "@actiwave/api";
import {
  CameraMove,
  MAIN_IMAGE_SLOT_ORDER,
  REFERENCE_SHOT_SIZES,
  MENTION_RE,
  ShotSize,
  choiceWarnings,
  extractMentions,
  reachableShots,
  validateShotChoices,
  BeatTransition,
  type Beat,
  type BeatVideoPrompt,
  type ChoiceCard,
  type ChoiceIdle,
  type AssetRef,
  type ChoiceOption,
  type EndingTone,
  type Shot,
  type ShotEnding,
  type VarEffect,
  type VariableDecl,
  newContentId,
  withContentIds,
} from "@actiwave/dsl";
import { useTransitionRouter } from "next-view-transitions";
import {
  Background,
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
import { useParams, useSearchParams } from "next/navigation";
import { Modal } from "@/components/modal";
import { slotLabel } from "@/lib/slot-label";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { EditLangSwitch, useEditLang } from "@/components/edit-language";
import { useTranslationDesk } from "@/lib/translation-desk";
import { islandFrameProps } from "@/lib/island-theme";
import { useFormFactor } from "@/lib/form-factor";
import { DEFAULT_THEME } from "@actiwave/theme";
import { Island, IslandButton, IslandSep, SaveStatus } from "@/components/canvas-island";
import { ViewIsland } from "@/components/canvas-view-island";
import { AutoTextarea } from "@/components/auto-textarea";
import { Loading } from "@/components/loading";
import { MentionInput, MentionTextarea } from "@/components/mention-field";
import { SideSheet } from "@/components/side-sheet";
import { ShotVoicePanel } from "./shot-voice-panel";
import { ShotEchoPanel } from "./shot-echo-panel";
import { ChoiceIdleEditor } from "./choice-idle-editor";
import { dropIdleBeat } from "./idle-clips";
import { useVarCards } from "./var-cards";
import { Select } from "@/components/select";
import { AiDraftButton, AiDraftField, AiDraftPreview, useAiDraft } from "@/components/ai-draft";
import { FitViewBridge } from "../../flow-parts";
import { edgeTypes } from "../../../canvas-parts";
import { codexTypeLabel } from "../../../codex/codex-parts";

import { ShotWorkbench, TRANSITION_LABEL } from "./shot-workbench";
import {
  useUnsavedChanges,
  confirmDiscardChanges,
} from "@/lib/unsaved-changes";
import { TERMS } from "@/lib/terms";

const SHOT_SIZES = ShotSize.options;
const CAMERA_MOVES = CameraMove.options;

/** 可编辑的拍字段(单元格列) */
type BeatField =
  | "durationMs"
  | "description"
  | "shotSize"
  | "cameraMove"
  | "lighting"
  | "dialogue"
  | "sfx"
  | "transition"
  | "card";
const BEAT_FIELD_LABEL: Record<BeatField, string> = {
  durationMs: "时长",
  description: "情节描述",
  shotSize: "镜位",
  cameraMove: "运镜",
  lighting: "光影氛围",
  dialogue: "对白 / 旁白",
  sfx: "音效",
  transition: "过渡",
  card: "人名题卡",
};
const TRANSITIONS = BeatTransition.options;

/**
 * 布局常量与 globals.css 卡宽同步:hub 260 / 资产卡 230 / 表卡 min(920px,86vw)。
 * 全图以分镜卡中轴对齐(表卡、资产排中心 = 分镜卡中心),分镜→表的连线才是垂直直线——
 * 两卡 handle 都在自身中点,左上角对齐会把 260px 的分镜卡和 920px 的表卡错开 300+px。
 */
const SHOT_CARD_W = 260;
const ASSET_CARD_W = 230;
const beatsTableW = () => Math.min(920, window.innerWidth * 0.86);
const beatsTablePos = () => ({
  x: SHOT_CARD_W / 2 - beatsTableW() / 2,
  y: 200,
});

/** 资产卡横排位(节点 id 是 asset:{slug},布局表 key 必须同源,否则节点落兜底位叠死) */
const assetRowPos = (i: number, n: number) => ({
  x: SHOT_CARD_W / 2 + (i - (n - 1) / 2) * 270 - ASSET_CARD_W / 2,
  y: -360,
});

/** 选择卡 / 变量卡列(表左侧向左排开;ADR-023) */
const CHOICE_CARD_W = 240;
const VAR_CARD_W = 190;
const choicePos = (i: number) => ({
  x: SHOT_CARD_W / 2 - beatsTableW() / 2 - CHOICE_CARD_W - 60,
  y: 230 + i * 170,
});
const varCardPos = (i: number) => ({
  x: SHOT_CARD_W / 2 - beatsTableW() / 2 - CHOICE_CARD_W - 60 - VAR_CARD_W - 50,
  y: 230 + i * 96,
});

/** 新拍/新卡 id(EntityId 格式:小写字母开头) */
const freshId = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

/** @ 高亮渲染:命中实体蓝、未命中红(保存会被服务端校验拦) */
function renderMentions(
  text: string,
  entityIndex: Map<string, CodexEntityInfo>,
) {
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
      <span
        key={k++}
        className={entityIndex.has(token) ? "mention" : "mention unknown"}
      >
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
    <div
      className="canvas-node hub shot"
      onDoubleClick={() => d.onEdit?.()}
      title="双击编辑分镜信息"
    >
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
        <span className={`canvas-entity-type t-${d.type}`}>
          {codexTypeLabel(d.type)}
        </span>
        <h4>{d.name}</h4>
      </div>
      {d.profile && (
        <p className="canvas-node-body">
          {d.profile.length > 48 ? `${d.profile.slice(0, 48)}…` : d.profile}
        </p>
      )}
    </div>
  );
}

/**
 * 交互选择卡(ADR-023):叙述 + 选项列表(效果摘要/跳转);双击编辑。
 * 挂在 Beats 表左侧,连线指向锚定 beat 行;一拍至多一卡。
 */
function ChoiceCardNode({ data }: NodeProps) {
  const d = data as {
    card: ChoiceCard;
    anchored: boolean;
    warnings: string[];
    onEdit?: () => void;
  };
  return (
    <div
      className={`canvas-node choice${d.anchored ? "" : " dangling"}${d.warnings.length > 0 ? " warned" : ""}`}
      onDoubleClick={() => d.onEdit?.()}
      title="双击编辑选择卡"
    >
      <Handle id="l" type="target" position={Position.Left} />
      <Handle id="r" type="source" position={Position.Right} />
      <span className="canvas-node-kind">选择</span>
      <h4>{d.card.narration || <em>（未写叙述）</em>}</h4>
      <ul className="choice-options">
        {d.card.options.map((opt, i) => (
          <li key={opt.id}>
            <span className="choice-opt-no">{i + 1}</span>
            {opt.condition && <span title={opt.lockedDisplay === "hide" ? "有出现条件，不满足时隐藏" : "有出现条件，不满足时置灰"}>🔒</span>}
            {opt.revisit && <span className="choice-revisit" title="问询选项：问完回到这张卡，问过的不再显示">↺</span>}
            {opt.label}
            {opt.goto && <em className="choice-goto"> → {opt.goto}</em>}
            {opt.effects.length > 0 && (
              <span className="choice-fx">
                {opt.effects
                  .map((e) => {
                    if (e.op === "add") {
                      const n = Number(e.value);
                      return `${e.key}${n >= 0 ? "+" : ""}${n}`; // clues+1 / clues-1
                    }
                    return `${e.key}=${String(e.value)}`;
                  })
                  .join(" ")}
              </span>
            )}
          </li>
        ))}
      </ul>
      {!d.anchored && <p className="graph-node-warn">锚定的拍不存在</p>}
      {d.warnings.map((w, i) => (
        <p key={i} className="graph-node-warn">
          {w}
        </p>
      ))}
    </div>
  );
}

/** 变量卡(派生视图,ADR-023):从选择卡 effects 扫描生成,不落库;展示声明与当前效果计数 */
function VarCardNode({ data }: NodeProps) {
  const d = data as { decl: VariableDecl; label: string };
  return (
    <div
      className="canvas-node var-card"
      title={
        d.decl.description?.trim() ||
        "派生自选择卡的变量效果；变量在作品设置中声明"
      }
    >
      <Handle id="r" type="source" position={Position.Right} />
      <span className="canvas-node-kind">变量</span>
      <h4>@{d.label}</h4>
      {d.decl.description?.trim() && (
        <p className="canvas-node-body">{d.decl.description}</p>
      )}
    </div>
  );
}

/** beats 大表卡:每行一拍,双击单元格编辑单列;表头加号加拍,行尾 ✕ 删拍(挂选择卡不让删) */
function BeatsTableNode({ data }: NodeProps) {
  const d = data as {
    beats: Beat[];
    entityIndex: Map<string, CodexEntityInfo>;
    anchoredBeatIds: Set<string>;
    onCellEdit?: (index: number, field: BeatField) => void;
    onRemove?: (index: number) => void;
    onAdd?: () => void;
    onAddChoice?: (index: number) => void;
    onVideoPrompt?: (index: number) => void;
  };
  const cell = (i: number, field: BeatField) => ({
    onDoubleClick: () => d.onCellEdit?.(i, field),
  });
  return (
    <div className="canvas-node beats-table">
      <Handle id="t" type="target" position={Position.Top} />
      <div className="beats-table-head">
        <h4>Beats</h4>
        <button
          type="button"
          className="beats-add-btn"
          title="加一拍"
          onClick={() => d.onAdd?.()}
        >
          ＋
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
            <th>过渡</th>
            <th title="这一拍亮一张人名题卡（出场卡的样式），可写这一刻的头衔">题卡</th>
            <th className="col-op" aria-label="操作" />
          </tr>
        </thead>
        <tbody>
          {d.beats.map((b, i) => (
            <tr
              key={b.id ?? i}
              className={
                d.anchoredBeatIds.has(b.id ?? "") ? "beat-anchored" : undefined
              }
            >
              <td className="num beat-anchor-cell">
                {/* 行级锚点:Handle 必须放在 td 内(tr 直下插 div 是无效 HTML,会破坏表结构);
                    td 相对定位使锚点垂直居中在本行中点(选择卡连线落点) */}
                <Handle
                  id={`row-${i}`}
                  type="target"
                  position={Position.Left}
                />
                {i + 1}
                {b.videoprompt && (
                  <span
                    className={`vp-badge o-${b.videoprompt.origin}${b.videoprompt.edited ? " edited" : ""}`}
                    title={`视频 Prompt:${b.videoprompt.origin === "ai" ? "AI 生成" : "自动拼接"}${b.videoprompt.edited ? " · 已手动编辑" : ""}`}
                  >
                    {b.videoprompt.origin === "ai" ? "AI" : "模"}
                    {b.videoprompt.edited ? "·改" : ""}
                  </span>
                )}
              </td>
              <td className="num editable" {...cell(i, "durationMs")}>
                {(b.durationMs / 1000).toFixed(1)}s
              </td>
              <td className="col-desc editable" {...cell(i, "description")}>
                {renderMentions(b.description, d.entityIndex) || <em>—</em>}
              </td>
              <td className="editable" {...cell(i, "shotSize")}>
                {b.shotSize}
              </td>
              <td
                className="editable"
                {...cell(i, "cameraMove")}
                title={b.cameraMoveNote ?? undefined}
              >
                {b.cameraMove}
                {b.cameraMoveNote ? (
                  <span className="beat-cell-sub">{b.cameraMoveNote}</span>
                ) : null}
              </td>
              <td className="col-desc editable" {...cell(i, "lighting")}>
                {b.lighting || <em>—</em>}
              </td>
              <td className="col-desc editable" {...cell(i, "dialogue")}>
                {b.dialogue.length === 0 ? (
                  <em>—</em>
                ) : (
                  b.dialogue.map((line, j) => (
                    <p key={j} className="beat-line">
                      <strong>
                        {renderMentions(line.speaker, d.entityIndex)}:
                      </strong>
                      {renderMentions(line.text, d.entityIndex)}
                    </p>
                  ))
                )}
              </td>
              <td className="editable" {...cell(i, "sfx")}>
                {b.sfx || <em>—</em>}
              </td>
              <td className="editable" {...cell(i, "transition")}>
                {TRANSITION_LABEL[b.transition ?? "fade"]}
              </td>
              <td className="editable" {...cell(i, "card")}>
                {b.card ? (
                  <>
                    {d.entityIndex.get(b.card.entity)?.name ?? b.card.entity}
                    {b.card.title ? (
                      <span className="beat-cell-sub">{b.card.title}</span>
                    ) : null}
                  </>
                ) : (
                  <em>—</em>
                )}
              </td>
              <td className="col-op">
                <button
                  type="button"
                  className="beat-vp-btn"
                  title="视频 Prompt：聚合本拍信息生成分镜/运动双提示词（可编辑，随保存落库）"
                  onClick={() => d.onVideoPrompt?.(i)}
                >
                  🎬
                </button>
                <button
                  type="button"
                  className="beat-choice-btn"
                  title={
                    d.anchoredBeatIds.has(b.id ?? "")
                      ? "该拍已挂选择卡"
                      : "在本拍后加交互选择"
                  }
                  disabled={d.anchoredBeatIds.has(b.id ?? "")}
                  onClick={() => d.onAddChoice?.(i)}
                >
                  ⇄
                </button>
                <button
                  type="button"
                  className="beat-del"
                  title={
                    d.anchoredBeatIds.has(b.id ?? "")
                      ? "先删除挂在该拍上的选择卡，再删本拍"
                      : d.beats.length <= 1
                        ? "至少保留一拍"
                        : "删除本拍"
                  }
                  disabled={
                    d.beats.length <= 1 || d.anchoredBeatIds.has(b.id ?? "")
                  }
                  onClick={() => d.onRemove?.(i)}
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="beats-table-foot">
        双击单元格编辑 · 情节描述/对白用 @实体名 引用资产 · 行尾 ⇄ 加交互选择 ·
        自动布局展示关联卡
      </p>
    </div>
  );
}

const nodeTypes = {
  shotCard: ShotCardNode,
  asset: AssetCardNode,
  beatsTable: BeatsTableNode,
  choice: ChoiceCardNode,
  varCard: VarCardNode,
};

export default function ShotCanvasPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ShotRoute />
    </Suspense>
  );
}
function ShotRoute() {
  const p = useParams<{ id: string; shotId: string }>();
  return <ShotEditor key={`${p.id}:${p.shotId}`} />;
}
function ShotEditor() {
  const search = useSearchParams();
  const [canvasView, setCanvasView] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [selectedBeat, setSelectedBeat] = useState(0);
  const params = useParams<{ id: string; shotId: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const shotId = typeof params?.shotId === "string" ? params.shotId : "";
  const { data: project } = useCreatorProject(id);
  // 就地编辑(ADR-074 第 6 期):页头切到译文语言时,工作台原位改译文、结构只读
  const editLang = useEditLang(id, project?.languages);
  const desk = useTranslationDesk(id, editLang.lang);
  const phone = useFormFactor() === "phone";
  const { data, isLoading, isError } = useCreatorShot(id, shotId);
  const { data: graphData } = useCreatorProjectGraph(id);
  /** goto 目标候选:项目全部分镜(含结局分镜;排除自身在面板里标灰提示) */
  const gotoTargets = graphData?.shots ?? [];
  /**
   * 当前剧情流:地址带了就用;没带(从首帧墙、路径表等处直接打开)时按各线的图找这一幕在哪条线里是结局,
   * 否则结局分镜的结局信息与「结局后不出本章结算」不显示。都不是结局时缺省主线。
   */
  const qc = useQueryClient();
  const requestedLine = search.get("storyline");
  const { data: lineList } = useCreatorStorylines(id);
  const lineProbes = useQueries({
    queries: requestedLine
      ? []
      : (lineList?.storylines ?? []).map((l) => ({
          queryKey: [...creatorProjectsQueryRoot, id, "graph", l.slug],
          queryFn: () => api.creatorProjectGraph(id, l.slug),
          refetchOnWindowFocus: false,
        })),
  });
  const endingLine = requestedLine
    ? null
    : ((lineList?.storylines ?? []).find((_, i) => lineProbes[i]?.data?.graph?.nodes.some((n) => n.kind === "ending" && n.shot === shotId))?.slug ?? null);
  const storyline = requestedLine ?? endingLine ?? undefined;
  /** 当前剧情流的图(与 graphData 同一份缓存):判断是不是结局分镜、列关键选择候选 */
  const { data: lineGraph } = useCreatorProjectGraph(id, storyline);
  /** 结局信息的关键选择候选(ADR-063):本线从开始可达、有选择卡的分镜;不是结局分镜时为 null */
  const endingTargets = useMemo(() => {
    const graph = lineGraph?.graph;
    if (!graph || !graph.nodes.some((n) => n.kind === "ending" && n.shot === shotId)) return null;
    const lines = lineGraph.choiceLines;
    const reachable = reachableShots(graph, (sid) => lines.filter((l) => l.fromShot === sid).map((l) => l.toShot));
    return lineGraph.shots
      .filter((s) => s.id !== shotId && reachable.has(s.id) && (s.choices ?? 0) > 0)
      .map((s) => ({ value: s.id, label: s.title || s.id }));
  }, [lineGraph, shotId]);

  // ---------- 草稿(Shot 副本) ----------
  const [draft, setDraft] = useState<Shot | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sidePanel, setSidePanel] = useState<"info" | "cell" | "choice" | "voice" | "echo" | null>(
    null,
  );
  /** 选择卡面板的实时预览(未点保存也同步到画布变量卡;面板关闭即清) */
  const [choicePreview, setChoicePreview] = useState<ChoiceCard | null>(null);
  useEffect(() => {
    if (sidePanel !== "choice") setChoicePreview(null);
  }, [sidePanel]);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [editCell, setEditCell] = useState<{
    index: number;
    field: BeatField;
  } | null>(null); // 正在编辑的单元格
  const [editChoiceId, setEditChoiceId] = useState<string | null>(null); // 正在编辑的选择卡
  const [promptBeat, setPromptBeat] = useState<number | null>(null); // 视频 prompt 弹层(ADR-26 拍索引)
  const [nodes, setNodes] = useState<Node[]>([]);
  const nodesRef = useRef<Node[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  const lastSavedRef = useRef<Shot | null>(null);
  const revisionRef = useRef(1);
  const initializedRef = useRef(false);
  const fitViewRef = useRef<
    ((opts?: { padding?: number; duration?: number }) => void) | null
  >(null);
  const vtRouter = useTransitionRouter();

  /** 进 effect 依赖链(实体索引 → @ 引用 → 节点重建),分镜没到时也要引用稳定(P-39) */
  const entities = useMemo(() => data?.entities ?? [], [data]);
  /** 实体索引:name 与 slug 双键(@ 解析) */
  const entityIndex = useMemo(() => {
    const m = new Map<string, CodexEntityInfo>();
    for (const e of entities) {
      m.set(e.slug, e);
      m.set(e.name, e);
    }
    return m;
  }, [entities]);
  /** 实体变量显示人物名(康阿罗.trust),不露设定集 id */
  const entityName = useCallback<EntityName>((slug) => entityIndex.get(slug)?.name, [entityIndex]);

  useEffect(() => {
    if (!data || initializedRef.current) return;
    initializedRef.current = true;
    revisionRef.current = data.revision;
    // 归一化副本:补拍 id(选择卡锚点依赖)/choices 兜底——基线与草稿同源,不产生假 dirty
    const normalized = normalizeShot(data.shot);
    lastSavedRef.current = structuredClone(normalized);
    setDraft(structuredClone(normalized));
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
  const openCell = useCallback((index: number, field: BeatField) => {
    setSaveError(null);
    setEditCell({ index, field });
    setSidePanel("cell");
  }, []);
  /** 加一拍:直接落一行默认拍(再去各列编辑内容) */
  const addBeat = useCallback(() => {
    setSaveError(null);
    setDraft((d) => (d ? { ...d, beats: [...d.beats, emptyBeat()] } : d));
  }, []);
  /** 删一拍:至少保留一拍;挂选择卡的拍不让删(ADR-023,先删卡再删拍) */
  const removeBeat = useCallback((index: number) => {
    setDraft((d) => {
      if (!d || d.beats.length <= 1) return d;
      const beat = d.beats[index];
      if (beat?.id && d.choices.some((c) => c.anchorBeat === beat.id)) {
        setSaveError("该拍挂有选择卡：请先双击选择卡删除它，再删本拍");
        return d;
      }
      // 待机画面(C8)引用这一拍的片段一起删掉
      const choices = beat?.id ? d.choices.map((c) => dropIdleBeat(c, beat.id!)) : d.choices;
      return { ...d, beats: d.beats.filter((_, i) => i !== index), choices };
    });
  }, []);
  /** 在某拍后加交互选择:建空卡(2 个空选项)挂到该拍,立即打开编辑面板 */
  const addChoice = useCallback(
    (index: number) => {
      if (!draft) return;
      const beat = draft.beats[index];
      if (!beat?.id || draft.choices.some((c) => c.anchorBeat === beat.id))
        return;
      const card: ChoiceCard = {
        id: freshId("ch"),
        anchorBeat: beat.id,
        narration: "",
        options: [emptyChoiceOption(), emptyChoiceOption()],
      };
      setSaveError(null);
      setEditCell(null);
      setDraft((d) => (d ? { ...d, choices: [...d.choices, card] } : d));
      setEditChoiceId(card.id);
      setSidePanel("choice");
    },
    [draft],
  );
  /** 视频 prompt 弹层(ADR-026):生成/编辑都写画布草稿 beats[i].videoprompt,顶栏「保存」落库 */
  const openVideoPrompt = useCallback((index: number) => {
    setSaveError(null);
    setPromptBeat(index);
  }, []);
  const applyVideoPrompt = useCallback(
    (index: number, next: BeatVideoPrompt | null) => {
      setDraft((d) => {
        if (!d) return d;
        const beats = d.beats.map((b, i) =>
          i === index ? { ...b, videoprompt: next ?? undefined } : b,
        );
        return { ...d, beats };
      });
    },
    [],
  );

  const openChoice = useCallback((cardId: string) => {
    setSaveError(null);
    setEditChoiceId(cardId);
    setSidePanel("choice");
  }, []);
  /** 面板提交:按 id 替换选择卡 */
  const commitChoice = useCallback((card: ChoiceCard) => {
    setDraft((d) =>
      d
        ? { ...d, choices: d.choices.map((c) => (c.id === card.id ? card : c)) }
        : d,
    );
    setSidePanel(null);
    setEditChoiceId(null);
  }, []);
  const removeChoice = useCallback((cardId: string) => {
    setDraft((d) =>
      d ? { ...d, choices: d.choices.filter((c) => c.id !== cardId) } : d,
    );
    setSidePanel(null);
    setEditChoiceId(null);
  }, []);
  /** 本拍视频(ADR-050):只改草稿,保存草稿时服务端校验归属与类型 */
  const setBeatVideo = useCallback((index: number, video: AssetRef | null) => {
    setDraft((d) =>
      d
        ? { ...d, beats: d.beats.map((b, i) => (i === index ? { ...b, video } : b)) }
        : d,
    );
  }, []);
  const contentDirty =
    draft && lastSavedRef.current
      ? JSON.stringify(draft) !== JSON.stringify(lastSavedRef.current)
      : false;

  useUnsavedChanges(Boolean(contentDirty));

  /** 资产卡双击 → 人物与场景里这张卡的详情(方向感知:本画布收「镜」球,新页自卡片扩散) */
  const openCodex = useCallback(
    (rect: DOMRect, entity: { slug: string; type: string }) => {
      if (contentDirtyRef.current) {
        setSaveError("有未保存的修改，请先「保存」或「放弃」再跳转");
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
      const qs = new URLSearchParams({ type: entity.type, entity: entity.slug });
      vtRouter.push(`/create/projects/${id}/codex?${qs}`);
    },
    [id, vtRouter],
  );
  const contentDirtyRef = useRef(false);
  contentDirtyRef.current = contentDirty;
  const cbsRef = useRef({
    openInfo,
    openCell,
    addBeat,
    removeBeat,
    addChoice,
    openChoice,
    openCodex,
    openVideoPrompt,
  });
  cbsRef.current = {
    openInfo,
    openCell,
    addBeat,
    removeBeat,
    addChoice,
    openChoice,
    openCodex,
    openVideoPrompt,
  };

  // ---------- 选择卡派生数据(ADR-023) ----------
  const anchoredBeatIds = useMemo(
    () => new Set((draft?.choices ?? []).map((c) => c.anchorBeat)),
    [draft],
  );
  /** 锚点 beat id → 行号(选择卡连线落到表行 handle) */
  const beatRowOf = useMemo(() => {
    const m = new Map<string, number>();
    (draft?.beats ?? []).forEach((b, i) => {
      if (b.id) m.set(b.id, i);
    });
    return m;
  }, [draft]);
  /** 软警告(重复 goto/自环)按卡归组 */
  const choiceWarnMap = useMemo(() => {
    const m = new Map<string, string[]>();
    if (!draft) return m;
    const endingShots = new Set((lineGraph?.graph?.nodes ?? []).flatMap((n) => (n.kind === "ending" ? [n.shot] : [])));
    for (const w of choiceWarnings(draft, endingShots)) {
      const ci = Number(/^choices\[(\d+)\]/.exec(w.at)?.[1] ?? -1);
      const cardId = draft.choices[ci]?.id;
      if (cardId) m.set(cardId, [...(m.get(cardId) ?? []), w.message]);
    }
    return m;
  }, [draft, lineGraph]);
  /** 生效中的选择卡集合:编辑中的卡用面板预览替换(变量卡/边实时跟随) */
  const activeChoices = useMemo(
    () =>
      (draft?.choices ?? []).map((c) =>
        choicePreview && c.id === choicePreview.id ? choicePreview : c,
      ),
    [draft, choicePreview],
  );
  /** 变量卡(派生视图,按需增减,见 var-cards.ts);作品没到时 variables 也是同一个空数组(P-118) */
  const { variables, varCards } = useVarCards(project, draft?.effects, activeChoices);

  /** 节点重建:保留现有位置;新节点落自动位(资产横排上方 / 表卡固定下方 / 选择卡·变量卡表左侧) */
  useEffect(() => {
    if (!draft) return;
    setNodes((prev) => {
      const cur = Object.fromEntries(
        prev.map((n) => [n.id, { ...n.position }]),
      );
      const base: Record<string, { x: number; y: number }> = {
        shot: { x: 0, y: 0 },
        table: beatsTablePos(),
        ...Object.fromEntries(
          referenced.map((e, i) => [
            `asset:${e.slug}`,
            assetRowPos(i, referenced.length),
          ]),
        ),
        ...Object.fromEntries(
          draft.choices.map((c, i) => [`choice:${c.id}`, choicePos(i)]),
        ),
        ...Object.fromEntries(
          varCards.map((v, i) => [`var:${v.id}`, varCardPos(i)]),
        ),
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
            onOpen: (rect: DOMRect) => cbsRef.current.openCodex(rect, e),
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
          anchoredBeatIds,
          onCellEdit: (i: number, field: BeatField) =>
            cbsRef.current.openCell(i, field),
          onRemove: (i: number) => cbsRef.current.removeBeat(i),
          onAdd: () => cbsRef.current.addBeat(),
          onAddChoice: (i: number) => cbsRef.current.addChoice(i),
          onVideoPrompt: (i: number) => cbsRef.current.openVideoPrompt(i),
        }),
        ...draft.choices.map((card, i) =>
          mk(`choice:${card.id}`, "choice", {
            card,
            anchored: beatRowOf.has(card.anchorBeat),
            warnings: choiceWarnMap.get(card.id) ?? [],
            onEdit: () => cbsRef.current.openChoice(card.id),
          }),
        ),
        ...varCards.map((v, i) =>
          mk(`var:${v.id}`, "varCard", { decl: v.decl, label: varLabel(v.decl.entity, v.decl.key, entityName) }),
        ),
      ];
    });
  }, [
    activeChoices,
    referenced,
    entityIndex,
    entityName,
    anchoredBeatIds,
    beatRowOf,
    choiceWarnMap,
    varCards,
  ]);

  // ---------- 拖动 / 自动布局 ----------
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);
  const autoLayout = useCallback(() => {
    const startMap = new Map(
      nodesRef.current.map((n) => [n.id, { ...n.position }]),
    );
    const to: Record<string, { x: number; y: number }> = {
      shot: { x: 0, y: 0 },
      table: beatsTablePos(),
    };
    referenced.forEach((e, i) => {
      to[`asset:${e.slug}`] = assetRowPos(i, referenced.length);
    });
    draft?.choices.forEach((c, i) => {
      to[`choice:${c.id}`] = choicePos(i);
    });
    varCards.forEach((v, i) => {
      to[`var:${v.id}`] = varCardPos(i);
    });
    const duration = 450;
    const easeInOut = (t: number) =>
      t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeInOut(t);
      setNodes((ns) =>
        ns.map((node) => {
          const from = startMap.get(node.id);
          const target = to[node.id];
          if (!from || !target) return node;
          return {
            ...node,
            position: {
              x: from.x + (target.x - from.x) * e,
              y: from.y + (target.y - from.y) * e,
            },
          };
        }),
      );
      if (t < 1) requestAnimationFrame(step);
      else fitViewRef.current?.({ padding: 0.15, duration: 300 });
    };
    requestAnimationFrame(step);
  }, [referenced, draft, varCards]);

  // ---------- 边:资产→分镜卡(汇入顶锚),分镜卡→表(底锚出),选择卡→beat 行/变量卡(ADR-023) ----------
  const edges = useMemo<Edge[]>(() => {
    void nodes;
    const marker = { type: "arrowclosed" as const, color: "var(--edge-arrow)" };
    const choiceMarker = { type: "arrowclosed" as const, color: "var(--edge-choice-arrow)" };
    const varMarker = { type: "arrowclosed" as const, color: "var(--slate-glint)" };
    return [
      ...referenced.map((e) => ({
        id: `asset:${e.slug}->shot`,
        type: "flow" as const,
        source: `asset:${e.slug}`,
        target: "shot",
        sourceHandle: "b",
        targetHandle: "in-b",
        style: { stroke: "var(--edge)", strokeWidth: 2 },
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
        style: { stroke: "var(--sky-glint)", strokeWidth: 2 },
        markerEnd: marker,
        deletable: false,
        focusable: false,
      },
      ...activeChoices.flatMap((card) => {
        const out: Edge[] = [];
        const row = beatRowOf.get(card.anchorBeat);
        if (row !== undefined) {
          // 选择线(锚定):琥珀色虚线,落在本拍行
          out.push({
            id: `choice:${card.id}->row${row}`,
            source: `choice:${card.id}`,
            sourceHandle: "r",
            target: "table",
            targetHandle: `row-${row}`,
            style: {
              stroke: "var(--edge-choice)",
              strokeWidth: 2,
              strokeDasharray: "6 3",
            },
            markerEnd: choiceMarker,
            deletable: false,
            focusable: false,
          });
        }
        for (const fxId of [
          ...new Set(
            card.options.flatMap((o) =>
              o.effects.map((e) => `${e.entity ?? ""}.${e.key}`),
            ),
          ),
        ]) {
          out.push({
            id: `var:${fxId}->choice:${card.id}`,
            source: `var:${fxId}`,
            sourceHandle: "r",
            target: `choice:${card.id}`,
            targetHandle: "l",
            style: {
              stroke: "var(--edge)",
              strokeWidth: 1.6,
              strokeDasharray: "2 4",
            },
            markerEnd: varMarker,
            deletable: false,
            focusable: false,
          });
        }
        return out;
      }),
    ];
  }, [referenced, nodes, draft, beatRowOf]);

  // ---------- 编辑(写草稿;顶栏保存落库) ----------

  const commitInfo = useCallback((title: string, intent: string, summary: string, effects: VarEffect[], bgmAssetId: string | null, ending: ShotEnding | undefined) => {
    setDraft((d) => {
      if (!d) return d;
      const next: Shot = { ...d, title, intent, effects };
      if (ending) next.ending = ending;
      else delete next.ending;
      if (bgmAssetId) next.bgm = { ...d.bgm, asset: { assetId: bgmAssetId } };
      else if (d.bgm?.asset) {
        const { asset: _drop, ...rest } = d.bgm;
        next.bgm = rest;
      }
      if (summary) next.summary = summary;
      else delete next.summary;
      return next;
    });
    setSidePanel(null);
  }, []);
  /** 单元格编辑落草稿:只写回该拍该列,其余不动 */
  const commitCell = useCallback(
    (
      index: number,
      field: BeatField,
      value: Beat[BeatField],
      extra?: Partial<Beat>,
    ) => {
      setDraft((d) =>
        d
          ? {
              ...d,
              beats: d.beats.map((b, i) =>
                i === index ? { ...b, [field]: value, ...extra } : b,
              ),
            }
          : d,
      );
      setSidePanel(null);
      setEditCell(null);
    },
    [],
  );

  const save = useCallback(async () => {
    const d = draft;
    if (!d || !contentDirty) return;
    // 回响(C7)的台词不能空:空着的那条要么写完要么删掉
    if (d.echoes?.some((e) => !e.text.trim())) {
      setSaveError("有一条回响还没写台词，写好或删掉再保存");
      setSidePanel("echo");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await api.creatorUpdateShot(id, shotId, {
        baseRevision: revisionRef.current,
        title: d.title ?? "",
        intent: d.intent,
        summary: d.summary ?? "",
        ending: d.ending ?? null,
        echoes: d.echoes ?? null,
        beats: d.beats,
        choices: d.choices,
        effects: d.effects ?? [],
        // 总是发送:清除 BGM 时也要落库(缺省 = 不改)
        bgm: d.bgm ?? {},
      });
      revisionRef.current = saved.revision;
      lastSavedRef.current = structuredClone(d);
      // 分支图的分镜摘要(标题、意图、版本)跟着刷新:回到分支图时「改名与简介」不能拿旧的覆盖
      void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "graph"] });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  }, [draft, contentDirty, id, shotId, qc]);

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
      <StatusPage
        title="这个分镜打不开"
        actions={
          <Link className="btn btn-primary" href={`/create/projects/${id}/graph`}>
            回到剧情分支
          </Link>
        }
      >
        它可能已经被删除，或者链接不完整。回到剧情分支，从画布上重新点开它。
      </StatusPage>
    );

  const editingBeat =
    editCell !== null ? (draft?.beats[editCell.index] ?? null) : null;

  const errorContent = (
    <>
      {saveError && (
        <div className="graph-error" role="alert">
          {saveError}
          {saveError.includes("其他会话") && (
            <ConflictReview
              local={draft}
              load={() => api.creatorShotGet(id, shotId)}
              onReload={(latest) => {
                revisionRef.current = latest.revision;
                const s = normalizeShot(latest.shot);
                setDraft(s);
                lastSavedRef.current = structuredClone(s);
                setSaveError(null);
              }}
              onRebase={(latest) => {
                revisionRef.current = latest.revision;
                lastSavedRef.current = normalizeShot(latest.shot);
                setSaveError(null);
              }}
            />
          )}
          <button type="button" onClick={() => setSaveError(null)}>
            ✕
          </button>
        </div>
      )}
    </>
  );
  /** 页头分段控件:工作台 | 关系(ADR-071:两个视图的层级在页头切换) */
  const viewSwitch = (
    <div className="canvas-view-switch" role="group" aria-label="视图">
      <button type="button" className={canvasView ? "" : "active"} aria-pressed={!canvasView} onClick={() => setCanvasView(false)}>
        工作台
      </button>
      <button type="button" className={canvasView ? "active" : ""} aria-pressed={canvasView} onClick={() => setCanvasView(true)}>
        关系
      </button>
    </div>
  );
  const navIsland = (variant: "float" | "inline", compact = false) => (
    <CanvasStackNav
      variant={variant}
      compact={compact}
      titles={{ project: project?.title ?? "作品", shot: draft?.title ?? shotId }}
    />
  );
  return (
    <div
      className={
        canvasView ? "graph-page realm-crest" : "graph-page shot-workbench-page"
      }
    >
      {canvasView && (
        <div className="canvas-workspace-bar">
          {phone ? (
            <div className="canvas-bar-nav">{navIsland("inline", true)}</div>
          ) : (
            <div>
              <span className="eyebrow">SHOT RELATIONS</span>
              <strong>{draft?.title ?? "分镜"}</strong>
            </div>
          )}
          {viewSwitch}
        </div>
      )}
      {!canvasView && draft && (
        <ShotWorkbench
          id={id}
          shot={draft}
          selected={selectedBeat}
          onSelect={setSelectedBeat}
          referenced={referenced}
          dirty={Boolean(contentDirty)}
          saving={saving}
          onSave={save}
          onDiscard={async () => {
            if (await confirmDiscardChanges(true)) discard();
          }}
          onInfo={openInfo}
          onVoices={() => {
            setSaveError(null);
            setSidePanel("voice");
          }}
          onEchoes={
            endingTargets
              ? () => {
                  setSaveError(null);
                  setSidePanel("echo");
                }
              : undefined
          }
          onCell={openCell}
          onAddBeat={addBeat}
          onRemoveBeat={removeBeat}
          onAddChoice={addChoice}
          onChoice={openChoice}
          onPrompt={openVideoPrompt}
          onVideo={setBeatVideo}
          nav={navIsland("inline", phone)}
          viewSwitch={viewSwitch}
          editSwitch={<EditLangSwitch edit={editLang} blocked={contentDirty ? "先保存草稿，再切到译文" : null} />}
          translation={editLang.lang ? desk : null}
          sourceLang={editLang.source}
          error={errorContent}
        />
      )}
      <div
        className={`canvas-frame${canvasView ? "" : " canvas-dormant"}`}
        {...islandFrameProps(project?.theme ?? DEFAULT_THEME)}
      >
      {canvasView && !phone && navIsland("float")}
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
              setCtxMenu({
                x: Math.min(event.clientX, window.innerWidth - 190),
                y: Math.min(event.clientY, window.innerHeight - 100),
              });
            }}
            nodesConnectable={false}
            deleteKeyCode={null}
            minZoom={0.1}
            fitView
          >
            <Panel position="top-right">
              <Island className="isl-edit" role="toolbar" aria-label="编辑">
                <IslandButton icon="plus" label="加一拍" collapsible onClick={addBeat} />
                <IslandButton icon="layout" label="自动布局" collapsible onClick={autoLayout} />
                <IslandSep />
                <SaveStatus dirty={Boolean(contentDirty)} saving={saving} collapsible dirtyText="内容未保存" onSave={save} />
              </Island>
            </Panel>
            <Panel position="bottom-center">
              <span className="graph-hint">
                双击单元格编辑拍 · 情节描述/对白用 @实体名 引用资产 ·
                自动布局展示关联卡并整图入屏 · 双击资产卡进设定集
              </span>
            </Panel>
            <Background gap={24} color="var(--canvas-grid)" />
            <Panel position="bottom-right">
              <ViewIsland
                onFit={() => fitViewRef.current?.({ padding: 0.2, duration: 320 })}
                minimapOpen={minimapOpen}
                onMinimap={() => setMinimapOpen((o) => !o)}
              />
            </Panel>
            {minimapOpen && <MiniMap pannable zoomable position="bottom-left" />}
          </ReactFlow>
          {ctxMenu && (
            <div
              className="graph-contextmenu"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
            >
              <button
                type="button"
                onClick={() => {
                  addBeat();
                  setCtxMenu(null);
                }}
              >
                ➕ 加一拍
              </button>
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
          {canvasView && errorContent}
          <SideSheet
            open={sidePanel !== null}
            title={
              sidePanel === "info"
                ? "分镜信息"
                : editCell
                  ? `第 ${editCell.index + 1} 拍 · ${BEAT_FIELD_LABEL[editCell.field]}`
                  : sidePanel === "choice"
                    ? "交互选择卡"
                    : sidePanel === "voice"
                      ? "对白配音"
                      : sidePanel === "echo"
                        ? "回响"
                        : ""
            }
            onClose={() => {
              setSidePanel(null);
              setEditCell(null);
              setEditChoiceId(null);
            }}
          >
            {sidePanel === "info" && draft && (
              <ShotInfoControls
                title={draft.title ?? ""}
                intent={draft.intent}
                summary={draft.summary ?? ""}
                ending={draft.ending}
                endingTargets={endingTargets}
                chapterTitle={chapterTitleOf(project, draft.chapter)}
                effects={draft.effects ?? []}
                variables={variables}
                entityName={entityName}
                projectId={id}
                shotId={shotId}
                storyline={storyline ?? "main"}
                bgmAssetId={draft.bgm?.asset?.assetId ?? null}
                busy={saving}
                onCommit={commitInfo}
              />
            )}
            {sidePanel === "voice" && draft && project && (
              <ShotVoicePanel
                projectId={id}
                shotSlug={shotId}
                shot={draft}
                dirty={Boolean(contentDirty)}
                entities={entities}
                narratorVoice={project.narratorVoice ?? null}
                projectRevision={project.revision}
                onApply={(beatId, lineIndex, voice) =>
                  setDraft((d) =>
                    d
                      ? {
                          ...d,
                          beats: d.beats.map((b) =>
                            b.id !== beatId
                              ? b
                              : {
                                  ...b,
                                  // 只在台词仍是生成时那句时写入,期间改过台词的行不挂旧配音
                                  dialogue: b.dialogue.map((l, i) => (i === lineIndex && l.text === voice.text ? { ...l, voice } : l)),
                                },
                          ),
                        }
                      : d,
                  )
                }
              />
            )}
            {sidePanel === "echo" && draft && (
              <ShotEchoPanel
                projectId={id}
                shotSlug={shotId}
                storyline={storyline ?? "main"}
                echoes={draft.echoes ?? []}
                dirty={Boolean(contentDirty)}
                entities={entities}
                onChange={(next) =>
                  setDraft((d) => {
                    if (!d) return d;
                    const { echoes: _old, ...rest } = d;
                    return next.length ? { ...rest, echoes: next } : rest;
                  })
                }
                onApplyVoice={(index, voice) =>
                  setDraft((d) =>
                    d?.echoes
                      ? {
                          ...d,
                          // 只在台词仍是生成时那句时写入,期间改过台词的不挂旧配音
                          echoes: d.echoes.map((e, i) => (i === index && e.text === voice.text ? { ...e, voice } : e)),
                        }
                      : d,
                  )
                }
              />
            )}
            {sidePanel === "cell" && draft && editCell && editingBeat && (
              <CellControls
                key={`${editCell.index}:${editCell.field}`}
                beat={editingBeat}
                field={editCell.field}
                entities={entities}
                busy={saving}
                onCommit={(value, extra) =>
                  commitCell(editCell.index, editCell.field, value, extra)
                }
              />
            )}
            {sidePanel === "choice" &&
              draft &&
              editChoiceId &&
              (() => {
                const editingChoice = draft.choices.find(
                  (c) => c.id === editChoiceId,
                );
                return editingChoice ? (
                  <ChoiceControls
                    key={editChoiceId}
                    card={editingChoice}
                    projectId={id}
                    beats={draft.beats}
                    variables={variables}
                    entityName={entityName}
                    shots={gotoTargets}
                    selfShotId={draft.id}
                    onPreview={setChoicePreview}
                    onCommit={commitChoice}
                    onDelete={removeChoice}
                  />
                ) : null;
              })()}
          </SideSheet>
          {draft && promptBeat !== null && draft.beats[promptBeat] && (
            <BeatVideoPromptModal
              key={`${draft.id}:${promptBeat}`}
              projectId={id}
              shotId={draft.id}
              shotSlug={shotId}
              beatIndex={promptBeat}
              beat={draft.beats[promptBeat]!}
              entities={entities}
              onClose={() => setPromptBeat(null)}
              revision={revisionRef.current}
              onRevision={(revision) => {
                revisionRef.current = revision;
              }}
              onApply={applyVideoPrompt}
            />
          )}
        </ReactFlowProvider>
      </div>
      </div>
    </div>
  );
}

/** 新副本归一化:拍 id、台词 id 补齐(服务端读出来的都已齐全,这里只是兜底)+ choices 兜底 */
function normalizeShot(shot: Shot): Shot {
  return { ...withContentIds(shot), choices: shot.choices ?? [] };
}

function emptyBeat(): Beat {
  return {
    id: newContentId("beat"),
    durationMs: 2000,
    description: "",
    shotSize: "中景",
    cameraMove: "固定",
    lighting: "",
    dialogue: [],
    sfx: "",
  };
}

function emptyChoiceOption(): ChoiceOption {
  return { id: freshId("opt"), label: "", effects: [] };
}

/** 变量效果是否非法:引用未声明变量、add 用在非 number、值类型与声明不符(复合键寻址实体变量) */
function effectsInvalid(effects: VarEffect[], variables: VariableDecl[]): boolean {
  return effects.some((e) => {
    const decl = variables.find(
      (v) => `${v.entity ?? ""}.${v.key}` === `${e.entity ?? ""}.${e.key}`,
    );
    return (
      !decl ||
      (e.op === "add" && decl.type !== "number") ||
      typeof e.value !== decl.type
    );
  });
}

/** 变量效果列表编辑(选项效果与进镜效果共用):@变量下拉 + 设为/增减 + 值 */
function EffectListEditor({
  effects,
  variables,
  entityName,
  onChange,
}: {
  effects: VarEffect[];
  variables: VariableDecl[];
  entityName?: EntityName;
  onChange: (effects: VarEffect[]) => void;
}) {
  const patch = (index: number, next: Partial<VarEffect>) =>
    onChange(effects.map((fx, j) => (j === index ? { ...fx, ...next } : fx)));
  return (
    <>
      {effects.map((e, ei) => {
        // 键=复合锚 `${entity ?? ""}.${key}`:同名实体变量(gu.trust/shen.trust)各自可选可回显
        const fxId = `${e.entity ?? ""}.${e.key}`;
        const decl = variables.find((v) => `${v.entity ?? ""}.${v.key}` === fxId);
        return (
          <div key={ei} className="graph-panel-row choice-fx-row">
            <Select
              value={fxId}
              onChange={(pickedId) => {
                const picked = variables.find(
                  (v) => `${v.entity ?? ""}.${v.key}` === pickedId,
                );
                if (!picked) return;
                onChange(
                  effects.map((fx, j) => {
                    if (j !== ei) return fx;
                    const { entity: _old, ...rest } = fx;
                    return {
                      ...rest,
                      key: picked.key,
                      ...(picked.entity ? { entity: picked.entity } : {}),
                      value: picked.initial,
                    };
                  }),
                );
              }}
              options={variables.map((v) => ({
                value: `${v.entity ?? ""}.${v.key}`,
                label: `@${varLabel(v.entity, v.key, entityName)}(${v.type})`,
              }))}
            />
            <Select<"set" | "add">
              value={e.op}
              onChange={(op) => patch(ei, { op })}
              options={[
                { value: "set", label: "设为" },
                { value: "add", label: "增减" },
              ]}
            />
            <input
              className="choice-fx-value"
              type={decl?.type === "number" ? "number" : "text"}
              value={String(e.value)}
              onChange={(ev) => {
                const raw = ev.target.value;
                const value =
                  decl?.type === "number"
                    ? Number(raw)
                    : decl?.type === "boolean"
                      ? raw === "true"
                      : raw;
                patch(ei, { value });
              }}
            />
            <button
              type="button"
              className="graph-btn ghost"
              onClick={() => onChange(effects.filter((_, j) => j !== ei))}
            >
              ✕
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="graph-btn ghost"
        disabled={variables.length === 0}
        title={variables.length === 0 ? "先在作品设置里声明变量" : "加一条变量效果"}
        onClick={() => {
          const first = variables[0]!;
          onChange([
            ...effects,
            {
              key: first.key,
              ...(first.entity ? { entity: first.entity } : {}),
              op: first.type === "number" ? "add" : "set",
              value: first.initial,
            },
          ]);
        }}
      >
        ＠ 加变量效果
      </button>
    </>
  );
}

/** 交互选择卡编辑(ADR-023):叙述 + 选项(label/effects/goto);@变量下拉自项目变量声明 */
function ChoiceControls({
  card,
  projectId,
  beats,
  variables,
  entityName,
  shots,
  selfShotId,
  onCommit,
  onDelete,
  onPreview,
}: {
  card: ChoiceCard;
  projectId: string;
  /** 草稿里的拍:待机画面从这里挑片段(C8) */
  beats: Beat[];
  variables: VariableDecl[];
  entityName: EntityName;
  shots: { id: string; title: string | null }[];
  selfShotId: string;
  onCommit: (card: ChoiceCard) => void;
  onDelete: (cardId: string) => void;
  /** 本地编辑实时回传(画布派生变量卡据此按需增减;不写 draft) */
  onPreview: (card: ChoiceCard) => void;
}) {
  const [narration, setNarration] = useState(card.narration);
  const [options, setOptions] = useState<ChoiceOption[]>(
    structuredClone(card.options),
  );
  const [idle, setIdle] = useState<ChoiceIdle | undefined>(card.idle);
  const dirty =
    narration !== card.narration ||
    JSON.stringify(options) !== JSON.stringify(card.options) ||
    JSON.stringify(idle) !== JSON.stringify(card.idle);
  /** 待机画面写回卡上:没有片段时去掉字段 */
  const withIdle = (c: ChoiceCard): ChoiceCard => {
    const { idle: _idle, ...rest } = c;
    return idle ? { ...rest, idle } : rest;
  };
  useEffect(() => {
    onPreview(withIdle({ ...card, narration, options }));
    // 本地编辑一变就回传,画布变量卡实时增减;card 引用稳定(props),无需进 deps
  }, [narration, options, idle]); // eslint-disable-line react-hooks/exhaustive-deps
  /** ADR-057、C5:至少留一个能离开的选项(不是问询、不设出现条件),否则问完或条件都不满足时玩家卡死(服务端同样拦) */
  const exits = options.filter((o) => !o.revisit);
  const exitProblem =
    exits.length === 0
      ? "至少留一个不是问询的选项，否则问完以后玩家无法离开。"
      : exits.every((o) => o.condition)
        ? exits.length < options.length
          ? "至少留一个不设出现条件、也不是问询的选项，否则问完且条件都不满足时玩家无路可走。"
          : "至少留一个不设出现条件的选项，否则条件都不满足时玩家无路可走。"
        : null;
  const invalid =
    options.some((o) => !o.label.trim()) ||
    options.length < 2 ||
    !!exitProblem ||
    options.some((o) => effectsInvalid(o.effects, variables));

  const patchOption = (id: string, patch: Partial<ChoiceOption>) =>
    setOptions((os) => os.map((o) => (o.id === id ? { ...o, ...patch } : o)));

  return (
    <>
      <label className="graph-panel-field">
        弹出叙述（本拍播完显示）
        <textarea
          className="graph-panel-textarea"
          rows={3}
          maxLength={2000}
          placeholder="如：雨夜巷口，你握紧了手中的信封……"
          value={narration}
          onChange={(e) => setNarration(e.target.value)}
        />
      </label>

      {options.map((opt, i) => (
        <div key={opt.id} className="choice-opt-edit">
          <div className="graph-panel-row choice-opt-head">
            <span className="choice-opt-no">{i + 1}</span>
            <input
              maxLength={200}
              placeholder={`选项 ${i + 1} 文案（游戏内按钮）`}
              value={opt.label}
              onChange={(e) => patchOption(opt.id, { label: e.target.value })}
            />
            <button
              type="button"
              className="graph-btn ghost"
              title="删除该选项"
              disabled={options.length <= 2}
              onClick={() =>
                setOptions((os) => os.filter((o) => o.id !== opt.id))
              }
            >
              ✕
            </button>
          </div>
          <EffectListEditor
            effects={opt.effects}
            variables={variables}
            entityName={entityName}
            onChange={(effects) => patchOption(opt.id, { effects })}
          />
          <div className="graph-panel-field">
            出现条件{opt.condition ? "" : "（可选，不设则总是可选）"}
            <ConditionEditor
              value={opt.condition}
              variables={variables}
              entityName={entityName}
              addPlaceholder="选择变量，满足时才可选…"
              removeTitle="移除条件（总是可选）"
              onChange={(condition) =>
                patchOption(opt.id, condition
                  ? { condition }
                  : { condition: undefined, lockedDisplay: undefined, lockedHint: undefined })
              }
            />
            {opt.condition && (
              <div className="graph-panel-row">
                <Select<"disable" | "hide">
                  value={opt.lockedDisplay ?? "disable"}
                  onChange={(lockedDisplay) =>
                    patchOption(opt.id, {
                      lockedDisplay: lockedDisplay === "disable" ? undefined : lockedDisplay,
                      ...(lockedDisplay === "hide" ? { lockedHint: undefined } : {}),
                    })
                  }
                  options={[
                    { value: "disable", label: "不满足时置灰" },
                    { value: "hide", label: "不满足时隐藏" },
                  ]}
                />
                {(opt.lockedDisplay ?? "disable") === "disable" && (
                  <input
                    maxLength={60}
                    placeholder="置灰提示（缺省「条件未满足」）"
                    value={opt.lockedHint ?? ""}
                    onChange={(e) => patchOption(opt.id, { lockedHint: e.target.value || undefined })}
                  />
                )}
              </div>
            )}
          </div>
          <label className="style-check-field">
            <input
              type="checkbox"
              checked={!!opt.revisit}
              onChange={(e) => patchOption(opt.id, { revisit: e.target.checked || undefined })}
            />
            问询：问完回到这张卡（问过的不再显示）
          </label>
          <label className="graph-panel-field">
            {opt.revisit ? "问询时跳去（这一镜播完回到这张卡）" : "选后跳转"}
            <Select
              value={opt.goto ?? ""}
              onChange={(goto) =>
                patchOption(opt.id, { goto: goto || undefined })
              }
              options={[
                { value: "", label: opt.revisit ? "不跳转（效果生效后直接回到这张卡）" : "顺序继续（不跳转）" },
                ...shots
                  .filter((s) => s.id !== selfShotId)
                  .map((s) => ({ value: s.id, label: s.title ?? s.id })),
              ]}
            />
          </label>
        </div>
      ))}

      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn"
          disabled={options.length >= 4}
          onClick={() => setOptions((os) => [...os, emptyChoiceOption()])}
        >
          ➕ 加选项（最多 4）
        </button>
      </div>

      <ChoiceIdleEditor
        projectId={projectId}
        shotId={selfShotId}
        beats={beats}
        anchorBeat={card.anchorBeat}
        value={idle}
        onChange={setIdle}
      />

      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={!dirty || invalid}
          title={
            exitProblem
              ? exitProblem
              : invalid
                ? "每个选项要有文案；变量效果必须引用已声明变量且类型匹配"
                : undefined
          }
          onClick={() =>
            onCommit(withIdle({ ...card, narration: narration.trim(), options }))
          }
        >
          保存到画布
        </button>
        <button
          type="button"
          className="graph-btn danger"
          onClick={() => onDelete(card.id)}
        >
          删除选择卡
        </button>
      </div>
      {exitProblem && <p className="form-error">{exitProblem}</p>}
      <p className="graph-panel-hint dim">
        选择在本卡锚定的拍播完后弹出；效果在选项点击时按序执行；改动先落画布草稿，顶栏「保存」入库。
        问询选项适合「向人物打听」：选了播完跳去的那一镜（不走连线）就回到这张卡，问完再选离开的选项。
      </p>
    </>
  );
}

/**
 * 分镜 BGM(整改计划 1.1):从素材库的音频里选一首、上传新的、试听、清除。
 * 早期作品用 MP4 封装的配乐不在音频列表里,保留显示为「当前配乐」,可以照常清除或替换。
 */
function ShotBgmField({
  projectId,
  value,
  onChange,
}: {
  projectId: string;
  value: string | null;
  onChange: (assetId: string | null) => void;
}) {
  const audio = useCreatorAssetFiles(projectId, "audio");
  const files = (audio.data?.files ?? []).filter((f) => f.url);
  const current = files.find((f) => f.assetId === value);
  const uploader = useAssetUploader({
    projectId,
    accept: AUDIO_ACCEPT,
    multiple: false,
    onUploaded: (uploaded) => {
      void audio.refetch();
      if (uploaded[0]) onChange(uploaded[0].assetId);
    },
  });
  return (
    <div className="graph-panel-field">
      本镜 BGM
      <Select
        value={value ?? ""}
        onChange={(v) => onChange(v || null)}
        options={[
          { value: "", label: "无（本镜静音）" },
          ...(value && !current ? [{ value, label: "当前配乐（早期视频封装）" }] : []),
          ...files.map((f) => ({ value: f.assetId, label: f.name })),
        ]}
      />
      {current?.url && (
        <audio className="shot-bgm-preview" src={current.url} controls preload="none" />
      )}
      <div className="graph-panel-actions">{uploader.button("上传音频", "graph-btn ghost")}</div>
      {uploader.error && <p className="form-error">{uploader.error}</p>}
      <p className="graph-panel-hint dim">
        支持 MP3、M4A、OGG,20MB 以内。循环播放；下一镜选同一首时不会重新起播，选「无」则进入该镜时停止。
      </p>
    </div>
  );
}

const ENDING_TONE_OPTIONS: { value: EndingTone | "none"; label: string }[] = [
  { value: "none", label: "不设（用主题原色）" },
  { value: "good", label: "好结局" },
  { value: "neutral", label: "普通结局" },
  { value: "bad", label: "坏结局" },
];

/** 分镜所属章的章名(ADR-064);作品没分章、没分章或指向已删的章为 null */
function chapterTitleOf(project: { chapters?: Array<{ id: string; title: string }> | null } | undefined, chapter: string | undefined): string | null {
  if (!chapter) return null;
  return project?.chapters?.find((c) => c.id === chapter)?.title ?? null;
}

/** 结局信息去掉空项;全空返回 undefined(= 清除) */
function cleanEnding(e: ShotEnding): ShotEnding | undefined {
  const out: ShotEnding = {};
  if (e.tone) out.tone = e.tone;
  if (e.hint?.trim()) out.hint = e.hint.trim();
  if (e.hintShot) out.hintShot = e.hintShot;
  if (e.recap === false) out.recap = false;
  return Object.keys(out).length ? out : undefined;
}

/** 分镜信息(标题/导演意图/玩家简介/结局信息/进镜效果/BGM) */
function ShotInfoControls({
  title: initTitle,
  intent: initIntent,
  summary: initSummary,
  ending: initEnding,
  endingTargets,
  chapterTitle,
  effects: initEffects,
  variables,
  entityName,
  projectId,
  shotId,
  storyline,
  bgmAssetId: initBgm,
  busy,
  onCommit,
}: {
  title: string;
  intent: string;
  summary: string;
  ending: ShotEnding | undefined;
  /** 关键选择候选;null = 不是结局分镜,不显示结局信息 */
  endingTargets: { value: string; label: string }[] | null;
  /** 本分镜所属章(ADR-064):有才显示「结局后不出本章结算」;null = 作品没分章或本分镜没分章 */
  chapterTitle: string | null;
  effects: VarEffect[];
  variables: VariableDecl[];
  entityName: EntityName;
  projectId: string;
  shotId: string;
  /** 当前剧情流(关键选择候选只看这条流里的选法) */
  storyline: string;
  bgmAssetId: string | null;
  busy: boolean;
  onCommit: (title: string, intent: string, summary: string, effects: VarEffect[], bgmAssetId: string | null, ending: ShotEnding | undefined) => void;
}) {
  const [bgm, setBgm] = useState<string | null>(initBgm);
  const [title, setTitle] = useState(initTitle);
  const [intent, setIntent] = useState(initIntent);
  const [summary, setSummary] = useState(initSummary);
  const [ending, setEnding] = useState<ShotEnding>(() => ({ ...initEnding }));
  const endingChanged = JSON.stringify(cleanEnding(ending) ?? null) !== JSON.stringify(initEnding ?? null);
  /** 已存的关键选择分镜不在候选里(删了选择卡、改了连线)时也留在下拉里,标明失效 */
  const hintOptions = [
    { value: "", label: "不设" },
    ...(endingTargets ?? []),
    ...(ending.hintShot && !endingTargets?.some((t) => t.value === ending.hintShot) ? [{ value: ending.hintShot, label: `${ending.hintShot}（本线走不到或已没有选择卡）` }] : []),
  ];
  // AI 起草结局提示(C4):按已保存的剧情做路径分析,推荐的关键选择只会是候选之一
  const ai = useAiDraft(() => api.creatorDraftEndingHint(projectId, { shot: shotId, storyline }));
  const targetLabel = (v: string | null) => (v ? (endingTargets?.find((t) => t.value === v)?.label ?? v) : null);
  const [effects, setEffects] = useState<VarEffect[]>(() => structuredClone(initEffects));
  const effectsChanged = JSON.stringify(effects) !== JSON.stringify(initEffects);
  const badEffects = effectsInvalid(effects, variables);
  return (
    <>
      <input
        value={title}
        maxLength={100}
        placeholder="分镜标题"
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className="graph-panel-textarea"
        rows={4}
        maxLength={2000}
        placeholder="导演意图：本镜要达成什么"
        value={intent}
        onChange={(e) => setIntent(e.target.value)}
      />
      <label className="graph-panel-hint" htmlFor="shot-summary">
        玩家简介（剧情回廊里显示，可不填）
      </label>
      <textarea
        id="shot-summary"
        className="graph-panel-textarea"
        rows={3}
        maxLength={200}
        placeholder="一两句话告诉玩家这一幕发生了什么"
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
      />
      {endingTargets ? (
        <div className="graph-panel-field">
          结局信息
          <label className="graph-panel-field">
            基调（决定结局页结局章的颜色）
            <Select
              value={ending.tone ?? "none"}
              onChange={(v) => setEnding((e) => ({ ...e, tone: v === "none" ? undefined : v }))}
              options={ENDING_TONE_OPTIONS}
            />
          </label>
          <label className="graph-panel-field">
            结局提示（玩家还有没达成的结局时显示）
            <input
              value={ending.hint ?? ""}
              maxLength={60}
              placeholder="如：若当时留在灯楼上，或许会看到不一样的灯火"
              onChange={(e) => setEnding((x) => ({ ...x, hint: e.target.value }))}
            />
          </label>
          <label className="graph-panel-field">
            关键选择所在分镜（结局页「去关键选择处」跳到这里）
            <Select
              value={ending.hintShot ?? ""}
              onChange={(v) => setEnding((e) => ({ ...e, hintShot: v || undefined }))}
              options={hintOptions}
            />
          </label>
          <p className="graph-panel-hint dim">
            候选只列本剧情流里从开始走得到、带选择卡的分镜。玩家没走到过那一幕时，结局页只显示提示文字。
          </p>
          {chapterTitle !== null && (
            <label className="style-check-field">
              <input
                type="checkbox"
                checked={ending.recap === false}
                onChange={(e) => setEnding((x) => ({ ...x, recap: e.target.checked ? false : undefined }))}
              />
              结局后不出本章结算（「{chapterTitle}」）
            </label>
          )}
          <AiDraftButton state={ai} disabled={busy} title="AI 按已保存的剧情分析各结局的选法，起草结局提示、推荐关键选择与基调，先预览再采用" />
          <AiDraftPreview
            state={ai}
            heading="AI 草稿（采用后填进上面的表单，记得保存）"
            onAdopt={(d) =>
              setEnding((e) => ({ ...e, hint: d.hint, ...(d.hintShot ? { hintShot: d.hintShot } : {}), ...(d.tone ? { tone: d.tone } : {}) }))
            }
          >
            {(d) => (
              <>
                <AiDraftField label="结局提示" value={d.hint} />
                <AiDraftField label="关键选择所在分镜" value={targetLabel(d.hintShot)} />
                <AiDraftField label="基调" value={ENDING_TONE_OPTIONS.find((o) => o.value === d.tone)?.label} />
                <span className="graph-panel-hint dim">
                  {d.candidates ? `从 ${d.candidates} 个走得到这个结局的选择处里挑` : "没有走到这个结局的选法，只起草了提示"}
                </span>
              </>
            )}
          </AiDraftPreview>
        </div>
      ) : null}
      <div className="graph-panel-field">
        进入本镜时
        <EffectListEditor effects={effects} variables={variables} entityName={entityName} onChange={setEffects} />
        <p className="graph-panel-hint dim">
          玩家每次进入本镜都会按序执行这些效果，先于第 1 拍。
        </p>
      </div>
      <ShotBgmField projectId={projectId} value={bgm} onChange={setBgm} />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={
            busy ||
            !title.trim() ||
            badEffects ||
            (title === initTitle && intent === initIntent && summary === initSummary && !effectsChanged && bgm === initBgm && !endingChanged)
          }
          title={badEffects ? "变量效果必须引用已声明变量且类型匹配" : undefined}
          onClick={() => onCommit(title.trim(), intent.trim(), summary.trim(), effects, bgm, endingTargets ? cleanEnding(ending) : initEnding)}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
      </div>
    </>
  );
}

/** 单元格编辑:只编辑一拍的一列(时长/描述/镜位/运镜/光影/对白/音效) */

/**
 * 拍级视频 Prompt 弹层(ADR-026):
 * - 状态徽标(模板/AI + 已编辑);双 textarea(分镜提示词/运动提示词)编辑即进画布草稿(edited=true)
 * - 生成走 server(模板秒回 / AI 非流式 30~90s),结果写草稿 edited=false;保存由顶栏「保存」落库
 * - 参考图行:@ 引用实体的槽位图(character=front/portrait、scene=establishing),对应 LibTV 参考图
 */
function BeatVideoPromptModal({
  projectId,
  shotId,
  shotSlug,
  beatIndex,
  beat,
  entities,
  onClose,
  onApply,
  revision,
  onRevision,
}: {
  projectId: string;
  /** 分镜 id(视频任务溯源 shotId,ADR-027) */
  shotId: string;
  shotSlug: string;
  beatIndex: number;
  beat: Beat;
  entities: CodexEntityInfo[];
  onClose: () => void;
  onApply: (index: number, next: BeatVideoPrompt | null) => void;
  revision: number;
  onRevision: (revision: number) => void;
}) {
  const generate = useCreatorBeatVideoPrompt();
  // 本地双缓冲:textarea 打字不经过草稿往返;生成完成/首挂载时从 beat 同步
  const [shotPrompt, setShotPrompt] = useState(
    beat.videoprompt?.shotPrompt ?? "",
  );
  const [motionPrompt, setMotionPrompt] = useState(
    beat.videoprompt?.motionPrompt ?? "",
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  const beatId = beat.id;
  const origin = beat.videoprompt?.origin;
  const edited = beat.videoprompt?.edited ?? false;

  // videoprompt 即刻落库:AI 生成完成与关闭弹层时写库(单字段端点,不卷入画布其它草稿),
  // 不再依赖顶栏「保存」——页面一关草稿就丢,30~90s 的 AI 结果不能这么存
  const [vpSyncError, setVpSyncError] = useState(false);
  const syncedRef = useRef(JSON.stringify(beat.videoprompt ?? null));
  const syncRevision = useRef(revision);
  const syncVideoprompt = (
    vp: BeatVideoPrompt | null,
    expected = syncRevision.current,
  ) => {
    if (!beatId) return;
    const payload = JSON.stringify(vp ?? null);
    if (payload === syncedRef.current) return;
    api
      .creatorSetBeatVideoprompt(
        projectId,
        shotSlug,
        beatId,
        vp,
        expected,
        beatIndex,
      )
      .then((result) => {
        syncRevision.current = result.revision;
        onRevision(result.revision);
        syncedRef.current = payload;
        setVpSyncError(false);
      })
      .catch(() => setVpSyncError(true));
  };
  const closeWithSync = () => {
    syncVideoprompt(beat.videoprompt ?? null);
    onClose();
  };

  // 编辑:直接更新本地 + 草稿(edited=true;origin 保留生成来源,首次手写视为 template 底稿)
  const edit = (kind: "shotPrompt" | "motionPrompt", text: string) => {
    if (kind === "shotPrompt") setShotPrompt(text);
    else setMotionPrompt(text);
    const base = beat.videoprompt ?? {
      shotPrompt: "",
      motionPrompt: "",
      origin: "template" as const,
      edited: false,
    };
    onApply(beatIndex, { ...base, [kind]: text, edited: true });
  };

  const run = async (mode: "template" | "ai") => {
    const expectedRevision = syncRevision.current;
    if (!beatId || generate.isPending) return;
    setGenError(null);
    try {
      const res = await generate.mutateAsync({
        id: projectId,
        slug: shotSlug,
        beatId,
        mode,
        beatIndex,
      });
      setShotPrompt(res.shotPrompt);
      setMotionPrompt(res.motionPrompt);
      setWarnings(res.warnings);
      const next: BeatVideoPrompt = {
        shotPrompt: res.shotPrompt,
        motionPrompt: res.motionPrompt,
        origin: mode === "ai" ? "ai" : "template",
        edited: false,
      };
      onApply(beatIndex, next);
      // 生成结果即刻落库(打字编辑则在关闭弹层时统一落库)
      syncVideoprompt(next, expectedRevision);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : "生成失败，请重试");
    }
  };

  const copy = async (kind: "shotPrompt" | "motionPrompt") => {
    const text = kind === "shotPrompt" ? shotPrompt : motionPrompt;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(kind);
    setTimeout(() => setCopied(null), 1500);
  };

  // 参考图:@ 引用实体(character 取正面/头像,scene 取定场;MAIN_IMAGE_SLOT_ORDER 同源规则)
  const refCards = useMemo(() => {
    const byToken = new Map(
      entities.flatMap(
        (e) =>
          [
            [e.name, e],
            [e.slug, e],
          ] as const,
      ),
    );
    const tokens = new Set([
      ...extractMentions(beat.description),
      ...beat.dialogue.flatMap((l) => [
        ...extractMentions(l.speaker),
        ...extractMentions(l.text),
      ]),
    ]);
    const out: Array<{
      name: string;
      type: string;
      slot: string;
      url: string | null;
    }> = [];
    for (const t of tokens) {
      const e = byToken.get(t);
      if (!e) continue;
      const slot = e.media.slots.find(
        (ms) => ms.url && MAIN_IMAGE_SLOT_ORDER.includes(ms.slot),
      );
      out.push({
        name: e.name,
        type: e.type,
        slot: slot?.slot ?? "",
        url: slot?.url ?? null,
      });
    }
    return out;
  }, [entities, beat]);

  // 一致性参考(ADR-029):本拍 @ 到的人物定妆照(锁人脸/人身)+ 场景定场图(直接当首帧)
  const consistencyRefs = useMemo(() => {
    const byToken = new Map(
      entities.flatMap(
        (e) =>
          [
            [e.name, e],
            [e.slug, e],
          ] as const,
      ),
    );
    const tokens = [
      ...extractMentions(beat.description),
      ...beat.dialogue.flatMap((l) => [
        ...extractMentions(l.speaker),
        ...extractMentions(l.text),
      ]),
    ];
    const chars: Array<{ key: string; name: string; assetId: string; variant?: string; url: string; isAnchor: boolean }> = [];
    let scene: { name: string; assetId: string; url: string } | null = null;
    const seen = new Set<string>();
    for (const t of tokens) {
      const e = byToken.get(t);
      if (!e || seen.has(e.slug)) continue;
      seen.add(e.slug);
      // 首个有图的主图槽位(url=null 的是占位 ast_*,不可当参考)
      const ms = e.media.slots.find(
        (m) => m.url && MAIN_IMAGE_SLOT_ORDER.includes(m.slot),
      );
      // 人物优先取定妆照(ADR-056),没有时取首个主图槽位;图组文件带上槽位,agent 按它取图(P-89)
      const anchor = e.type === "character" && e.media.anchor?.url ? e.media.anchor : null;
      if (anchor) {
        const variant = anchor.variant ?? undefined;
        chars.push({ key: `${anchor.assetId}|${variant ?? ""}`, name: e.name, assetId: anchor.assetId, variant, url: anchor.url!, isAnchor: true });
        continue;
      }
      if (!ms?.url) continue;
      if (e.type === "character") {
        const variant = ms.variant ?? undefined;
        chars.push({ key: `${ms.assetId}|${variant ?? ""}`, name: e.name, assetId: ms.assetId, variant, url: ms.url, isAnchor: false });
      } else if (e.type === "scene" && !scene)
        scene = { name: e.name, assetId: ms.assetId, url: ms.url };
    }
    return { chars, scene };
  }, [entities, beat]);
  // 人物参考选择:"auto"=按景别决定(近景类带本拍第一个人物的定妆照,中景及更远不带,P-88);
  // "none"=无参考;否则=指定人物(key=资产+槽位)
  const [refChoice, setRefChoice] = useState<string>("auto");
  const autoWithRef = REFERENCE_SHOT_SIZES.has(beat.shotSize);
  const pickedRef =
    refChoice === "none"
      ? undefined
      : refChoice === "auto"
        ? autoWithRef ? consistencyRefs.chars[0] : undefined
        : consistencyRefs.chars.find((c) => c.key === refChoice);
  const refAssetId = pickedRef?.assetId;
  const refVariant = pickedRef?.variant;
  // S2V 视频没有构图问题,主体参考就是它的全部画面依据:自动模式总是带第一个人物
  const videoRef = refChoice === "auto" ? consistencyRefs.chars[0] : pickedRef;

  // ---------- 视频试产(ADR-027):首帧先行(shotPrompt→首帧图→I2V);产物经资产库轮询 ----------
  const videoGen = useCreatorAssetVideo(projectId);
  const [frameAssetId, setFrameAssetId] = useState<string | null>(null);
  const [videoAssetId, setVideoAssetId] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);
  // 重开弹层恢复该拍历史任务(首帧/视频各取最新):在途的接着轮询,完成的直出产物——
  // 按 provenance.shotId+beatId 匹配;拍 id 从未保存过的旧数据不恢复(与提示词一样,本身就没落库)
  useEffect(() => {
    if (!beatId) return;
    let dead = false;
    api
      .creatorBeatAssets(projectId, shotId, beatId)
      .then(({ assets, chosenFrameId }) => {
        if (dead) return;
        // 当前首帧(首帧墙挑中的优先,整改计划 3.3);旧接口没有这个字段时取最新一张
        const frame = (chosenFrameId && assets.find((a) => a.id === chosenFrameId)) || assets.find((a) => a.kind === "image");
        const video = assets.find((a) => a.kind === "video");
        if (frame) setFrameAssetId((cur) => cur ?? frame.id);
        if (video) setVideoAssetId((cur) => cur ?? video.id);
      })
      .catch(() => {
        /* 恢复失败回落初始「未生成」态,不阻塞重新生成 */
      });
    return () => {
      dead = true;
    };
  }, [projectId, shotId, beatId]);
  const frame = useCreatorAssetWatch(projectId, frameAssetId);
  const video = useCreatorAssetWatch(projectId, videoAssetId);
  const frameInfo = frame.data ?? null;
  const videoInfo = video.data ?? null;
  const frameReady = frameInfo?.status === "ready" && !!frameInfo.url;
  // 生成中判定:有任务但状态未回(轮询间隙)也按生成中,避免生成控件闪现一瞬又消失
  const frameBusy =
    (frameAssetId !== null && frameInfo === null) ||
    frameInfo?.status === "pending" ||
    frameInfo?.status === "generating";
  const videoBusy =
    (videoAssetId !== null && videoInfo === null) ||
    videoInfo?.status === "pending" ||
    videoInfo?.status === "generating";
  const durationSec = Math.max(1, Math.round(beat.durationMs / 1000));
  // 生成方式(ADR-029):i2v=首帧图生视频;s2v=主体参考直出(需人物定妆照 + admin 配 S2V-01 路由)
  const [videoMode, setVideoMode] = useState<"i2v" | "s2v">("i2v");
  // 渠道 prompt 上限 2000 字符(MiniMax);超长给压缩指引而不是直接报错
  const motionTooLong = motionPrompt.length > 2000;

  const genFrame = async () => {
    if (!shotPrompt.trim() || frame.isFetching) return;
    setVideoErr(null);
    try {
      const res = await api.creatorGenerateAsset(projectId, {
        kind: "image",
        prompt: shotPrompt.slice(0, 2000),
        skill: "shot.beat.frame",
        width: 1536,
        height: 1024,
        shotId,
        beatId: beatId ?? undefined,
        durationSec,
        // ADR-029:带上人物定妆照参考(subject_reference),跨分镜锁人脸/人身
        referenceAssetId: refAssetId,
        referenceVariant: refAssetId ? refVariant : undefined,
      });
      setFrameAssetId(res.id);
    } catch (err) {
      setVideoErr(err instanceof Error ? err.message : "首帧生成失败，请重试");
    }
  };

  const genVideo = async () => {
    // i2v:首帧图生视频(构图准);s2v:主体参考直出(S2V-01 锁人脸,无需首帧)
    if (videoMode === "i2v" && (!frameAssetId || !frameReady)) return;
    if (videoMode === "s2v" && !videoRef) return;
    if (motionTooLong) return;
    setVideoErr(null);
    try {
      const res = await videoGen.mutateAsync({
        prompt: motionPrompt.slice(0, 2000),
        firstFrameAssetId:
          videoMode === "i2v" ? (frameAssetId ?? undefined) : undefined,
        subjectRefAssetId: videoMode === "s2v" ? videoRef?.assetId : undefined,
        subjectRefVariant: videoMode === "s2v" ? videoRef?.variant : undefined,
        skill: "video.beat",
        durationSec: durationSec > 6 ? 10 : 6,
        shotId,
        beatId: beatId ?? undefined,
      });
      setVideoAssetId(res.id);
    } catch (err) {
      setVideoErr(
        err instanceof Error ? err.message : "视频任务创建失败，请重试",
      );
    }
  };

  return (
    <Modal
      title={`第 ${beatIndex + 1} 拍 · 视频 Prompt`}
      onClose={closeWithSync}
      width={680}
    >
      <div className="vp-modal">
        <div className="vp-status">
          <span
            className={`vp-badge lg o-${origin ?? "none"}${edited ? " edited" : ""}`}
          >
            {origin === "ai"
              ? "AI 生成"
              : origin === "template"
                ? "自动拼接"
                : "未生成"}
            {edited ? " · 已编辑" : ""}
          </span>
          <span className="hint">
            {(beat.durationMs / 1000).toFixed(1)}s ·
            快照不随源字段联动，可随时重新生成
          </span>
        </div>

        <label className="vp-label">
          分镜提示词（画面定格描述）
          <button
            type="button"
            className="graph-btn ghost"
            disabled={!shotPrompt}
            onClick={() => void copy("shotPrompt")}
          >
            {copied === "shotPrompt" ? "已复制" : "复制"}
          </button>
        </label>
        <AutoTextarea
          className="vp-text"
          rows={5}
          maxLength={20000}
          value={shotPrompt}
          placeholder="点下方「自动拼接」聚合本拍信息生成；或直接手写。"
          onChange={(e) => edit("shotPrompt", e.target.value)}
        />

        <label className="vp-label">
          视频运动提示词（运动/时间轴文档）
          <button
            type="button"
            className="graph-btn ghost"
            disabled={!motionPrompt}
            onClick={() => void copy("motionPrompt")}
          >
            {copied === "motionPrompt" ? "已复制" : "复制"}
          </button>
        </label>
        <AutoTextarea
          className="vp-text"
          rows={10}
          maxLength={20000}
          value={motionPrompt}
          placeholder="「自动拼接」后两栏同文；「✨ AI 生成」会展开为分段运动文档（含禁止/约束/站位）。"
          onChange={(e) => edit("motionPrompt", e.target.value)}
        />

        {refCards.length > 0 && (
          <div className="vp-refs">
            <span className="vp-label-inline" title={TERMS.slot}>
              参考图 · 本拍 @ 引用实体的已采纳图（人物参考/场景首帧取自这里）
            </span>
            <span className="vp-term">{TERMS.slot}</span>
            <div className="vp-ref-row">
              {refCards.map((r) =>
                r.url ? (
                  <figure
                    key={r.name}
                    className="vp-ref"
                    title={`${r.name} · ${slotLabel(r.slot)}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
                    <img src={r.url} alt={r.name} />
                    <figcaption>
                      {r.name}
                      <em>{slotLabel(r.slot)}</em>
                    </figcaption>
                  </figure>
                ) : (
                  <span
                    key={r.name}
                    className="vp-ref empty"
                    title="该实体尚无已采纳图片"
                  >
                    {r.name}：无图
                  </span>
                ),
              )}
            </div>
          </div>
        )}

        {warnings.length > 0 && (
          <ul className="vp-warnings">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {genError && <p className="form-error">{genError}</p>}

        {/* 视频试产(ADR-027):首帧先行两段任务;产物直出资产库 */}
        <div className="vp-video">
          <span className="vp-label-inline">
            视频试产（首帧先行；无声 MP4，随渠道计费）
          </span>
          <span className="vp-term">{TERMS.frame}</span>
          <div className="vp-video-row">
            <span className="vp-video-cell">
              <b>① 首帧</b>
              {/* 参考选择常驻(非生成中):已有首帧时也能换参考/改用定场图,再点重生成 */}
              {!frameBusy && (
                <>
                  {consistencyRefs.chars.length > 0 && (
                    <label
                      className="vp-ref-row"
                      title="以定妆照为人物参考生成首帧，跨分镜锁定人脸/人身（MiniMax subject_reference）"
                    >
                      人物参考
                      <Select
                        size="sm"
                        value={refChoice}
                        onChange={setRefChoice}
                        options={[
                          {
                            value: "auto",
                            label: autoWithRef
                              ? `自动（${consistencyRefs.chars[0]!.name}${consistencyRefs.chars[0]!.isAnchor ? " 定妆照" : " 主图"}）`
                              : `自动（${beat.shotSize}不带参考，保构图）`,
                          },
                          ...consistencyRefs.chars.map((c) => ({
                            value: c.key,
                            label: `${c.name}${c.isAnchor ? " 定妆照" : " 主图（未设定妆照）"}`,
                          })),
                          { value: "none", label: "无参考" },
                        ]}
                      />
                    </label>
                  )}
                  {consistencyRefs.scene && (
                    <button
                      type="button"
                      className="graph-btn ghost"
                      title="不消耗生成，直接复用场景定场图当首帧（同场景构图一致）"
                      onClick={() =>
                        setFrameAssetId(consistencyRefs.scene!.assetId)
                      }
                    >
                      用「{consistencyRefs.scene.name}」定场图当首帧
                    </button>
                  )}
                </>
              )}
              {!frameAssetId && !frameBusy && (
                <button
                  type="button"
                  className="graph-btn"
                  disabled={!shotPrompt.trim()}
                  onClick={() => void genFrame()}
                >
                  用分镜提示词生成首帧
                </button>
              )}
              {frameBusy && <span className="hint">生成中…（约 1~2 分钟）</span>}
              {frameInfo?.status === "failed" && (
                <>
                  <span className="form-error">
                    {String(frameInfo.meta?.error ?? "首帧失败")}
                  </span>
                  <button
                    type="button"
                    className="graph-btn ghost"
                    onClick={() => void genFrame()}
                  >
                    重新生成
                  </button>
                </>
              )}
              {frameReady && (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出 */}
                  <img className="vp-frame" src={frameInfo.url!} alt="首帧" />
                  <button
                    type="button"
                    className="graph-btn ghost"
                    onClick={() => void genFrame()}
                  >
                    重生成
                  </button>
                </>
              )}
            </span>
            <span className="vp-video-cell">
              <b>② 视频（{durationSec > 6 ? 10 : 6}s）</b>
              {/* 生成控件常驻(非生成中):已有产物/失败后也能换方式重出,不困死在一版上 */}
              {videoBusy ? (
                <span className="hint">
                  生成中…（约 1~3 分钟；可关弹层稍后到任务队列/资产库看）
                </span>
              ) : (
                <>
                  <span
                    className="vp-ref-row"
                    role="radiogroup"
                    aria-label="视频生成方式"
                  >
                    <label
                      className="vp-ref-row"
                      title="以首帧图为底做图生视频，构图准"
                    >
                      <input
                        type="radio"
                        name="video-mode"
                        checked={videoMode === "i2v"}
                        onChange={() => setVideoMode("i2v")}
                      />
                      首帧 I2V
                    </label>
                    <label
                      className="vp-ref-row"
                      title="以定妆照为人物参考直出视频（S2V-01，锁人脸；需 admin 配 S2V-01 视频路由）"
                      style={!videoRef ? { opacity: 0.5 } : undefined}
                    >
                      <input
                        type="radio"
                        name="video-mode"
                        checked={videoMode === "s2v"}
                        disabled={!videoRef}
                        onChange={() => setVideoMode("s2v")}
                      />
                      主体参考 S2V
                    </label>
                  </span>
                  {videoMode === "s2v" && !videoRef && (
                    <span className="hint">
                      本拍没有可引用的人物定妆照——先在①人物参考里选定，或到设定集生成
                    </span>
                  )}
                  <button
                    type="button"
                    className="graph-btn primary"
                    disabled={
                      (videoMode === "i2v" ? !frameReady : !videoRef) ||
                      motionTooLong ||
                      videoGen.isPending
                    }
                    title={
                      motionTooLong
                        ? "运动提示词超过渠道 2000 字符上限，先压缩"
                        : videoMode === "i2v"
                          ? "首帧就绪后出视频"
                          : "以定妆照直出视频（锁人脸）"
                    }
                    onClick={() => void genVideo()}
                  >
                    {videoGen.isPending
                      ? "提交中…"
                      : videoAssetId
                        ? "🎬 重新生成"
                        : "🎬 生成视频"}
                  </button>
                </>
              )}
              {motionTooLong && (
                <span className="form-error">
                  运动提示词 {motionPrompt.length} 字，超渠道 2000 上限，请先压缩
                </span>
              )}
              {videoInfo?.status === "ready" && videoInfo.url && (
                <>
                  <video
                    className="vp-player"
                    src={videoInfo.url}
                    controls
                    muted
                    playsInline
                  />
                  <a
                    className="graph-btn ghost"
                    href={`/create/assets?projectId=${projectId}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    到资产库查看
                  </a>
                </>
              )}
              {videoInfo?.status === "failed" && (
                <span className="form-error">
                  {String(videoInfo.meta?.error ?? "视频生成失败")}
                </span>
              )}
            </span>
          </div>
          {videoErr && <p className="form-error">{videoErr}</p>}
        </div>

        <div className="vp-actions">
          <span className="hint">
            生成结果即刻落库，重开弹层可恢复本拍首帧/视频；文本编辑关闭弹层时保存
          </span>
          <div>
            <button
              type="button"
              className="graph-btn"
              disabled={generate.isPending}
              onClick={() => void run("template")}
            >
              {generate.isPending && generate.variables?.mode === "template"
                ? "拼接中…"
                : "⚙ 自动拼接"}
            </button>
            <button
              type="button"
              className="graph-btn primary"
              disabled={generate.isPending}
              title="M3 生成双提示词（展开分段运动文档），预计 30~90 秒"
              onClick={() => void run("ai")}
            >
              {generate.isPending && generate.variables?.mode === "ai"
                ? "AI 生成中（30~90s）…"
                : "✨ AI 生成"}
            </button>
          </div>
        </div>
        {vpSyncError && (
          <p className="form-error">
            视频提示词自动落库失败——画布顶栏「保存」可兜底，或稍后重开弹层重试
          </p>
        )}
      </div>
    </Modal>
  );
}

function CellControls({
  beat,
  field,
  entities,
  busy,
  onCommit,
}: {
  beat: Beat;
  field: BeatField;
  entities: CodexEntityInfo[];
  busy: boolean;
  onCommit: (value: Beat[BeatField], extra?: Partial<Beat>) => void;
}) {
  const [durationSec, setDurationSec] = useState(beat.durationMs / 1000);
  const [text, setText] = useState(() =>
    field === "description"
      ? beat.description
      : field === "lighting"
        ? beat.lighting
        : field === "sfx"
          ? beat.sfx
          : "",
  );
  const [enumVal, setEnumVal] = useState<string>(
    field === "shotSize"
      ? beat.shotSize
      : field === "cameraMove"
        ? beat.cameraMove
        : field === "transition"
          ? (beat.transition ?? "fade")
          : "",
  );
  const [moveNote, setMoveNote] = useState(beat.cameraMoveNote ?? "");
  const [dialogue, setDialogue] = useState<Beat["dialogue"]>(beat.dialogue);
  // 人名题卡(ADR-063 C6):空 = 不设;头衔空 = 用图鉴头衔
  const [cardEntity, setCardEntity] = useState(beat.card?.entity ?? "");
  const [cardTitle, setCardTitle] = useState(beat.card?.title ?? "");
  const characters = entities.filter((e) => e.type === "character");
  const cardOf = (): Beat["card"] =>
    cardEntity
      ? { entity: cardEntity, ...(cardTitle.trim() ? { title: cardTitle.trim() } : {}) }
      : undefined;

  const originText =
    field === "description"
      ? beat.description
      : field === "lighting"
        ? beat.lighting
        : field === "sfx"
          ? beat.sfx
          : "";
  const entityNames = new Set(entities.flatMap((e) => [e.slug, e.name]));
  const dirty = (() => {
    switch (field) {
      case "durationMs":
        return Math.round(durationSec * 1000) !== beat.durationMs;
      case "shotSize":
        return enumVal !== beat[field];
      case "transition":
        return enumVal !== (beat.transition ?? "fade");
      case "cameraMove":
        return (
          enumVal !== beat.cameraMove ||
          (moveNote.trim() || undefined) !== beat.cameraMoveNote
        );
      case "dialogue":
        return JSON.stringify(dialogue) !== JSON.stringify(beat.dialogue);
      case "card":
        return JSON.stringify(cardOf() ?? null) !== JSON.stringify(beat.card ?? null);
      default:
        return text !== originText;
    }
  })();

  const invalidDialogue =
    field === "dialogue" &&
    dialogue.some((l) => !l.text.trim() || !l.speaker.trim());
  const invalidDuration = field === "durationMs" && !(durationSec >= 0.1);

  const unknownMentions = new Set<string>();
  if (field === "description") {
    for (const t of extractMentions(text))
      if (!entityNames.has(t)) unknownMentions.add(t);
  }
  if (field === "dialogue") {
    for (const line of dialogue) {
      for (const t of [
        ...extractMentions(line.speaker),
        ...extractMentions(line.text),
      ])
        if (!entityNames.has(t)) unknownMentions.add(t);
    }
  }

  const commit = () => {
    switch (field) {
      case "durationMs":
        onCommit(Math.max(100, Math.round(durationSec * 1000)));
        break;
      case "shotSize":
        onCommit(enumVal as Beat[typeof field]);
        break;
      case "transition":
        // 缺省即淡入淡出:选回 fade 时清掉字段,保持旧数据形状
        onCommit(enumVal === "fade" ? undefined : (enumVal as BeatTransition));
        break;
      case "cameraMove":
        onCommit(enumVal as Beat[typeof field], {
          cameraMoveNote: moveNote.trim() || undefined,
        });
        break;
      case "dialogue":
        onCommit(dialogue);
        break;
      case "card":
        onCommit(cardOf());
        break;
      default:
        onCommit(text);
    }
  };

  return (
    <>
      {field === "durationMs" && (
        <label className="graph-panel-field">
          时长（秒）
          <input
            type="number"
            min={0.1}
            step={0.5}
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
          />
        </label>
      )}
      {field === "shotSize" && (
        <label className="graph-panel-field">
          镜位
          <Select
            value={enumVal}
            onChange={setEnumVal}
            options={SHOT_SIZES.map((s) => ({ value: s, label: s }))}
          />
        </label>
      )}
      {field === "transition" && (
        <label className="graph-panel-field">
          进入这一拍时的画面过渡
          <Select
            value={enumVal}
            onChange={setEnumVal}
            options={TRANSITIONS.map((v) => ({
              value: v,
              label: TRANSITION_LABEL[v],
            }))}
          />
        </label>
      )}
      {field === "card" && (
        <>
          <label className="graph-panel-field">
            这一拍亮谁的人名题卡
            <Select
              value={cardEntity}
              onChange={setCardEntity}
              options={[
                { value: "", label: "不设" },
                ...characters.map((e) => ({ value: e.slug, label: e.name })),
              ]}
            />
          </label>
          <label className="graph-panel-field">
            这一刻的头衔（20 字内，可不填）
            <input
              maxLength={20}
              disabled={!cardEntity}
              placeholder={
                characters.find((e) => e.slug === cardEntity)?.player?.title
                  ? `不填就用图鉴头衔：${characters.find((e) => e.slug === cardEntity)!.player!.title}`
                  : "如：新任大理寺少卿"
              }
              value={cardTitle}
              onChange={(e) => setCardTitle(e.target.value)}
            />
          </label>
          <p className="graph-panel-hint">
            每次播到这一拍都会亮出题卡（样式同出场卡），不受图鉴开关影响；这位人物在这一拍不再自动亮出场卡。
          </p>
          {characters.length === 0 && (
            <p className="graph-panel-hint dim">设定集里还没有人物。</p>
          )}
        </>
      )}
      {field === "cameraMove" && (
        <>
          <label className="graph-panel-field">
            运镜（受控词表）
            <Select
              value={enumVal}
              onChange={setEnumVal}
              options={CAMERA_MOVES.map((s) => ({ value: s, label: s }))}
            />
          </label>
          <label className="graph-panel-field">
            运镜描述（完整表达方向/节奏/目标，进视频 prompt）
            <textarea
              className="graph-panel-textarea"
              rows={3}
              maxLength={500}
              placeholder="如：缓推至顾晚秋面部特写，同步轻微右摇，末段定格两秒"
              value={moveNote}
              onChange={(e) => setMoveNote(e.target.value)}
            />
          </label>
        </>
      )}
      {field === "description" && (
        <MentionTextarea
          rows={6}
          maxLength={2000}
          placeholder="情节描述（输入 @ 引用资产；自动布局展示关联卡）"
          value={text}
          onChange={setText}
          entities={entities}
        />
      )}
      {field === "lighting" && (
        <textarea
          className="graph-panel-textarea"
          rows={4}
          maxLength={2000}
          placeholder="光影氛围（如：顶光，硬阴影，雾气泛蓝）"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      {field === "sfx" && (
        <input
          maxLength={500}
          placeholder="音效（如：远处汽笛，由远及近）"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      {field === "dialogue" && (
        <>
          {dialogue.map((line, i) => (
            <div key={i} className="graph-panel-row beat-line-edit">
              <MentionInput
                value={line.speaker}
                maxLength={100}
                placeholder="说话人"
                entities={entities}
                onChange={(speaker) =>
                  setDialogue(
                    dialogue.map((l, j) => (j === i ? { ...l, speaker } : l)),
                  )
                }
              />
              <MentionInput
                value={line.text}
                maxLength={2000}
                placeholder="台词"
                entities={entities}
                onChange={(text) =>
                  setDialogue(
                    dialogue.map((l, j) => (j === i ? { ...l, text } : l)),
                  )
                }
              />
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setDialogue(dialogue.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="graph-panel-actions">
            <button
              type="button"
              className="graph-btn"
              disabled={dialogue.length >= 8}
              onClick={() =>
                setDialogue([...dialogue, { id: newContentId("line"), speaker: "旁白", text: "" }])
              }
            >
              ➕ 加一句
            </button>
          </div>
          <p className="graph-panel-hint">说话人可 @角色名；旁白填「旁白」。</p>
        </>
      )}
      {unknownMentions.size > 0 && (
        <p className="form-error">
          未知引用：{[...unknownMentions].map((t) => `@${t}`).join("、")}
          （不在设定集，保存会被拦截）
        </p>
      )}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !dirty || invalidDialogue || invalidDuration}
          onClick={commit}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
      </div>
      <p className="graph-panel-hint dim">
        面板内的修改先落在画布草稿，顶栏「保存」才写入数据库。
      </p>
    </>
  );
}
