"use client";

/**
 * 分镜页(方案「分镜画布新布局」,ADR-080):一张全屏节点画布,不分屏。
 * - 节点按带排布,打开即整齐(shot-layout.ts);拖动节拍即重排;连线直接写进字段(canvas-model 的连线规则);
 * - 单击只选中(?node=),底部中间出现选中浮条;双击或回车打开编辑弹层(?edit=);
 * - 改动是带旧值的小操作,停手约 1 秒自动保存(use-shot-session.ts);⌘Z / ⇧⌘Z 撤销重做;
 * - 顶栏右侧是保存状态,点开是恢复点;开了多语言的作品,旁边是编辑语言切换,切到译文时结构不能改;
 * - 快捷键只在焦点位于画布或弹层里时起作用(焦点在 AI 小秘书面板里不响应),⌘J 留给小秘书。
 * - 第 2A 期:画布板上的图片节点(画面带、草稿)、节拍的首帧尾帧参考三个口(按这一拍的模型亮灭,用不上的线标琥珀色)、
 *   AI 图片节点自动接上的人物参考(虚线,可移除);从画面口拖到空白处或点口上的标签弹出「接入」菜单,图片文件可以直接拖到口上。
 * - 第 2B 期:节拍的「指定成片」口和视频节点(口上的由 Beat.video 画出,画布板上的是草稿);资产栏的视频拖到节拍卡上 = 设为指定成片,
 *   拖到空白处 = 放一个草稿视频节点。
 * - 第 6 期:手机上不是画布,换成 phone/ 里的列表和全屏详情;保存、撤销、上传、生成仍都在这个文件里。
 * 第 2B 期切换:旧分镜页(分镜表、侧滑面板、关系视图、提示词弹窗)删除,这一页换到原地址。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTransitionRouter } from "next-view-transitions";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import {
  Background,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api } from "@actiwave/api/client";
import {
  creatorProjectsQueryRoot,
  useCreatorProject,
  useCreatorProjectGraph,
  useCreatorStorylines,
  useCreatorTextModels,
  useCreatorVideoModels,
  type RestorePointSummary,
} from "@actiwave/api/react";
import { ASSISTANT_CUE_KINDS, type AssetFile } from "@actiwave/api";
import { Beat, ChoiceCard, boardSrcKey, newContentId, reachableShots, type AssetRef, type BoardNode, type BoardSrc, type IdleClip, type Shot } from "@actiwave/dsl";
import {
  KINDS,
  LAYERS,
  addNodeOps,
  addVideoDraftOps,
  beatVideoState,
  removeVideoNodeOps,
  replaceVideoOps,
  setBeatVideoOps,
  unwireVideoOps,
  wireVideoOps,
  videoNodeAsset,
  wiredVideoBeat,
  wiredVideoNodeId,
  beatGenSettings,
  beatPortStates,
  beatVideoPromptOf,
  nextBeatGen,
  connectImageOps,
  creatableFrom,
  deleteOp,
  disconnectImageOps,
  nodeImagePromptOf,
  removeAutoRefOps,
  removeNodeOps,
  duplicateBeatOps,
  estimateText,
  formatNodeRef,
  joinShotDoc,
  removeBeatOps,
  insertOp,
  moveToIndexOp,
  parseNodeRef,
  sameNode,
  setOp,
  shotCanvas,
  shotEdgeRule,
  shotIssues,
  splitPortId,
  type BeatGenSettings,
  type BeatPortsView,
  type CanvasEdge,
  type GenVideoModel,
  type WorkVideoDefaults,
  type ImagePortRef,
  type NodeRef,
  type OpTarget,
  type PortModel,
  type ShotDoc,
  type ShotOp,
} from "@actiwave/canvas-model";
import { DEFAULT_THEME } from "@actiwave/theme";
import { CanvasStackNav } from "@/components/canvas-stack";
import { Island, IslandButton, IslandMenu, IslandSep } from "@/components/canvas-island";
import { ViewIsland } from "@/components/canvas-view-island";
import { EditLangSwitch, useEditLang } from "@/components/edit-language";
import { Loading } from "@/components/loading";
import { islandFrameProps } from "@/lib/island-theme";
import { useFormFactor } from "@/lib/form-factor";
import { useAssistantDockWidth } from "@/lib/assistant-dock";
import { useAssistantFocus, type FocusItem } from "@/lib/assistant-focus";
import { langName } from "@/lib/localization";
import { useTranslationDesk } from "@/lib/translation-desk";
import { playedGraph } from "../../../route/route-view";
import { codexTypeLabel } from "../../../codex/codex-parts";
import { AssetPickerOverlay } from "../../../codex/asset-picker";
import { VIDEO_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { pickAsset, usePickedAsset } from "@/lib/asset-drag";
import { canvasSearch, readCanvasUrl, shotPageHref } from "./canvas-url";
import { BEAT_STATUS_LABEL, staleVoices, useBeatMedia } from "./beat-media";
import { editorOf, siblingsOf, nodeLabel, variableLabel, type ConnAdd } from "./connections";
import { EditModal, type BeatVideoAction, type EditModalProps } from "./edit-modal";
import { useBoardVideos } from "./board-videos";
import type { EditorEnv } from "./editor-kit";
import { useVoiceJobs } from "./use-voice-jobs";
import { layoutShot, readingOrder, type PlacedNode } from "./shot-layout";
import { ShotNodeEnvContext, shotNodeTypes, type BeatImagePort, type BeatPortsData, type ShotNodeEnv } from "./shot-nodes";
import { entityCardOf, entityHasImage, useBoardImages } from "./board-images";
import { FloatMenu, type FloatItem } from "./float-menu";
import { SaveStatusButton, type SavePanelProps, restorePointsKey, RESTORE_REASON_LABEL, formatPointTime } from "./restore-panel";
import { SelectionBar } from "./selection-bar";
import { useShotSession, type Refusal } from "./use-shot-session";
import { genKey, useBoardGenerate, type GenTarget } from "./use-board-generate";
import { usePromptWrites, type PromptEnv } from "./use-prompt-writes";
import { saveGenDefaults, withGenDefault } from "@/lib/gen-defaults";
import { GenConfirm, modelsFitting, type GenConfirmProps } from "./gen-confirm";
import { GenSettingsAside } from "./gen-settings";
import type { PhoneApi } from "./phone/phone-api";
import { PhoneHistory } from "./phone/phone-history";
import { PhoneView } from "./phone/phone-view";

const REF_LAYER_KEY = (projectId: string) => `actiwave.shotCanvas.refs.${projectId}`;
/** 资产栏拖出视频卡的类型名(ADR-051,lib/asset-drag.ts) */
const VIDEO_DRAG_MIME = "application/x-actiwave-asset-video";
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** 选择卡和选项的新 id(EntityId:小写字母开头) */
function freshId(prefix: "ch" | "opt"): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** 节点种类 → React Flow 的卡片类型 */
function flowType(p: PlacedNode): keyof typeof shotNodeTypes {
  if (p.node.ref.kind === "video") return "video";
  switch (p.node.band) {
    case "axis": return "beat";
    case "interaction": return "choice";
    case "entry":
    case "exit": return "portal";
    case "reference": return "ref";
    case "image":
    case "draft": return "image";
  }
}

const IMAGE_PORTS: ReadonlySet<string> = new Set(["first", "last", "refs"]);
const PORT_NAME: Record<BeatImagePort, string> = { first: "首帧", last: "尾帧", refs: "参考图" };

/** 画布上的线落在哪个画面口(节拍的首帧尾帧参考图、AI 图的参考口);不是画面口返回 undefined */
function imagePortOf(to: { node: NodeRef; port: string }): ImagePortRef | undefined {
  if (to.node.kind === "beat" && IMAGE_PORTS.has(to.port)) return { beat: to.node.id, port: to.port as BeatImagePort };
  if (to.node.kind === "image" && to.port === "refs") return { node: to.node.id, port: "refs" };
  return undefined;
}

/** 端口亮灭 → 卡片上画的样子 */
function portsData(v: BeatPortsView): BeatPortsData {
  const one = (p: BeatPortsView["first"]) => ({
    enabled: p.enabled,
    ...(p.reason ? { reason: p.reason } : {}),
    used: p.used,
    limit: p.limit,
    warn: Object.keys(p.unusable).length > 0,
    idle: p.idle,
  });
  return { ...(v.model ? { modelLabel: v.model.label } : {}), first: one(v.first), last: one(v.last), refs: one(v.refs), ...(v.choose ? { choose: v.choose } : {}) };
}

/** 拖动、删除这类结构改动在这几种情况下不能做 */
export interface Lock {
  reason: string | null;
}

export function ShotCanvasPage({ projectId, shotId }: { projectId: string; shotId: string }) {
  const s = useShotSession(projectId, shotId);
  const { data: project } = useCreatorProject(projectId);
  const { data: graphData } = useCreatorProjectGraph(projectId);
  const { data: lineList } = useCreatorStorylines(projectId);
  const lines = useMemo(() => lineList?.storylines ?? [], [lineList]);
  const lineGraphs = useQueries({
    queries: lines.map((l) => ({
      queryKey: [...creatorProjectsQueryRoot, projectId, "graph", l.slug],
      queryFn: () => api.creatorProjectGraph(projectId, l.slug),
      refetchOnWindowFocus: false,
    })),
  });
  const search = useSearchParams();
  const pathname = usePathname() ?? "";
  const router = useTransitionRouter();
  const qc = useQueryClient();
  const formFactor = useFormFactor();
  // 弹层与确认框的遮罩只盖内容区:小秘书停靠时让出它那一列(shot-canvas.css)
  const assistantWidth = useAssistantDockWidth();
  const pageStyle = { "--assistant-dock-width": `${assistantWidth}px` } as CSSProperties;
  const phone = formFactor === "phone";
  /** 手机上不是画布:竖屏是列表和全屏详情,横屏只看(方案第 6 期,phone/) */
  const land = formFactor === "phone-l";
  const onPhone = phone || land;
  const editLangRaw = useEditLang(projectId, project?.languages);
  // 切换语言前先把还没发出的改动发完(方案:不再要求「先保存草稿」)
  const editLang = useMemo(
    () => ({
      ...editLangRaw,
      setLang: (lang: string | null) => {
        void s.flush().then(() => editLangRaw.setLang(lang));
      },
    }),
    [editLangRaw, s],
  );

  // ---------- 预览恢复点:画布换成那一版,只读 ----------
  const [preview, setPreview] = useState<{ point: RestorePointSummary; shot: ShotDoc } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const openPreview = useCallback(
    async (point: RestorePointSummary) => {
      setPreviewError(null);
      try {
        const detail = await api.creatorShotRestorePoint(projectId, shotId, point.id);
        setPreview({ point, shot: joinShotDoc(detail.shot, detail.board) });
      } catch (err) {
        setPreviewError(err instanceof Error ? err.message : "读不到这个恢复点");
      }
    },
    [projectId, shotId],
  );
  const restore = useCallback(
    async (point: RestorePointSummary) => {
      await s.flush();
      const result = await api.creatorShotRestore(projectId, shotId, point.id);
      s.reset(result);
      setPreview(null);
      void qc.invalidateQueries({ queryKey: restorePointsKey(projectId, shotId) });
    },
    [projectId, shotId, s, qc],
  );

  const view = s.session?.view;
  const shown = preview?.shot ?? view;
  const lockReason = preview
    ? "正在预览恢复点，只能看"
    : land
      ? "横屏只能看，把手机竖过来改"
      : editLang.lang
        ? `正在改${langName(editLang.lang)}译文，结构切回原文再改`
        : null;
  const locked = lockReason !== null;

  // ---------- 画布内容 ----------
  // 设定卡(带外观里的图:算自动接上的人物参考、设定图连线要用)
  const codex = useMemo(() => s.entities.map(entityCardOf), [s.entities]);
  const variables = useMemo(() => project?.variables ?? [], [project]);
  const shotSummaries = useMemo(() => graphData?.shots ?? [], [graphData]);
  const graphsReady = lineGraphs.every((q) => q.data);
  const ctxShots = useMemo(() => {
    const gotos = new Map<string, string[]>();
    for (const l of graphData?.choiceLines ?? []) gotos.set(l.fromShot, [...(gotos.get(l.fromShot) ?? []), l.toShot]);
    return shotSummaries.map((sh) => ({ id: sh.id, title: sh.title, choices: [{ options: (gotos.get(sh.id) ?? []).map((g) => ({ goto: g })) }] }));
  }, [shotSummaries, graphData]);
  // lineGraphs 每次渲染都是新数组:按各条线数据的更新时间认它变没变
  const graphsStamp = lineGraphs.map((q) => q.dataUpdatedAt).join(",");
  const graphsRef = useRef(lineGraphs);
  graphsRef.current = lineGraphs;
  const storylines = useMemo(
    () => lines.flatMap((l, i) => {
      const d = graphsRef.current[i]?.data;
      return d?.graph ? [{ id: l.slug, graph: playedGraph(d.graph, d.shots, d.route) }] : [];
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, graphsStamp],
  );
  const canvas = useMemo(
    () => (shown ? shotCanvas(shown, { shots: ctxShots, storylines, codex, variables }) : null),
    [shown, ctxShots, storylines, codex, variables],
  );
  const [showRefs, setShowRefs] = useState(true);
  useEffect(() => {
    try {
      setShowRefs(localStorage.getItem(REF_LAYER_KEY(projectId)) !== "off");
    } catch {
      setShowRefs(true);
    }
  }, [projectId]);
  const toggleRefs = useCallback(() => {
    setShowRefs((on) => {
      try {
        localStorage.setItem(REF_LAYER_KEY(projectId), on ? "off" : "on");
      } catch {
        // 存不下就只在本页有效
      }
      return !on;
    });
  }, [projectId]);
  const placed = useMemo(() => {
    if (!canvas || !shown) return [];
    const nameOf = (id: string) => codex.find((c) => c.id === id)?.name;
    // 实体变量显示人物名(顾晚秋.trust),不露设定集 id
    // 关掉引用层时,画面口上接着的设定图留着(那是生成时要送出去的图)
    const nodes = (showRefs ? canvas.nodes : canvas.nodes.filter((n) => n.band !== "reference" || n.wired)).map((n) =>
      n.ref.kind === "variable" ? { ...n, label: variableLabel(n.ref.id, nameOf) } : n,
    );
    return layoutShot({
      nodes,
      anchors: new Map(shown.choices.map((c) => [c.id, c.anchorBeat])),
      optionCounts: new Map(shown.choices.map((c) => [c.id, c.options.length])),
      durations: new Map(shown.beats.map((b) => [b.id, b.durationMs])),
    });
  }, [canvas, shown, showRefs, codex]);
  const placedByKey = useMemo(() => new Map(placed.map((p) => [p.key, p])), [placed]);
  const order = useMemo(() => readingOrder(placed), [placed]);

  const media = useBeatMedia(projectId, shown);
  const images = useBoardImages(projectId, shotId, shown, s.entities);
  const videos = useBoardVideos(projectId);
  // AI 图片出好时,平台把先出好的那张写进画布(ADR-094):手上的内容还没有它,就重新拉一次
  const { catchUp } = s;
  const arrived = (shown?.board.nodes ?? []).flatMap((n) => (n.kind === "imageAi" && !n.picked ? images.aiNode(n.id).arrived ?? [] : [])).join();
  useEffect(() => {
    if (arrived) void catchUp().catch(() => undefined);
  }, [arrived, catchUp]);
  /** 文件图片节点在素材库里的名字(弹层标题、连接栏) */
  const imageName = useCallback(
    (nodeId: string) => {
      const node = shown?.board.nodes.find((n) => n.id === nodeId);
      return node?.kind === "image" ? images.nameOfAsset(node.asset) : undefined;
    },
    [shown, images],
  );
  // 这一拍用的视频模型:拍上单独选的 → 作品生成默认 → 后台的(第 2B 期,和服务端受理时同一个顺序);
  // 模型列表没读到时口都亮着
  const videoModels = useCreatorVideoModels();
  const genModels = useMemo<GenVideoModel[]>(() => videoModels.data?.items ?? [], [videoModels.data]);
  const portModels = useMemo<PortModel[]>(() => genModels.filter((m) => !m.offline).map((m) => ({ key: m.key, label: m.label, caps: m.capabilities })), [genModels]);
  const workGen = useMemo<WorkVideoDefaults>(() => project?.genDefaults ?? {}, [project?.genDefaults]);
  const genSettings = useMemo(() => {
    const out = new Map<string, BeatGenSettings>();
    if (!shown) return out;
    for (const b of shown.beats) out.set(b.id, beatGenSettings(shown, b.id, genModels, workGen));
    return out;
  }, [shown, genModels, workGen]);
  const portViews = useMemo(() => {
    const out = new Map<string, BeatPortsView>();
    if (!shown) return out;
    for (const b of shown.beats) {
      const m = genModels.length > 0 ? genSettings.get(b.id)?.model : undefined;
      out.set(b.id, beatPortStates(shown, b.id, m ? { key: m.key, label: m.label, caps: m.capabilities } : undefined, portModels));
    }
    return out;
  }, [shown, genModels, genSettings, portModels]);
  const issues = useMemo(() => {
    if (!shown) return [];
    return shotIssues(shown, {
      codex, variables, shotIds: new Set(shotSummaries.map((x) => x.id)),
      ...(project ? { chapterIds: new Set((project.chapters ?? []).map((c) => c.id)) } : {}),
    });
  }, [shown, codex, variables, shotSummaries, project]);
  const issueNodes = useMemo(() => new Set(issues.filter((i) => i.level === "issue").map((i) => formatNodeRef(i.node))), [issues]);

  // ---------- 网址:选中和弹层 ----------
  const url = useMemo(() => readCanvasUrl(search), [search]);
  const selected = url.node && placedByKey.has(formatNodeRef(url.node)) ? url.node : undefined;
  /** 这一次打开弹层是不是我们新增的那条历史(是就后退关闭,否则替换) */
  const pushedEdit = useRef(false);
  const writeUrl = useCallback(
    (next: { node?: NodeRef; edit?: NodeRef }, mode: "replace" | "push") => {
      const q = canvasSearch(new URLSearchParams(window.location.search), next);
      const href = `${pathname}${q}`;
      if (mode === "push") window.history.pushState(null, "", href);
      else window.history.replaceState(null, "", href);
    },
    [pathname],
  );
  /** 手机上没有「选中」,只有打开哪一页 */
  const select = useCallback((ref: NodeRef | undefined) => void (onPhone || writeUrl(ref ? { node: ref } : {}, "replace")), [onPhone, writeUrl]);
  /** 手机上的返回:每进一层一条历史,弹出层先收(phone/phone-history.ts) */
  const phoneHistory = useMemo(() => (typeof window === "undefined" || !pathname ? null : new PhoneHistory(window)), [pathname]);
  useEffect(() => {
    if (!onPhone || !phoneHistory) return;
    const onPop = () => phoneHistory.onPop();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [onPhone, phoneHistory]);
  const editHref = useCallback((ref?: NodeRef) => `${pathname}${canvasSearch(new URLSearchParams(window.location.search), ref ? { edit: ref } : {})}`, [pathname]);
  const openEditor = useCallback(
    (ref: NodeRef) => {
      if (onPhone) phoneHistory?.push(editHref(ref));
      else if (url.edit) writeUrl({ edit: ref }, "replace");
      else {
        pushedEdit.current = true;
        writeUrl({ edit: ref }, "push");
      }
    },
    [onPhone, phoneHistory, editHref, url.edit, writeUrl],
  );
  useEffect(() => {
    if (!url.edit) pushedEdit.current = false;
  }, [url.edit]);

  const enterShot = useCallback(
    (target: string) => {
      void s.flush();
      router.push(shotPageHref(projectId, target, search?.get("storyline")));
    },
    [s, router, projectId, search],
  );

  // ---------- 弹层:跳转、返回、切换、关闭 ----------
  const [crumbs, setCrumbs] = useState<NodeRef[]>([]);
  useEffect(() => {
    if (!url.edit) setCrumbs([]);
  }, [url.edit]);
  /** 从连接栏跳到另一个节点:替换当前这条历史,出现「‹ 返回」 */
  const jump = useCallback(
    (ref: NodeRef) => {
      // 手机上每跳一层都能用系统的返回退回来,不另做「‹ 返回」
      if (onPhone || !url.edit) return openEditor(ref);
      const from = url.edit;
      setCrumbs((c) => [...c, from]);
      writeUrl({ edit: ref }, "replace");
    },
    [onPhone, url.edit, openEditor, writeUrl],
  );
  const back = useCallback(() => {
    const prev = crumbs[crumbs.length - 1];
    if (!prev) return;
    setCrumbs((c) => c.slice(0, -1));
    writeUrl({ edit: prev }, "replace");
  }, [crumbs, writeUrl]);
  /** 关闭后选中最后编辑的那个节点(在画布上的话) */
  const pendingSelect = useRef<NodeRef | null>(null);
  const closeEditor = useCallback(() => {
    const cur = url.edit;
    if (!cur) return;
    const target = placedByKey.has(formatNodeRef(cur)) ? cur : undefined;
    if (pushedEdit.current) {
      pushedEdit.current = false;
      pendingSelect.current = target ?? null;
      window.history.back();
    } else writeUrl(target ? { node: target } : {}, "replace");
  }, [url.edit, placedByKey, writeUrl]);
  useEffect(() => {
    const t = pendingSelect.current;
    if (url.edit || !t) return;
    pendingSelect.current = null;
    if (!sameNode(t, url.node)) select(t);
  }, [url.edit, url.node, select]);
  const [centerOn, setCenterOn] = useState<{ key: string; n: number } | null>(null);

  // ---------- 改动 ----------
  const [notice, setNotice] = useState<{ text: string; undo?: boolean } | null>(null);
  const report = useCallback((refused: Refusal[]) => {
    const first = refused.find((r) => r.outcome.status === "rejected");
    if (first && first.outcome.status === "rejected") setNotice({ text: first.outcome.message });
    return refused.length === 0;
  }, []);
  const apply = useCallback(
    (ops: Array<ShotOp | undefined>, undoKey?: string): boolean => {
      if (locked) {
        setNotice({ text: lockReason ?? "现在不能改" });
        return false;
      }
      const list = ops.filter((o): o is ShotOp => o !== undefined);
      if (list.length === 0) return true;
      return report(s.apply(list, undoKey));
    },
    [locked, lockReason, report, s],
  );
  /** 弹层里的改动:按最新内容拼操作;返回改不了的原因(null = 改了) */
  const change = useCallback(
    (build: (view: Shot) => ReadonlyArray<ShotOp | undefined>, undoKey?: string): string | null => {
      if (locked) return lockReason ?? "现在不能改";
      const refused = s.change(build, undoKey);
      const first = refused.find((r) => r.outcome.status === "rejected");
      if (first && first.outcome.status === "rejected") {
        setNotice({ text: first.outcome.message });
        return first.outcome.message;
      }
      return refused.length > 0 ? "这一处刚在别处改过，再试一次" : null;
    },
    [locked, lockReason, s],
  );
  const voice = useVoiceJobs({ projectId, shotId, entities: s.entities, narratorVoice: project?.narratorVoice, flush: s.flush, change: s.change });

  const beatIndex = useCallback((id: string) => view?.beats.findIndex((b) => b.id === id) ?? -1, [view]);
  const where = useCallback(
    (t: OpTarget): string => {
      const beatLabel = (id: string) => `第 ${beatIndex(id) + 1} 拍`;
      switch (t.kind) {
        case "shot": return "本镜";
        case "beat": return beatLabel(t.beat);
        case "line": return `${beatLabel(t.beat)}的一句台词`;
        case "choice": return "选择卡";
        case "option": return "选择卡的一个选项";
        case "node": return "画布上的一个图片节点";
        case "beatBoard": return `${beatLabel(t.beat)}的画面输入`;
      }
    },
    [beatIndex],
  );

  /** 跟随剧本现拼提示词要用的:画风和设定 */
  const promptCtx = useMemo(
    () => ({
      stylePrompt: project?.stylePrompt ?? "",
      entities: s.entities.map((e) => ({ id: e.slug, name: e.name, type: e.type, profile: e.profile, ...(e.text ? { text: e.text } : {}), visual: { prompt: e.visualPrompt } })),
    }),
    [project?.stylePrompt, s.entities],
  );

  /** 加一拍,返回它的 id */
  const addBeat = useCallback((): string | undefined => {
    if (!view) return undefined;
    const beat = Beat.parse({ id: newContentId("beat") });
    const after = selected?.kind === "beat" ? selected.id : undefined;
    if (!apply([insertOp(view, { kind: "beats" }, beat, after)])) return undefined;
    select({ kind: "beat", id: beat.id });
    return beat.id;
  }, [view, selected, apply, select]);

  /** 接选择卡的拍:选中的拍空着就用它,否则从后往前找第一拍空着的 */
  const freeBeat = useMemo(() => {
    if (!view) return undefined;
    const used = new Set(view.choices.map((c) => c.anchorBeat));
    if (selected?.kind === "beat" && !used.has(selected.id)) return selected.id;
    return [...view.beats].reverse().find((b) => !used.has(b.id))?.id;
  }, [view, selected]);
  /** 接一张选择卡(手机上指定接在哪一拍后面),返回它的 id */
  const addChoice = useCallback((beatId?: string): string | undefined => {
    const anchorBeat = beatId ?? freeBeat;
    if (!view || !anchorBeat) return undefined;
    const card = ChoiceCard.parse({
      id: freshId("ch"),
      anchorBeat,
      options: [
        { id: freshId("opt"), label: "选项一" },
        { id: freshId("opt"), label: "选项二" },
      ],
    });
    if (!apply([insertOp(view, { kind: "choices" }, card)])) return undefined;
    select({ kind: "choice", id: card.id });
    return card.id;
  }, [view, freeBeat, apply, select]);

  /** 删一拍:最后一拍不能删;接着选择卡的先改接或删卡;待机画面里用到这一拍的片段一起去掉 */
  const deleteNode = useCallback(
    (ref: NodeRef): boolean => {
      if (!view) return false;
      if (ref.kind === "beat") {
        if (view.beats.length <= 1) {
          setNotice({ text: "分镜至少要有一拍" });
          return false;
        }
        if (view.choices.some((c) => c.anchorBeat === ref.id)) {
          setNotice({ text: "这一拍后面接着选择卡：先把选择卡改接到别的拍，或者先删掉它" });
          return false;
        }
        // 画布板上它的连线、用它末帧的线、待机画面里它的片段一起清掉;归属于它的 AI 图变成草稿
        // (提示词还在跟随剧本的,把当时拼出的文字固定成「自己写」)
        const i = beatIndex(ref.id);
        const followText = (nodeId: string) => {
          const node = view.board.nodes.find((n) => n.id === nodeId);
          return node ? nodeImagePromptOf(view, node, promptCtx)?.text : undefined;
        };
        if (!apply(removeBeatOps(view, ref.id, { followText }))) return false;
        setNotice({ text: `已删除第 ${i + 1} 拍`, undo: true });
      } else if (ref.kind === "choice") {
        if (!apply([deleteOp(view, { kind: "choices" }, ref.id)])) return false;
        setNotice({ text: "已删除选择卡", undo: true });
      } else if (ref.kind === "image") {
        // 先断开所有接着它的线
        if (!apply(removeNodeOps(view, ref.id))) return false;
        setNotice({ text: "已删除图片节点", undo: true });
      } else if (ref.kind === "video") {
        // 口上的:删掉这一拍的指定成片(回到用生成的视频),不留草稿;草稿:删掉它
        const beatId = wiredVideoBeat(ref.id);
        if (!apply(removeVideoNodeOps(view, ref.id))) return false;
        setNotice({ text: beatId !== undefined ? `已去掉第 ${beatIndex(beatId) + 1} 拍的指定成片，改播生成的视频` : "已删除视频节点", undo: true });
      } else return false;
      select(undefined);
      return true;
    },
    [view, apply, beatIndex, select, promptCtx],
  );

  const setDuration = useCallback(
    (beatId: string, ms: number) => {
      if (!view) return;
      apply([setOp(view, { kind: "beat", beat: beatId }, "durationMs", Math.max(500, Math.min(60000, Math.round(ms))))], `beat:${beatId}/durationMs`);
    },
    [view, apply],
  );

  /** 复制一拍(新的拍 id 和台词 id,排在原来那拍后面)或一张选择卡(接到一拍空着的上) */
  const duplicateNode = useCallback(
    (ref: NodeRef): NodeRef | undefined => {
      if (!view) return undefined;
      if (ref.kind === "beat") {
        const beat = view.beats.find((b) => b.id === ref.id);
        if (!beat) return undefined;
        const copy = Beat.parse({ ...structuredClone(beat), id: newContentId("beat"), dialogue: beat.dialogue.map((l) => ({ ...structuredClone(l), id: newContentId("line") })) });
        // 归属于这一拍的 AI 图片节点和它的画面输入一起复制
        return apply(duplicateBeatOps(view, beat.id, copy, () => newContentId("node"))) ? { kind: "beat", id: copy.id } : undefined;
      }
      if (ref.kind === "choice") {
        const card = view.choices.find((c) => c.id === ref.id);
        const used = new Set(view.choices.map((c) => c.anchorBeat));
        const anchor = [...view.beats].reverse().find((b) => !used.has(b.id))?.id;
        if (!card || !anchor) return undefined;
        const copy = ChoiceCard.parse({ ...structuredClone(card), id: freshId("ch"), anchorBeat: anchor, options: card.options.map((o) => ({ ...structuredClone(o), id: freshId("opt") })) });
        return apply([insertOp(view, { kind: "choices" }, copy)]) ? { kind: "choice", id: copy.id } : undefined;
      }
      return undefined;
    },
    [view, apply],
  );

  /** 连接栏的「接入」:节拍的触发口新建一张选择卡;选项口接到一镜 */
  const onConnAdd = useCallback(
    (add: ConnAdd, target?: string) => {
      if (!view) return;
      if (add.kind === "newChoice") {
        const card = ChoiceCard.parse({
          id: freshId("ch"),
          anchorBeat: add.beat,
          options: [
            { id: freshId("opt"), label: "选项一" },
            { id: freshId("opt"), label: "选项二" },
          ],
        });
        if (apply([insertOp(view, { kind: "choices" }, card)])) jump({ kind: "choice", id: card.id });
      } else if (add.kind === "pickShot" && target) {
        apply([setOp(view, { kind: "option", choice: add.choice, option: add.option }, "goto", target)]);
      }
    },
    [view, apply, jump],
  );

  // ---------- 指定成片(第 2B 期) ----------
  /** 口上那个视频节点在画布上的位置(换下来、拔下来的那段留在这里) */
  const wiredAt = useCallback(
    (beatId: string) => {
      const p = placedByKey.get(formatNodeRef({ kind: "video", id: wiredVideoNodeId(beatId) }));
      return p ? { x: p.x, y: p.y } : undefined;
    },
    [placedByKey],
  );

  // ---------- 连线 ----------
  const endOf = useCallback(
    (nodeId: string | null | undefined, handle: string | null | undefined) => {
      const ref = parseNodeRef(nodeId);
      return ref && handle ? { ref, port: handle } : undefined;
    },
    [],
  );
  const connectOps = useCallback(
    (c: Connection | Edge): ShotOp[] | string => {
      if (!view) return "还没读到分镜";
      const from = endOf(c.source, c.sourceHandle);
      const to = endOf(c.target, c.targetHandle);
      if (!from || !to) return "这两个口不能连";
      if (!shotEdgeRule({ kind: from.ref.kind, port: from.port }, { kind: to.ref.kind, port: to.port })) return "这两个口不能连";
      const toPort = splitPortId(to.port).port;
      if (from.ref.kind === "beat" && toPort === "trigger") {
        const op = setOp(view, { kind: "choice", choice: to.ref.id }, "anchorBeat", from.ref.id);
        return op ? [op] : [];
      }
      if (from.ref.kind === "choice" && to.ref.kind === "shot") {
        const option = splitPortId(from.port).option!;
        const op = setOp(view, { kind: "option", choice: from.ref.id, option }, "goto", to.ref.id);
        return op ? [op] : [];
      }
      if (from.ref.kind === "beat" && toPort === "idle") {
        const card = view.choices.find((x) => x.id === to.ref.id);
        if (!card) return "选择卡不在了";
        const clips: IdleClip[] = card.idle?.clips ?? [];
        if (clips.some((x) => "beat" in x.src && x.src.beat === from.ref.id)) return [];
        if (clips.length >= 4) return "待机画面最多接 4 段";
        const op = setOp(view, { kind: "choice", choice: card.id }, "idle", { clips: [...clips, { src: { beat: from.ref.id } }] });
        return op ? [op] : [];
      }
      if (from.ref.kind === "video" && to.ref.kind === "beat" && toPort === "video") {
        // 接到指定成片口:写 Beat.video;草稿接上就删掉它,口上原来那段换下来变成草稿留在原处
        const ops = wireVideoOps(view, to.ref.id, from.ref.id, { newNodeId: () => newContentId("node"), replacedAt: wiredAt(to.ref.id) });
        return Array.isArray(ops) ? ops : ops.refused;
      }
      const imagePort = imagePortOf({ node: to.ref, port: toPort });
      if (imagePort) {
        if ("beat" in imagePort) {
          const pv = portViews.get(imagePort.beat)?.[imagePort.port];
          if (pv && !pv.enabled) return pv.reason ?? "这个口现在不能接";
        }
        let src: BoardSrc | undefined;
        if (from.ref.kind === "image") src = { node: from.ref.id };
        else if (from.ref.kind === "entity") {
          const e = s.entities.find((x) => x.slug === from.ref.id);
          if (!e || !entityHasImage(e)) return "这个设定还没有图";
          src = { entity: from.ref.id };
        }
        if (!src) return "这两个口不能连";
        const ops = connectImageOps(view, imagePort, src);
        return Array.isArray(ops) ? ops : ops.refused;
      }
      return "这条线在这一期还不能连";
    },
    [view, endOf, portViews, s.entities, wiredAt],
  );
  const onConnect = useCallback(
    (c: Connection) => {
      const ops = connectOps(c);
      if (typeof ops === "string") setNotice({ text: ops });
      else apply(ops);
    },
    [connectOps, apply],
  );
  const isValidConnection = useCallback((c: Connection | Edge) => !locked && typeof connectOps(c) !== "string", [connectOps, locked]);

  // ---------- 图片节点:接入菜单、上传、素材库、设定图 ----------
  /** 异步回来(上传完、选完图)时按最新的内容拼操作 */
  const viewRef = useRef(view);
  viewRef.current = view;
  /** 「指定成片」口的四个操作(点口上的标签、从口拖到空白处) */
  const [videoMenu, setVideoMenu] = useState<{ beat: string; at: { x: number; y: number } } | null>(null);
  const [portMenu, setPortMenu] = useState<{ at: { x: number; y: number }; port: ImagePortRef; mode: "main" | "entity" } | null>(null);
  /** 从素材库选:接到哪个口(undefined = 放成草稿);replace = 给这个文件图片节点换图 */
  const [picker, setPicker] = useState<{ port?: ImagePortRef; replace?: string } | null>(null);
  /** 下一次上传完接到哪个口(null = 放成草稿) */
  const uploadTarget = useRef<ImagePortRef | null>(null);
  /** 新建图片节点(接到口上或放成草稿);AI 图片节点建好就打开它的弹层(要在那里出图),文件的只选中 */
  const addImage = useCallback(
    (node: BoardNode, port?: ImagePortRef) => {
      const cur = viewRef.current;
      if (!cur) return;
      const ops = addNodeOps(cur, node, port);
      if (!Array.isArray(ops)) setNotice({ text: ops.refused });
      else if (apply(ops)) {
        const ref: NodeRef = { kind: "image", id: node.id };
        if (node.kind === "imageAi") jump(ref);
        else if (!url.edit) select(ref);
      }
    },
    [apply, select, jump, url.edit],
  );
  const addFile = useCallback(
    (file: AssetFile, port?: ImagePortRef) =>
      addImage({ id: newContentId("node"), kind: "image", asset: { assetId: file.assetId, ...(file.variant ? { variant: file.variant } : {}) } }, port),
    [addImage],
  );
  /** 文件图片节点换一张图:接着的线不动 */
  const replaceFile = useCallback(
    (nodeId: string, file: AssetFile) => {
      const cur = viewRef.current;
      if (!cur) return;
      apply([setOp(cur, { kind: "node", node: nodeId }, "asset", { assetId: file.assetId, ...(file.variant ? { variant: file.variant } : {}) })]);
    },
    [apply],
  );
  const uploader = useAssetUploader({
    projectId,
    multiple: false,
    onUploaded: (files) => {
      const f = files[0];
      if (f) addFile(f, uploadTarget.current ?? undefined);
    },
  });
  const connectEntity = useCallback(
    (port: ImagePortRef, entity: string) => {
      const cur = viewRef.current;
      if (!cur) return;
      const ops = connectImageOps(cur, port, { entity });
      if (!Array.isArray(ops)) setNotice({ text: ops.refused });
      else apply(ops);
    },
    [apply],
  );
  /** 能从这个口新建图片节点吗(类型匹配、本层允许新建;灰掉的口不行) */
  const canCreateAt = useCallback(
    (port: ImagePortRef): boolean => {
      if (locked) return false;
      if ("beat" in port && portViews.get(port.beat)?.[port.port].enabled === false) return false;
      const end = "beat" in port ? { kind: "beat" as const, port: port.port, dir: "in" as const } : { kind: "image" as const, port: "refs", dir: "in" as const };
      return creatableFrom(end, LAYERS.shot.create).includes("image");
    },
    [locked, portViews],
  );
  /** 弹层连接栏的「＋ 接入」:口能新建,而且还没满(首帧、尾帧一张;参考口按模型上限;AI 图片节点的参考口一张) */
  const canAddImage = useCallback(
    (port: ImagePortRef): boolean => {
      if (!canCreateAt(port) || !view) return false;
      if ("beat" in port) {
        const st = portViews.get(port.beat)?.[port.port];
        return st ? st.used < Math.max(1, st.limit) : true;
      }
      const node = view.board.nodes.find((n) => n.id === port.node);
      return node?.kind === "imageAi" && (node.refs?.length ?? 0) === 0;
    },
    [canCreateAt, view, portViews],
  );
  const openPortMenu = useCallback(
    (port: ImagePortRef, at: { x: number; y: number }) => {
      if (canCreateAt(port)) setPortMenu({ at, port, mode: "main" });
    },
    [canCreateAt],
  );
  const portMenuItems = useMemo<FloatItem[]>(() => {
    if (!portMenu || !view) return [];
    const { port } = portMenu;
    if (portMenu.mode === "entity") {
      const list = s.entities.filter(entityHasImage);
      if (list.length === 0) return [{ key: "none", label: "还没有带图的设定", note: "到人物与场景页给人物、场景加图", disabled: true, onSelect: () => {} }];
      return list.map((e) => ({ key: e.slug, label: e.name, note: `${codexTypeLabel(e.type)}${e.media.anchor ? " · 定妆照" : ""}`, onSelect: () => connectEntity(port, e.slug) }));
    }
    const items: FloatItem[] = [
      {
        key: "upload",
        label: "上传图片",
        note: "传到素材库，再接到这里",
        onSelect: () => {
          uploadTarget.current = port;
          uploader.open();
        },
      },
      { key: "library", label: "从素材库选", onSelect: () => setPicker({ port }) },
    ];
    // 从首帧口新建的 AI 图归属这一拍的开始、从尾帧口新建的归属结束,提示词跟随剧本;从参考口新建的没有归属,提示词要自己写
    if ("beat" in port && port.port !== "refs") {
      const when = port.port === "last" ? "end" : "start";
      items.push({
        key: "ai",
        label: port.port === "last" ? "AI 生成尾帧" : "AI 生成首帧",
        note: "新建一个 AI 图片节点，提示词跟随这一拍",
        onSelect: () => addImage({ id: newContentId("node"), kind: "imageAi", owner: { beatId: port.beat, when } }, port),
      });
    } else {
      items.push({
        key: "ai",
        label: "AI 生成",
        note: "新建一个 AI 图片节点，不跟随哪一拍，画面提示词自己写",
        onSelect: () => addImage({ id: newContentId("node"), kind: "imageAi" }, port),
      });
    }
    items.push({ key: "entity", label: "用设定图", note: "人物的定妆照、场景的定场图；换图后自动跟随", onSelect: () => setPortMenu({ ...portMenu, mode: "entity" }) });
    return items;
  }, [portMenu, view, s.entities, connectEntity, uploader, addImage]);
  const portMenuTitle = !portMenu
    ? ""
    : portMenu.mode === "entity"
      ? "用哪个设定的图"
      : "beat" in portMenu.port
        ? `接入第 ${beatIndex(portMenu.port.beat) + 1} 拍的${PORT_NAME[portMenu.port.port]}`
        : "接入参考图";
  /** 从画面口拖到空白处松手:弹出接入菜单 */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || state.toNode || !state.fromNode || state.fromHandle?.type !== "target" || !state.fromHandle.id) return;
      const ref = parseNodeRef(state.fromNode.id);
      const pt = "changedTouches" in event ? event.changedTouches[0] : event;
      // 从「指定成片」口拖到空白处:弹出它的四个操作
      if (ref?.kind === "beat" && state.fromHandle.id === "video") {
        if (pt && !locked) setVideoMenu({ beat: ref.id, at: { x: pt.clientX, y: pt.clientY } });
        return;
      }
      const port = ref ? imagePortOf({ node: ref, port: state.fromHandle.id }) : undefined;
      if (!port) return;
      if (pt) openPortMenu(port, { x: pt.clientX, y: pt.clientY });
    },
    [openPortMenu, locked],
  );
  /** 把图片文件拖到节拍的画面口上:上传后建一个图片节点接上 */
  const onPortFiles = useCallback(
    (beatId: string, port: BeatImagePort, files: File[]) => {
      const target: ImagePortRef = { beat: beatId, port };
      if (!canCreateAt(target)) return;
      uploadTarget.current = target;
      uploader.send(files);
    },
    [canCreateAt, uploader],
  );
  const onPrefer = useCallback(
    (beatId: string, prefer: "frames" | "refs") => {
      if (!view) return;
      apply([setOp(view, { kind: "beatBoard", beat: beatId }, "prefer", prefer)]);
    },
    [view, apply],
  );

  // ---------- 指定成片:四个操作、上传、素材库、资产栏 ----------
  /** 从素材库选视频:给哪一拍(指定成片)、给哪个视频节点换文件(replace);都没有 = 放成草稿 */
  const [videoPicker, setVideoPicker] = useState<{ beat?: string; replace?: string } | null>(null);
  /** 下一次视频传完给哪一拍(null = 放成草稿) */
  const videoTarget = useRef<string | null>(null);
  /** 这一拍的指定成片改成:一段视频 / null = 不放视频 / undefined = 恢复用生成的视频 */
  const setBeatVideo = useCallback(
    (beatId: string, value: AssetRef | null | undefined) => {
      const cur = viewRef.current;
      if (!cur) return;
      const ops = setBeatVideoOps(cur, beatId, value);
      if (ops.length === 0 || !apply(ops)) return;
      const no = beatIndex(beatId) + 1;
      setNotice({ text: value ? `第 ${no} 拍改播这段视频` : value === null ? `第 ${no} 拍不放视频` : `第 ${no} 拍改播生成的视频`, undo: true });
    },
    [apply, beatIndex],
  );
  /** 放一个草稿视频节点(资产栏拖到空白处、添加菜单) */
  const addVideoDraft = useCallback(
    (asset: AssetRef, at?: { x: number; y: number }) => {
      const cur = viewRef.current;
      if (!cur) return;
      const id = newContentId("node");
      const ops = addVideoDraftOps(cur, id, asset, at);
      if (!Array.isArray(ops)) setNotice({ text: ops.refused });
      else if (apply(ops) && !url.edit) select({ kind: "video", id });
    },
    [apply, select, url.edit],
  );
  const assetOf = (f: AssetFile): AssetRef => ({ assetId: f.assetId, ...(f.variant ? { variant: f.variant } : {}) });
  const videoUploader = useAssetUploader({
    projectId,
    accept: VIDEO_ACCEPT,
    multiple: false,
    onUploaded: (files) => {
      const f = files[0];
      if (!f) return;
      const beat = videoTarget.current;
      if (beat) setBeatVideo(beat, assetOf(f));
      else addVideoDraft(assetOf(f));
    },
  });
  const beatVideoAction = (beatId: string, action: BeatVideoAction) => {
    if (locked) return setNotice({ text: lockReason ?? "现在不能改" });
    if (action === "upload") {
      videoTarget.current = beatId;
      videoUploader.open();
    } else if (action === "library") setVideoPicker({ beat: beatId });
    else setBeatVideo(beatId, action === "none" ? null : undefined);
  };
  const videoMenuBeat = videoMenu ? view?.beats.find((b) => b.id === videoMenu.beat) : undefined;
  const videoMenuState = videoMenuBeat ? beatVideoState(videoMenuBeat).kind : undefined;
  const videoMenuItems: FloatItem[] = videoMenu && videoMenuBeat
    ? [
        { key: "upload", label: "上传视频", note: "MP4（H.264 编码），80MB 以内；传完就用它", onSelect: () => beatVideoAction(videoMenu.beat, "upload") },
        { key: "library", label: "从素材库选", note: "上传过的、生成过的视频", onSelect: () => beatVideoAction(videoMenu.beat, "library") },
        { key: "none", label: "不放视频", disabled: videoMenuState === "none", onSelect: () => beatVideoAction(videoMenu.beat, "none") },
        { key: "generated", label: "恢复用生成的视频", note: "播这一拍最新生成好的视频", disabled: videoMenuState === "generated", onSelect: () => beatVideoAction(videoMenu.beat, "generated") },
      ]
    : [];
  /** 资产栏的视频拖到画布空白处(或拿起后点空白处):放成草稿 */
  const pickedAsset = usePickedAsset();
  const onPaneVideo = useCallback(
    (file: AssetFile, at: { x: number; y: number }) => {
      if (locked) return setNotice({ text: lockReason ?? "现在不能改" });
      addVideoDraft(assetOf(file), at);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locked, lockReason, addVideoDraft],
  );

  // ---------- 生成:拍的视频、AI 图片节点的一轮候选 ----------
  const genNotice = useCallback((text: string) => setNotice({ text }), []);
  /** 生成不了:说明原因;首帧口上的 AI 图片节点还没出图时打开它 */
  const genBlocked = useCallback(
    (reason: string, nodeId?: string) => {
      setNotice({ text: reason });
      if (nodeId) jump({ kind: "image", id: nodeId });
    },
    [jump],
  );
  const gen = useBoardGenerate({ projectId, shotId, readyRevision: s.readyRevision, catchUp: s.catchUp, onNotice: genNotice, onBlocked: genBlocked });
  const generate = useCallback(
    (target: GenTarget) => {
      if (locked) return setNotice({ text: lockReason ?? "现在不能生成" });
      void gen.run(target);
    },
    [gen, locked, lockReason],
  );

  // ---------- 提示词:AI 写(关掉弹层也继续)、写提示词的模型(整部作品一个)、字数上限 ----------
  const promptWrites = usePromptWrites({ projectId, shotId, readyRevision: s.readyRevision, catchUp: s.catchUp, recordStep: s.recordServerStep, onNotice: genNotice });
  const textModels = useCreatorTextModels();
  const [choosingPromptModel, setChoosingPromptModel] = useState(false);
  const choosePromptModel = useCallback(
    (modelKey: string | undefined) => {
      if (!project) return;
      setChoosingPromptModel(true);
      saveGenDefaults(projectId, project, (now) => withGenDefault(now, "promptModelKey", modelKey))
        .then(() => qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId], exact: true }))
        .catch((err: unknown) => setNotice({ text: err instanceof Error && err.message ? `写提示词的模型没换成：${err.message}` : "写提示词的模型没换成，请重试" }))
        .finally(() => setChoosingPromptModel(false));
    },
    [project, projectId, qc],
  );
  const promptEnv = useMemo<PromptEnv>(() => {
    const models = textModels.data?.items;
    const chosen = project?.genDefaults?.promptModelKey;
    return {
      writes: promptWrites,
      models,
      workModelKey: chosen && models?.some((m) => m.key === chosen) ? chosen : undefined,
      choose: choosePromptModel,
      choosing: choosingPromptModel,
      videoLimit: (beatId) => {
        const m = genSettings.get(beatId)?.model;
        return m ? { max: m.capabilities.maxPromptChars, model: m.label } : undefined;
      },
    };
  }, [textModels.data, project?.genDefaults?.promptModelKey, promptWrites, choosePromptModel, choosingPromptModel, genSettings]);
  /** 确认框「先去出首帧」:首帧口上有还没出图的 AI 图片节点就打开它,否则新建一个接上 */
  const makeFirst = useCallback(
    (beatId: string, nodeId?: string) => {
      gen.cancel();
      if (nodeId) return jump({ kind: "image", id: nodeId });
      addImage({ id: newContentId("node"), kind: "imageAi", owner: { beatId, when: "start" } }, { beat: beatId, port: "first" });
    },
    [gen, jump, addImage],
  );
  /** 本拍生成设置:写这一拍画布板上的 gen(undefined = 跟作品默认) */
  const setBeatGen = useCallback(
    (beatId: string, value: { modelKey: string; resolution?: string } | undefined) => {
      const cur = viewRef.current;
      if (!cur) return false;
      return apply([setOp(cur, { kind: "beatBoard", beat: beatId }, "gen", value ? JSON.parse(JSON.stringify(value)) : undefined)]);
    },
    [apply],
  );
  /** 「应用到本镜所有拍」:同一套设置写给这一镜的每一拍 */
  const setAllBeatGen = useCallback(
    (value: { modelKey: string; resolution?: string } | undefined) => {
      const cur = viewRef.current;
      if (!cur) return;
      apply(cur.beats.map((b) => setOp(cur, { kind: "beatBoard", beat: b.id }, "gen", value ? JSON.parse(JSON.stringify(value)) : undefined)));
    },
    [apply],
  );
  /** 确认框「换模型」:记在这一拍的生成设置上(换模型时分辨率跳到新模型的默认档),再按原来的回答生成 */
  const switchModel = useCallback(
    (beatId: string, modelKey: string) => {
      if (setBeatGen(beatId, nextBeatGen(genModels, workGen, { modelKey }))) gen.retry();
    },
    [setBeatGen, gen, genModels, workGen],
  );

  /**
   * 能在画布上删的线:选项去向、待机画面、画面连线(断开;图片节点断完了就变成草稿,留在原地);
   * 自动接上的人物参考(移除,之后不再自动接)。弹出时机不能删(选择卡总要接在一拍后面)。
   */
  const edgeDeleteOps = useCallback(
    (e: CanvasEdge): Array<ShotOp | undefined> | null => {
      if (!view) return null;
      if (e.style === "auto") return e.to.node.kind === "image" ? removeAutoRefOps(view, e.to.node.id, codex) : null;
      if (e.style !== "manual") return null;
      const imagePort = imagePortOf(e.to);
      if (imagePort && e.src) {
        const ops: Array<ShotOp | undefined> = disconnectImageOps(view, imagePort, e.src);
        // 这是这个图片节点最后一条往外的线:断开后它变成草稿,记下现在的位置,免得跳走
        if ("node" in e.src) {
          const key = formatNodeRef({ kind: "image", id: e.src.node });
          const others = (canvas?.edges ?? []).filter((x) => x.id !== e.id && x.style === "manual" && formatNodeRef(x.from.node) === key);
          const here = placedByKey.get(key);
          if (others.length === 0 && here && here.node.band === "image") {
            ops.push(setOp(view, { kind: "node", node: e.src.node }, "at", { x: here.x, y: here.y }));
          }
        }
        return ops;
      }
      if (e.from.node.kind === "video" && e.to.node.kind === "beat" && e.to.port === "video") {
        // 拔下:回到用生成的视频,原处留一个草稿,视频不会从画布上消失
        return unwireVideoOps(view, e.to.node.id, { newNodeId: () => newContentId("node"), at: wiredAt(e.to.node.id) });
      }
      const port = splitPortId(e.from.port);
      if (e.from.node.kind === "choice" && port.port === "option" && port.option) {
        return [setOp(view, { kind: "option", choice: e.from.node.id, option: port.option }, "goto", undefined)];
      }
      if (e.to.node.kind === "choice" && e.to.port === "idle" && e.from.node.kind === "beat") {
        const card = view.choices.find((x) => x.id === e.to.node.id);
        const clips = card?.idle?.clips.filter((x) => !("beat" in x.src && x.src.beat === e.from.node.id)) ?? [];
        return [setOp(view, { kind: "choice", choice: e.to.node.id }, "idle", clips.length > 0 ? { clips } : undefined)];
      }
      return null;
    },
    [view, codex, canvas, placedByKey, wiredAt],
  );

  // ---------- React Flow 的节点与线 ----------
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const lastBeatId = shown?.beats[shown.beats.length - 1]?.id;
  const flowNodes = useMemo<Node[]>(
    () =>
      placed.map((p) => {
        const ref = p.node.ref;
        const base = {
          id: p.key,
          type: flowType(p),
          position: drag?.id === p.key ? { x: drag.x, y: drag.y } : { x: p.x, y: p.y },
          width: p.w,
          height: p.h,
          // 尺寸由排布定死:直接给出量好的尺寸(受控节点不回写 React Flow 量出来的尺寸,P-133)
          measured: { width: p.w, height: p.h },
          style: { width: p.w, height: p.h },
          selected: sameNode(selected, ref),
          // 拖节拍重排;草稿图片节点拖到哪儿放哪儿;画面带里的图跟着所接的拍排,不能拖
          draggable: !locked && ((ref.kind === "beat" && (shown?.beats.length ?? 0) > 1) || p.node.band === "draft"),
          connectable: !locked,
          ariaLabel: `${KINDS[ref.kind].label} · ${p.node.label}`,
        };
        if (ref.kind === "beat" && shown) {
          const index = shown.beats.findIndex((b) => b.id === ref.id);
          return {
            ...base,
            data: {
              ref,
              beat: shown.beats[index]!,
              index,
              media: media.get(ref.id),
              triggerUsed: shown.choices.some((c) => c.anchorBeat === ref.id),
              last: ref.id === lastBeatId,
              ports: portsData(portViews.get(ref.id) ?? beatPortStates(shown, ref.id, undefined)),
            },
          };
        }
        if (ref.kind === "image" && shown) {
          const node = shown.board.nodes.find((n) => n.id === ref.id);
          const ai = node?.kind === "imageAi" ? images.aiNode(node.id) : undefined;
          const url = node?.kind === "image" ? images.urlOfAsset(node.asset) : ai?.url;
          return {
            ...base,
            data: { ref, kind: node?.kind === "imageAi" ? "imageAi" : "image", label: (node?.kind === "image" ? images.nameOfAsset(node.asset) : undefined) ?? p.node.label, ...(url ? { url } : {}), ...(ai ? { status: ai.status } : {}), draft: p.node.band === "draft" },
          };
        }
        if (ref.kind === "video" && shown) {
          const asset = videoNodeAsset(shown, ref.id);
          const url = asset ? videos.urlOf(asset) : undefined;
          const name = asset ? videos.nameOf(asset) : undefined;
          return { ...base, data: { ref, label: p.node.label, ...(name ? { name } : {}), ...(url ? { url } : {}), draft: p.node.band === "draft" } };
        }
        if (ref.kind === "entity") {
          const e = s.entities.find((x) => x.slug === ref.id);
          return { ...base, data: { ref, label: p.node.label, hasImage: e ? entityHasImage(e) : false } };
        }
        if (ref.kind === "choice" && shown) {
          const card = shown.choices.find((c) => c.id === ref.id)!;
          return { ...base, data: { ref, card, anchorIndex: shown.beats.findIndex((b) => b.id === card.anchorBeat) + 1 } };
        }
        if (ref.kind === "shot") {
          return {
            ...base,
            data: { ref, title: p.node.label, dir: p.node.band === "entry" ? "entry" : "exit", thumbUrl: shotSummaries.find((x) => x.id === ref.id)?.thumbUrl },
          };
        }
        return { ...base, data: { ref, label: p.node.label } };
      }),
    [placed, drag, selected, locked, shown, media, lastBeatId, shotSummaries, portViews, images, videos, s.entities],
  );
  const edgeById = useMemo(() => new Map((canvas?.edges ?? []).map((e) => [e.id, e])), [canvas]);
  const flowEdges = useMemo<Edge[]>(() => {
    if (!canvas || !shown) return [];
    return canvas.edges.flatMap((e): Edge[] => {
      let source = formatNodeRef(e.from.node);
      let sourceHandle = e.from.port;
      if (e.from.node.kind === "shot" && e.from.node.id === shown.id) {
        if (!lastBeatId) return [];
        source = formatNodeRef({ kind: "beat", id: lastBeatId });
        sourceHandle = "out";
      }
      const target = formatNodeRef(e.to.node);
      if (!placedByKey.has(source) || !placedByKey.has(target)) return [];
      // 主轴的顺序线只是读的:不能点、不能选,点上去等于点空白处
      if (e.style === "axis") {
        return [{ id: e.id, source, sourceHandle, target, targetHandle: e.to.port, className: "shc-edge axis", selectable: false, deletable: false, focusable: false, interactionWidth: 0, zIndex: 0 }];
      }
      const deletable = !locked && edgeDeleteOps(e) !== null;
      // 画面连线:当前模型用不上的标琥珀色;二选一时没用的那一边变淡
      const port = imagePortOf(e.to);
      const pv = port && "beat" in port ? portViews.get(port.beat)?.[port.port] : undefined;
      const warn = pv && e.src ? pv.unusable[boardSrcKey(e.src)] : undefined;
      const idle = pv?.idle && !warn;
      // 用不上的线只标琥珀色(说明在口的标签上,几条线挤在一起时字会叠);自动接上的人物参考标「自动」
      const label = e.style === "auto" ? "自动" : undefined;
      return [
        {
          id: e.id,
          source,
          sourceHandle,
          target,
          targetHandle: e.to.port,
          className: `shc-edge ${e.style}${e.src ? " image" : ""}${warn ? " warn" : ""}${idle ? " idle" : ""}`,
          selectable: deletable,
          deletable,
          focusable: deletable,
          selected: selectedEdge === e.id,
          zIndex: e.style === "reference" ? 0 : 1,
          ...(label ? { label, labelShowBg: false } : {}),
          ...(warn ? { ariaLabel: warn } : {}),
        },
      ];
    });
  }, [canvas, shown, lastBeatId, placedByKey, locked, edgeDeleteOps, selectedEdge, portViews]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      for (const c of changes) {
        if (c.type === "position" && c.dragging && c.position) setDrag({ id: c.id, x: c.position.x, y: c.position.y });
      }
    },
    [],
  );
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      setDrag(null);
      const ref = parseNodeRef(node.id);
      if (!view) return;
      // 草稿:记下新位置
      if (ref?.kind === "image" || ref?.kind === "video") {
        if (placedByKey.get(node.id)?.node.band === "draft") {
          apply([setOp(view, { kind: "node", node: ref.id }, "at", { x: Math.round(node.position.x), y: Math.round(node.position.y) })], `node:${ref.id}/at`);
        }
        return;
      }
      if (ref?.kind !== "beat") return;
      const me = placedByKey.get(node.id);
      const center = node.position.x + (me?.w ?? 0) / 2;
      const others = placed.filter((p) => p.node.band === "axis" && p.key !== node.id);
      const index = others.filter((p) => p.x + p.w / 2 < center).length;
      apply([moveToIndexOp(view, { kind: "beats" }, ref.id, index)]);
    },
    [view, placed, placedByKey, apply],
  );

  // ---------- 键盘 ----------
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [selected?.kind, selected?.id]);
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]") !== null;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (locked) return;
        report(e.shiftKey ? s.redo() : s.undo());
        return;
      }
      if (mod && e.key.toLowerCase() === "y" && !isMac()) {
        e.preventDefault();
        if (!locked) report(s.redo());
        return;
      }
      if (typing || url.edit) return;
      if (e.key === "Enter" && selected && shown && editorOf(selected, shown)) {
        e.preventDefault();
        openEditor(selected);
      } else if (e.key === "Escape") {
        if (selectedEdge) setSelectedEdge(null);
        else if (selected) select(undefined);
      } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.altKey && order.length > 0) {
        e.preventDefault();
        const i = selected ? order.findIndex((r) => sameNode(r, selected)) : -1;
        const next = order[e.key === "ArrowRight" ? Math.min(order.length - 1, i + 1) : Math.max(0, i - 1)];
        if (next) select(next);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedEdge) {
          const edge = edgeById.get(selectedEdge);
          const ops = edge ? edgeDeleteOps(edge) : null;
          if (ops && apply(ops)) setSelectedEdge(null);
        } else if (selected && (selected.kind === "beat" || selected.kind === "choice" || selected.kind === "image" || selected.kind === "video")) {
          e.preventDefault();
          if (locked) setNotice({ text: lockReason ?? "现在不能改" });
          else if (confirmDelete) {
            deleteNode(selected);
            setConfirmDelete(false);
          } else setConfirmDelete(true);
        }
      }
    },
    [locked, lockReason, report, s, url.edit, selected, shown, openEditor, selectedEdge, select, order, edgeById, edgeDeleteOps, apply, confirmDelete, deleteNode],
  );

  // 只在焦点位于画布或弹层里(或者哪儿都没有)时响应;焦点在别的面板里(AI 小秘书)时不动
  const rootRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef(onKeyDown);
  keyRef.current = onKeyDown;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const active = document.activeElement;
      if (active && active !== document.body && !rootRef.current?.contains(active)) return;
      keyRef.current(e);
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // ---------- 小秘书的「当前」:这一镜、画布上选中的(手机上是打开着的那一页)、正在改的译文语言 ----------
  const focusNode = ((): FocusItem | null => {
    const ref = url.node;
    const kind = ASSISTANT_CUE_KINDS.find((k) => k === ref?.kind);
    // 选中的是这一镜自己(本镜属性):已经写了是哪一镜
    if (!ref || !kind || !shown || !canvas?.nodes.some((n) => sameNode(n.ref, ref))) return null;
    const label = nodeLabel(ref, shown, canvas, { entityName: (id) => codex.find((c) => c.id === id)?.name, imageName, videoName: videos.nameOf });
    return { kind, id: ref.id, label };
  })();
  const fromLine = lines.find((l) => l.slug === search?.get("storyline"));
  useAssistantFocus(
    shown
      ? {
          storyline: fromLine ? { id: fromLine.slug, label: fromLine.title } : null,
          shot: { id: shotId, label: shown.title?.trim() || shotId },
          selected: focusNode ? [focusNode] : [],
          language: editLang.lang,
        }
      : null,
  );

  // ---------- 渲染 ----------
  const totalMs = shown?.beats.reduce((n, b) => n + b.durationMs, 0) ?? 0;
  const lineTitle = lines.find((l) => l.slug === (search?.get("storyline") ?? "main"))?.title;
  const title = shown?.title?.trim() || shotId;
  const theme = project?.theme ?? DEFAULT_THEME;

  /** 现在生成不了的原因(弹层的主按钮变灰并说明;手机上点了再说) */
  const genBlock = (target: GenTarget): string | null => {
    if (lockReason) return lockReason;
    if (target.kind === "node") return promptWrites.stateOf(target) ? "AI 正在写画面提示词，写好了再生成" : null;
    const beat = shown?.beats.find((b) => b.id === target.beatId);
    const model = genSettings.get(target.beatId)?.model;
    const chars = beat ? beatVideoPromptOf(beat, promptCtx).text.length : 0;
    const max = model?.capabilities.maxPromptChars;
    if (max !== undefined && chars > max) return `视频提示词 ${chars} 字，${model!.label} 最多 ${max} 字，先压缩一下`;
    return promptWrites.stateOf(target) ? "AI 正在写视频提示词，写好了再生成" : null;
  };
  /** 删不了的原因 */
  const removeBlockOf = (ref: NodeRef): string | null => {
    if (lockReason || ref.kind !== "beat" || !shown) return lockReason;
    if (shown.beats.length <= 1) return "分镜至少要有一拍";
    return shown.choices.some((c) => c.anchorBeat === ref.id) ? "后面接着选择卡，先改接或删掉它" : null;
  };
  const copyBlockOf = (ref: NodeRef): string | null =>
    lockReason ?? (ref.kind === "choice" && shown?.beats.every((b) => shown.choices.some((c) => c.anchorBeat === b.id)) ? "每一拍都已经接了选择" : null);

  // ---------- 编辑弹层 ----------
  const desk = useTranslationDesk(projectId, editLang.lang);
  /** 当前剧情线和结局信息的关键选择候选(这一镜在这条线里是结局才有;没指定线时找它是结局的那条) */
  const ending = useMemo(() => {
    const requested = search?.get("storyline") ?? null;
    const graphs = graphsRef.current;
    const isEnding = (i: number) => graphs[i]?.data?.graph?.nodes.some((n) => n.kind === "ending" && n.shot === shotId) ?? false;
    const index = requested ? lines.findIndex((l) => l.slug === requested) : lines.findIndex((_, i) => isEnding(i));
    const line = index >= 0 ? lines[index]!.slug : (requested ?? "main");
    const data = index >= 0 ? graphs[index]?.data : undefined;
    if (!data?.graph || !isEnding(index)) return { line, targets: null };
    const reachable = reachableShots(playedGraph(data.graph, data.shots, data.route), (sid) => data.choiceLines.filter((l) => l.fromShot === sid).map((l) => l.toShot));
    return {
      line,
      targets: data.shots.filter((x) => x.id !== shotId && reachable.has(x.id) && (x.choices ?? 0) > 0).map((x) => ({ value: x.id, label: x.title || x.id })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, graphsStamp, search, shotId]);
  const editRef = url.edit;
  const editorId = editRef && shown ? editorOf(editRef, shown) : null;
  const editIssues = useMemo(() => (editRef ? issues.filter((i) => sameNode(i.node, editRef)) : []), [issues, editRef]);
  const editorEnv = useMemo<EditorEnv | null>(() => {
    if (!shown || (!editRef && !onPhone)) return null;
    return {
      projectId,
      project,
      shot: shown,
      lockReason,
      desk: editLang.lang ? desk : null,
      change,
      conflicts: s.session?.conflicts ?? [],
      keepMine: (id) => report(s.keepMine(id)),
      dismiss: s.dismiss,
      issues: editIssues,
      entities: s.entities,
      variables,
      entityName: (id) => codex.find((c) => c.id === id)?.name,
      shots: shotSummaries,
      open: jump,
      media,
      board: { images, codex, promptCtx, imageName, canAddImage, videos },
      voice,
      prompt: promptEnv,
      storyline: ending.line,
      endingTargets: ending.targets,
      saved: s.status === "saved",
    };
  }, [shown, editRef, onPhone, projectId, project, lockReason, editLang.lang, desk, change, s, report, editIssues, variables, codex, shotSummaries, jump, media, images, promptCtx, imageName, canAddImage, videos, voice, promptEnv, ending]);
  /** 网址里的弹层还在不在(删掉了、分享的旧链接):不在就不开,并从网址里去掉 */
  const editExists = useMemo(() => {
    if (!editRef || !shown || !editorId) return false;
    switch (editorId) {
      case "beat": return shown.beats.some((b) => b.id === editRef.id);
      case "choice": return shown.choices.some((c) => c.id === editRef.id);
      case "shotProps": return true;
      case "entityRef": return codex.some((c) => c.id === editRef.id);
      default: return Boolean(canvas?.nodes.some((n) => sameNode(n.ref, editRef)));
    }
  }, [editRef, shown, editorId, shotSummaries, codex, canvas]);
  const loaded = Boolean(shown) && graphsReady && graphData !== undefined;
  useEffect(() => {
    // 节点没了(比如刚删掉):弹层关掉,选中也一并去掉,免得网址留着找不到的节点
    if (!url.edit || !loaded || editExists) return;
    if (onPhone) phoneHistory?.replace(editHref());
    else writeUrl(selected ? { node: selected } : {}, "replace");
  }, [url.edit, selected, loaded, editExists, writeUrl, onPhone, phoneHistory, editHref]);

  if (s.query.isError) {
    return (
      <div className="graph-page shc-page" style={pageStyle}>
        <div className="graph-empty">
          <h3>读不到这个分镜</h3>
          <p>{s.query.error instanceof Error ? s.query.error.message : "请刷新再试"}</p>
        </div>
      </div>
    );
  }
  if (!shown) return <Loading />;

  const env: ShotNodeEnv = {
    locked,
    issues: issueNodes,
    onEnterShot: enterShot,
    onPortMenu: (beatId, port, el) => {
      const r = el.getBoundingClientRect();
      openPortMenu({ beat: beatId, port }, { x: r.left, y: r.bottom + 6 });
    },
    onPortFiles,
    onPrefer,
    onVideoMenu: (beatId, el) => {
      const r = el.getBoundingClientRect();
      setVideoMenu({ beat: beatId, at: { x: r.left, y: r.bottom + 6 } });
    },
    onVideoFiles: (beatId, files) => {
      if (locked) return;
      videoTarget.current = beatId;
      videoUploader.send(files);
    },
    onVideoAsset: (beatId, file) => setBeatVideo(beatId, { assetId: file.assetId, ...(file.variant ? { variant: file.variant } : {}) }),
  };
  const selectedPlaced = selected ? placedByKey.get(formatNodeRef(selected)) : undefined;

  let modal: React.ReactNode = null;
  if (!onPhone && editorEnv && editRef && editorId && editExists && canvas) {
    const onCanvas = placedByKey.has(formatNodeRef(editRef));
    let meta = "";
    let primary: EditModalProps["primary"] = { label: "完成", run: closeEditor };
    if (editRef.kind === "beat") {
      const b = shown.beats.find((x) => x.id === editRef.id)!;
      const stale = staleVoices(b);
      const status = media.get(b.id)?.status ?? "none";
      meta = `${b.shotSize} · ${b.cameraMove} · ${Number((b.durationMs / 1000).toFixed(1))} 秒 · ${BEAT_STATUS_LABEL[status]}${stale ? ` · ${stale} 句需重新配音` : ""}`;
      const target: GenTarget = { kind: "beat", beatId: b.id };
      const settings = genSettings.get(b.id);
      const promptChars = beatVideoPromptOf(b, promptCtx).text.length;
      primary = {
        label: status === "ready" ? "重新生成视频" : "生成视频",
        run: () => generate(target),
        busy: gen.busy.has(genKey(target)) || status === "busy",
        disabled: genBlock(target),
        aside: settings && videoModels.data ? (
          <GenSettingsAside
            key={b.id}
            settings={settings}
            models={genModels}
            work={workGen}
            ports={portViews.get(b.id)}
            promptChars={promptChars}
            beatCount={shown.beats.length}
            locked={lockReason}
            onSet={(value) => setBeatGen(b.id, value)}
            onApplyAll={setAllBeatGen}
          />
        ) : undefined,
      };
    } else if (editorId === "imageAi") {
      const node = shown.board.nodes.find((n) => n.id === editRef.id);
      const st = images.aiNode(editRef.id);
      const owner = node?.kind === "imageAi" && node.owner ? node.owner : undefined;
      const no = owner ? beatIndex(owner.beatId) + 1 : 0;
      const AI_STATUS = { empty: "还没出图", busy: "出图中", picked: "有图了", failed: "上一轮没出来" } as const;
      meta = `${no > 0 ? `跟随第 ${no} 拍 · ${owner!.when === "end" ? "结束时" : "开始时"}的画面` : "不跟随哪一拍"} · ${AI_STATUS[st.status]}`;
      const target: GenTarget = { kind: "node", nodeId: editRef.id };
      primary = {
        label: st.rounds.length > 0 ? "再生成一轮" : "生成一轮",
        run: () => generate(target),
        busy: gen.busy.has(genKey(target)) || st.status === "busy",
        disabled: genBlock(target),
      };
    } else if (editorId === "imageFile") {
      const wires = canvas.edges.filter((e) => sameNode(e.from.node, editRef)).length;
      const node = shown.board.nodes.find((n) => n.id === editRef.id);
      const file = node?.kind === "image" ? images.fileOf(node.asset) : undefined;
      meta = `${file ? (file.source === "ai" ? "AI 生成" : "上传") : "素材库里找不到这张图"} · ${wires > 0 ? `接在 ${wires} 个口上` : "草稿"}`;
      primary = { label: "替换文件", run: () => setPicker({ replace: editRef.id }), disabled: lockReason };
    } else if (editorId === "video") {
      const beatId = wiredVideoBeat(editRef.id);
      meta = beatId !== undefined ? `第 ${beatIndex(beatId) + 1} 拍直接播它` : "草稿 · 还没指定给哪一拍";
      primary = { label: "替换文件", run: () => setVideoPicker({ replace: editRef.id }), disabled: lockReason };
    } else if (editRef.kind === "choice") {
      const c = shown.choices.find((x) => x.id === editRef.id)!;
      meta = `接在第 ${beatIndex(c.anchorBeat) + 1} 拍后 · ${c.options.length} 个选项`;
    } else if (editorId === "shotProps") {
      meta = `${shown.beats.length} 拍 · ${Number((totalMs / 1000).toFixed(1))} 秒${ending.targets ? " · 结局" : ""}`;
    } else if (editorId === "portal") {
      meta = canvas.nodes.find((n) => sameNode(n.ref, editRef))?.band === "entry" ? "入口 · 只读" : "出口 · 只读";
      primary = { label: "进入那一镜", run: () => enterShot(editRef.id) };
    } else if (editorId === "entityRef") {
      const type = codex.find((c) => c.id === editRef.id)?.type;
      meta = `${type ? codexTypeLabel(type) : "设定"} · 只读`;
      primary = { label: "去人物与场景页编辑", run: () => router.push(`/create/projects/${projectId}/codex?${type ? `type=${type}&` : ""}entity=${encodeURIComponent(editRef.id)}`) };
    } else if (editorId === "variableRef") {
      meta = "变量 · 只读";
      primary = { label: "去作品结构编辑", run: () => router.push(`/create/projects/${projectId}`) };
    }
    const structural = editRef.kind === "beat" || editRef.kind === "choice";
    const removeBlock = removeBlockOf(editRef);
    const copyBlock = copyBlockOf(editRef);
    modal = (
      <EditModal
        edit={editRef}
        editor={editorId}
        env={editorEnv}
        canvas={canvas}
        meta={meta}
        crumb={crumbs.length ? nodeLabel(crumbs[crumbs.length - 1]!, shown, canvas, { entityName: editorEnv.entityName, imageName, videoName: videos.nameOf }) : null}
        siblings={siblingsOf(editRef, shown, canvas)}
        editLang={editLang}
        saveStatus={s.status}
        issueCount={editIssues.filter((i) => i.level === "issue").length}
        primary={primary}
        notice={notice ? { text: notice.text, undo: notice.undo ? () => { report(s.undo()); setNotice(null); } : undefined, close: () => setNotice(null) } : null}
        menu={{
          locate: onCanvas
            ? () => {
                closeEditor();
                setCenterOn({ key: formatNodeRef(editRef), n: Date.now() });
              }
            : undefined,
          duplicate: structural
            ? {
                label: editRef.kind === "beat" ? "复制这一拍" : "复制这张选择卡",
                disabled: copyBlock,
                run: () => {
                  const copy = duplicateNode(editRef);
                  if (copy) writeUrl({ edit: copy }, "replace");
                },
              }
            : undefined,
          remove: structural
            ? { label: editRef.kind === "beat" ? "删除这一拍" : "删除这张选择卡", disabled: removeBlock, run: () => void deleteNode(editRef) }
            : editRef.kind === "image"
              ? { label: "删除这个图片节点", disabled: lockReason, run: () => void deleteNode(editRef) }
              : editRef.kind === "video"
                ? { label: wiredVideoBeat(editRef.id) !== undefined ? "去掉这一拍的指定成片" : "删除这个视频节点", disabled: lockReason, run: () => void deleteNode(editRef) }
                : undefined,
        }}
        onBack={back}
        onSwitch={(ref) => writeUrl({ edit: ref }, "replace")}
        onClose={closeEditor}
        onAdd={(add, opts) => (add.kind === "imagePort" ? opts.at && openPortMenu(add.port, opts.at) : onConnAdd(add, opts.shotId))}
        onBeatVideo={beatVideoAction}
      />
    );
  }

  const savePanel: SavePanelProps = {
    projectId,
    shotId,
    status: s.status,
    error: s.error,
    conflicts: s.session?.conflicts ?? [],
    rejections: s.session?.rejections ?? [],
    where,
    previewing: preview?.point.id ?? null,
    onPreview: (p) => void openPreview(p),
    onRestore: restore,
    onKeepMine: (id) => report(s.keepMine(id)),
    onDismiss: s.dismiss,
    onRetry: () => void s.flush(),
  };

  /** 生成前要先问的那一个 */
  let genConfirm: GenConfirmProps | null = null;
  if (gen.ask) {
    const { target, question } = gen.ask;
    const beatId = target.kind === "beat" ? target.beatId : undefined;
    const ports = beatId ? portViews.get(beatId) : undefined;
    const refsWired = beatId ? (shown.board.beats.find((b) => b.beatId === beatId)?.refs?.length ?? 0) : 0;
    genConfirm = {
      question,
      what: target.kind === "beat" ? "video" : "image",
      fitModels: beatId && question.kind === "unusable" ? modelsFitting(portModels, question.items, refsWired, ports?.model?.key) : [],
      canMakeFirst: Boolean(beatId) && (question.kind === "noImage" && question.nodeId ? true : canCreateAt({ beat: beatId ?? "", port: "first" })),
      onAnswer: gen.answer,
      onPrefer: (prefer) => {
        if (!beatId) return;
        onPrefer(beatId, prefer);
        gen.retry();
      },
      onModel: (modelKey) => beatId && switchModel(beatId, modelKey),
      onMakeFirst: () => beatId && makeFirst(beatId, question.kind === "noImage" ? question.nodeId : undefined),
      onCancel: gen.cancel,
    };
  }

  /** 选文件的输入框、素材库:画布和手机版共用 */
  const pickers = (
    <>
      {uploader.fileInput}
      {videoUploader.fileInput}
      {videoPicker && (
        <AssetPickerOverlay
          projectId={projectId}
          kind="video"
          title={videoPicker.replace ? "换一段视频" : videoPicker.beat ? `选一段视频给第 ${beatIndex(videoPicker.beat) + 1} 拍` : "选一段视频放到画布上"}
          hint={
            videoPicker.replace
              ? "点一段就换成它。也可以把 MP4 直接拖进来上传。"
              : videoPicker.beat
                ? "点一段，这一拍就直接播它。之前几轮生成的也在里面。也可以把 MP4 直接拖进来上传。"
                : "点一段就放成草稿。也可以把 MP4 直接拖进来上传。"
          }
          onClose={() => setVideoPicker(null)}
          onPick={(file) => {
            const { beat, replace } = videoPicker;
            setVideoPicker(null);
            const cur = viewRef.current;
            if (replace && cur) apply(replaceVideoOps(cur, replace, assetOf(file)));
            else if (beat) setBeatVideo(beat, assetOf(file));
            else addVideoDraft(assetOf(file));
          }}
        />
      )}
      {picker && (
        <AssetPickerOverlay
          projectId={projectId}
          title={picker.replace ? "换一张图" : picker.port ? "选一张图接上" : "选一张图放到画布上"}
          hint={picker.replace ? "点一张就换成它，接着的线不变。也可以把图片直接拖进来上传。" : "点一张就用它。也可以把图片直接拖进来上传。"}
          onClose={() => setPicker(null)}
          onPick={(file) => {
            const { port, replace } = picker;
            setPicker(null);
            if (replace) replaceFile(replace, file);
            else addFile(file, port);
          }}
        />
      )}
    </>
  );

  if (onPhone && editorEnv && canvas && phoneHistory) {
    const undoNotice = () => {
      report(s.undo());
      setNotice(null);
    };
    const leave = (href: string) =>
      void s.flush().then((ok) => {
        if (ok) router.push(href);
        else setNotice({ text: "改动还没存上，存好了再离开" });
      });
    const line = search?.get("storyline");
    const uploading = uploader.uploading || videoUploader.uploading;
    const uploadError = uploader.error ?? videoUploader.error;
    const progress = uploader.uploading ? uploader.progress : videoUploader.progress;
    const estimate = gen.ask?.target.kind === "beat" ? genSettings.get(gen.ask.target.beatId)?.estimate : undefined;
    const phoneApi: PhoneApi = {
      shot: shown,
      canvas,
      title,
      ...(lineTitle ? { lineTitle } : {}),
      allIssues: issues,
      preview: preview
        ? {
            label: formatPointTime(preview.point.createdAt),
            restore: () => void restore(preview.point).catch((err: unknown) => setNotice({ text: err instanceof Error ? err.message : "恢复失败，请重试" })),
            exit: () => setPreview(null),
          }
        : null,
      editLang,
      save: savePanel,
      unsaved: (s.session?.pending.length ?? 0) + (s.session?.inflight?.ops.length ?? 0),
      history: { undo: () => void report(s.undo()), redo: () => void report(s.redo()), canUndo: s.canUndo, canRedo: s.canRedo },
      notice: notice ? { text: notice.text, ...(notice.undo ? { undo: undoNotice } : {}), close: () => setNotice(null) } : previewError ? { text: previewError, close: () => setPreviewError(null) } : null,
      notify: (text, undo) => setNotice({ text, undo }),
      upload: uploading
        ? { text: `${uploader.uploading ? "图片" : "视频"}上传中${progress ? ` ${Math.round(progress * 100)}%` : "…"}` }
        : uploadError
          ? {
              text: uploadError,
              close: () => {
                uploader.clearError();
                videoUploader.clearError();
              },
            }
          : null,
      nav: {
        history: phoneHistory,
        open: jump,
        swap: (ref) => phoneHistory.replace(editHref(ref)),
        up: () => phoneHistory.up(editHref()),
        toGraph: () => leave(`/create/projects/${projectId}/graph${line ? `?storyline=${encodeURIComponent(line)}` : ""}`),
        enterShot,
        goTo: leave,
      },
      addBeat,
      addChoice,
      moveBeat: (id, index) => view && apply([moveToIndexOp(view, { kind: "beats" }, id, index)]),
      removeBlock: removeBlockOf,
      copyBlock: copyBlockOf,
      remove: deleteNode,
      duplicate: duplicateNode,
      ports: portViews,
      uploadImage: (port) => {
        uploadTarget.current = port ?? null;
        uploader.open();
      },
      pickImage: (port) => setPicker(port ? { port } : {}),
      replaceImage: (nodeId) => setPicker({ replace: nodeId }),
      createImage: (node, port) => addImage({ id: newContentId("node"), kind: "imageAi", ...node }, port),
      connect: (port, src) => {
        if (!view) return;
        const ops = connectImageOps(view, port, src);
        if (!Array.isArray(ops)) setNotice({ text: ops.refused });
        else apply(ops);
      },
      disconnect: (port, src) => view && apply(disconnectImageOps(view, port, src)),
      prefer: onPrefer,
      beatVideo: beatVideoAction,
      uploadVideo: () => {
        videoTarget.current = null;
        videoUploader.open();
      },
      pickVideo: () => setVideoPicker({}),
      replaceVideo: (nodeId) => setVideoPicker({ replace: nodeId }),
      assignVideo: (beatId, nodeId) => {
        if (!view) return;
        const ops = wireVideoOps(view, beatId, nodeId, { newNodeId: () => newContentId("node") });
        if (!Array.isArray(ops)) setNotice({ text: ops.refused });
        else if (apply(ops)) setNotice({ text: `第 ${beatIndex(beatId) + 1} 拍改播这段视频`, undo: true });
      },
      gen: {
        models: genModels,
        work: workGen,
        ready: videoModels.data !== undefined,
        settings: (beatId) => genSettings.get(beatId),
        set: (beatId, value) => void setBeatGen(beatId, value),
        setAll: setAllBeatGen,
        busy: (target) => gen.busy.has(genKey(target)),
        block: genBlock,
        run: generate,
        confirm: genConfirm ? { ...genConfirm, ...(estimate ? { estimate: estimateText(estimate) } : {}) } : null,
      },
    };
    return (
      <div ref={rootRef}>
        <PhoneView api={phoneApi} env={editorEnv} edit={editRef && editorId && editExists ? { ref: editRef, editor: editorId } : null} land={land} />
        {pickers}
      </div>
    );
  }

  return (
    <div className="graph-page shc-page" ref={rootRef} style={pageStyle}>
      <div className="canvas-workspace-bar shc-bar">
        <div>
          <button type="button" className="shc-title" title="本镜属性" onClick={() => openEditor({ kind: "shot", id: shown.id })}>
            {title}
          </button>
          <span className="shc-meta">
            {lineTitle ? `${lineTitle} · ` : ""}
            {shown.beats.length} 拍 · {Number((totalMs / 1000).toFixed(1))} 秒
          </span>
        </div>
        <div className="canvas-bar-actions">
          <EditLangSwitch edit={editLang} />
          <SaveStatusButton {...savePanel} />
        </div>
      </div>
      {preview && (
        <div className="shc-banner preview" role="status">
          <span>
            正在预览 {formatPointTime(preview.point.createdAt)} 的版本（{RESTORE_REASON_LABEL[preview.point.reason]}）。预览只是看，不会改动。
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void restore(preview.point).catch((err: unknown) => setPreviewError(err instanceof Error ? err.message : "恢复失败，请重试"))}>
            恢复到这一版
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreview(null)}>
            退出预览
          </button>
        </div>
      )}
      {!preview && editLang.lang && (
        <div className="shc-banner lang" role="status">
          正在改{langName(editLang.lang)}译文：双击节拍、选择或页头标题，在弹层里逐条改。加拍、删拍、连线、时长，切回{langName(editLang.source)}再改。
        </div>
      )}
      {previewError && (
        <div className="shc-banner error" role="alert">
          {previewError}
          <button type="button" className="shc-link-btn" onClick={() => setPreviewError(null)}>
            知道了
          </button>
        </div>
      )}
      <div className="canvas-frame" {...islandFrameProps(theme)}>
        <CanvasStackNav titles={{ project: project?.title ?? "作品", shot: title }} />
        <div className="graph-canvas shc-canvas" tabIndex={-1}>
          <ShotNodeEnvContext.Provider value={env}>
            <ReactFlowProvider>
              <FlowView
                nodes={flowNodes}
                edges={flowEdges}
                focusKey={selected ? formatNodeRef(selected) : null}
                centerOn={centerOn}
                ready={graphsReady}
                onNodesChange={onNodesChange}
                onNodeDragStop={onNodeDragStop}
                onConnect={onConnect}
                onConnectEnd={onConnectEnd}
                isValidConnection={isValidConnection}
                onNodeClick={(ref) => {
                  setSelectedEdge(null);
                  select(ref);
                  rootRef.current?.querySelector<HTMLElement>(".shc-canvas")?.focus({ preventScroll: true });
                }}
                onNodeDoubleClick={(ref) => {
                  if (ref.kind === "shot") enterShot(ref.id);
                  else if (editorOf(ref, shown)) openEditor(ref);
                }}
                onEdgeClick={(id) => {
                  select(undefined);
                  setSelectedEdge(id);
                }}
                onPaneClick={(at) => {
                  setSelectedEdge(null);
                  select(undefined);
                  // 拿起了资产栏的一段视频:点空白处放成草稿
                  if (pickedAsset?.kind === "video") {
                    pickAsset(null);
                    onPaneVideo(pickedAsset, at);
                  }
                }}
                onPaneVideo={onPaneVideo}
                editIsland={
                  <Island className="isl-edit" role="toolbar" aria-label="编辑">
                    <IslandMenu
                      icon="plus"
                      label="添加"
                      ariaLabel="添加"
                      collapsible
                      items={[
                        {
                          key: "beat",
                          label: "节拍",
                          note: selected?.kind === "beat" ? "加在选中的这一拍后面" : "加在最后",
                          disabled: locked,
                          onSelect: () => void addBeat(),
                        },
                        {
                          key: "choice",
                          label: "选择",
                          note: freeBeat ? `接在第 ${beatIndex(freeBeat) + 1} 拍后面，播完弹出` : "每一拍都已经接了选择",
                          disabled: locked || !freeBeat,
                          onSelect: () => void addChoice(),
                        },
                        {
                          key: "image-upload",
                          label: "图片 · 上传",
                          note: "先放成草稿，再连到要用它的口",
                          disabled: locked,
                          onSelect: () => {
                            uploadTarget.current = null;
                            uploader.open();
                          },
                        },
                        {
                          key: "image-library",
                          label: "图片 · 从素材库选",
                          note: "先放成草稿，再连到要用它的口",
                          disabled: locked,
                          onSelect: () => setPicker({}),
                        },
                        {
                          key: "video-library",
                          label: "视频 · 从素材库选",
                          note: "先放成草稿，再连到节拍的「指定成片」口；也可以把资产栏的视频直接拖到节拍卡上",
                          disabled: locked,
                          onSelect: () => setVideoPicker({}),
                        },
                        {
                          key: "image-ai",
                          label: "图片 · AI 生成",
                          note: "不跟随哪一拍，画面提示词自己写；从节拍的首帧口新建的才跟随那一拍",
                          disabled: locked,
                          onSelect: () => addImage({ id: newContentId("node"), kind: "imageAi" }),
                        },
                      ]}
                    />
                    <IslandSep />
                    <IslandButton icon="undo" aria-label={`撤销（${isMac() ? "⌘Z" : "Ctrl+Z"}）`} disabled={locked || !s.canUndo} onClick={() => report(s.undo())} />
                    <IslandButton icon="redo" aria-label={`重做（${isMac() ? "⇧⌘Z" : "Ctrl+Y"}）`} disabled={locked || !s.canRedo} onClick={() => report(s.redo())} />
                  </Island>
                }
                viewExtras={
                  <IslandButton icon="layers" label="引用层" collapsible aria-pressed={showRefs} onClick={toggleRefs} title="引用层：本镜 @ 到的设定、选项改动的变量" />
                }
              />
            </ReactFlowProvider>
          </ShotNodeEnvContext.Provider>
          {selectedPlaced && !url.edit && (
            <SelectionBar
              placed={selectedPlaced}
              shot={shown}
              media={selected?.kind === "beat" ? media.get(selected.id) : undefined}
              lockReason={lockReason}
              confirmDelete={confirmDelete}
              onConfirmDelete={setConfirmDelete}
              onDelete={() => selected && deleteNode(selected)}
              onDuration={setDuration}
              onEdit={selected && editorOf(selected, shown) ? () => openEditor(selected) : undefined}
              onEnterShot={enterShot}
              projectId={projectId}
              entityType={selected?.kind === "entity" ? codex.find((c) => c.id === selected.id)?.type : undefined}
            />
          )}
          {!selectedPlaced && <div className="shc-hint">单击选中 · 双击或回车打开编辑 · 拖动节拍调顺序</div>}
          {(uploader.uploading || uploader.error) && (
            <div className="shc-toast" role="status">
              <span>{uploader.uploading ? `图片上传中${uploader.progress ? ` ${Math.round(uploader.progress * 100)}%` : "…"}` : uploader.error}</span>
              {uploader.error && (
                <button type="button" className="shc-link-btn" aria-label="关闭提示" onClick={uploader.clearError}>
                  ✕
                </button>
              )}
            </div>
          )}
          {(videoUploader.uploading || videoUploader.error) && (
            <div className="shc-toast" role="status">
              <span>{videoUploader.uploading ? `视频上传中${videoUploader.progress ? ` ${Math.round(videoUploader.progress * 100)}%` : "…"}` : videoUploader.error}</span>
              {videoUploader.error && (
                <button type="button" className="shc-link-btn" aria-label="关闭提示" onClick={videoUploader.clearError}>
                  ✕
                </button>
              )}
            </div>
          )}
          {notice && !modal && !uploader.uploading && !uploader.error && !videoUploader.uploading && !videoUploader.error && (
            <div className="shc-toast" role="status">
              <span>{notice.text}</span>
              {notice.undo && (
                <button
                  type="button"
                  className="shc-link-btn"
                  onClick={() => {
                    report(s.undo());
                    setNotice(null);
                  }}
                >
                  撤销
                </button>
              )}
              <button type="button" className="shc-link-btn" aria-label="关闭提示" onClick={() => setNotice(null)}>
                ✕
              </button>
            </div>
          )}
        </div>
      </div>
      {modal}
      {genConfirm && <GenConfirm {...genConfirm} />}
      {portMenu && portMenuItems.length > 0 && <FloatMenu at={portMenu.at} title={portMenuTitle} items={portMenuItems} onClose={() => setPortMenu(null)} />}
      {videoMenu && videoMenuItems.length > 0 && (
        <FloatMenu at={videoMenu.at} title={`第 ${beatIndex(videoMenu.beat) + 1} 拍的指定成片`} items={videoMenuItems} onClose={() => setVideoMenu(null)} />
      )}
      {pickers}
    </div>
  );
}

/** React Flow 本体:要在 Provider 里面才能用视口(适应、定位) */
function FlowView({
  nodes,
  edges,
  focusKey,
  centerOn,
  ready,
  onNodesChange,
  onNodeDragStop,
  onConnect,
  onConnectEnd,
  isValidConnection,
  onNodeClick,
  onNodeDoubleClick,
  onEdgeClick,
  onPaneClick,
  onPaneVideo,
  editIsland,
  viewExtras,
}: {
  nodes: Node[];
  edges: Edge[];
  focusKey: string | null;
  /** 弹层菜单里的「在画布上定位」:把这个节点移到中间 */
  centerOn: { key: string; n: number } | null;
  ready: boolean;
  onNodesChange: (changes: NodeChange[]) => void;
  onNodeDragStop: (e: unknown, node: Node) => void;
  onConnect: (c: Connection) => void;
  onConnectEnd: (event: MouseEvent | TouchEvent, state: FinalConnectionState) => void;
  isValidConnection: (c: Connection | Edge) => boolean;
  onNodeClick: (ref: NodeRef) => void;
  onNodeDoubleClick: (ref: NodeRef) => void;
  onEdgeClick: (id: string) => void;
  /** at = 点的位置(画布坐标) */
  onPaneClick: (at: { x: number; y: number }) => void;
  /** 资产栏的视频拖到空白处松手(画布坐标) */
  onPaneVideo: (file: AssetFile, at: { x: number; y: number }) => void;
  editIsland: React.ReactNode;
  viewExtras: React.ReactNode;
}) {
  const { fitView, getNode, setCenter, getZoom, screenToFlowPosition } = useReactFlow();
  const measured = useNodesInitialized();
  const [minimap, setMinimap] = useState(false);
  const fit = useCallback(() => void fitView({ padding: 0.18, duration: 280, maxZoom: 1 }), [fitView]);
  // 打开时整图入屏;带着 ?node= 打开(分享的链接)时把那个节点移到中间
  const framed = useRef(false);
  useEffect(() => {
    if (framed.current || nodes.length === 0 || !ready || !measured) return;
    framed.current = true;
    const target = focusKey ? getNode(focusKey) : undefined;
    requestAnimationFrame(() => {
      if (target) void setCenter(target.position.x + (target.width ?? 0) / 2, target.position.y + (target.height ?? 0) / 2, { zoom: Math.max(getZoom(), 0.9) });
      else void fitView({ padding: 0.18, maxZoom: 1 });
    });
  }, [nodes.length, ready, measured, focusKey, getNode, setCenter, getZoom, fitView]);
  useEffect(() => {
    if (!centerOn) return;
    const target = getNode(centerOn.key);
    if (target) void setCenter(target.position.x + (target.width ?? 0) / 2, target.position.y + (target.height ?? 0) / 2, { zoom: Math.max(getZoom(), 0.9), duration: 280 });
  }, [centerOn, getNode, setCenter, getZoom]);
  const locate = useCallback(() => {
    const target = focusKey ? getNode(focusKey) : undefined;
    if (target) void setCenter(target.position.x + (target.width ?? 0) / 2, target.position.y + (target.height ?? 0) / 2, { zoom: getZoom(), duration: 280 });
  }, [focusKey, getNode, setCenter, getZoom]);
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={shotNodeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={onNodeDragStop}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      isValidConnection={isValidConnection}
      onNodeClick={(_, n) => {
        const ref = parseNodeRef(n.id);
        if (ref) onNodeClick(ref);
      }}
      onNodeDoubleClick={(_, n) => {
        const ref = parseNodeRef(n.id);
        if (ref) onNodeDoubleClick(ref);
      }}
      onEdgeClick={(_, e) => onEdgeClick(e.id)}
      onPaneClick={(e) => onPaneClick(screenToFlowPosition({ x: e.clientX, y: e.clientY }))}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(VIDEO_DRAG_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        // 落在节拍卡上的由节拍卡接(设为指定成片),这里只接空白处
        if (e.defaultPrevented || !e.dataTransfer.types.includes(VIDEO_DRAG_MIME)) return;
        e.preventDefault();
        try {
          const file = JSON.parse(e.dataTransfer.getData(VIDEO_DRAG_MIME)) as AssetFile;
          const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          onPaneVideo(file, { x: at.x - 80, y: at.y - 61 });
        } catch {
          // 不是本应用拖出的同名类型
        }
      }}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      zoomOnDoubleClick={false}
      minZoom={0.2}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} color="var(--canvas-grid)" />
      {editIsland && <Panel position="top-right">{editIsland}</Panel>}
      <Panel position="bottom-right">
        <ViewIsland onFit={fit} onLocate={focusKey ? locate : undefined} minimapOpen={minimap} onMinimap={() => setMinimap((m) => !m)}>
          {viewExtras}
        </ViewIsland>
      </Panel>
      {minimap && <MiniMap pannable zoomable position="bottom-left" />}
    </ReactFlow>
  );
}
