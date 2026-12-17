"use client";

/**
 * 新分镜页(方案「分镜画布新布局」,ADR-080):一张全屏节点画布,不分屏。
 * - 节点按带排布,打开即整齐(shot-layout.ts);拖动节拍即重排;连线直接写进字段(canvas-model 的连线规则);
 * - 单击只选中(?node=),底部中间出现选中浮条;双击或回车打开编辑弹层(?edit=);
 * - 改动是带旧值的小操作,停手约 1 秒自动保存(use-shot-session.ts);⌘Z / ⇧⌘Z 撤销重做;
 * - 顶栏右侧是保存状态,点开是恢复点;开了多语言的作品,旁边是编辑语言切换,切到译文时结构不能改;
 * - 快捷键只在焦点位于画布或弹层里时起作用(焦点在 AI 小秘书面板里不响应),⌘J 留给小秘书。
 * 和旧分镜页并存到第 2B 期的切换。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  type RestorePointSummary,
} from "@actiwave/api/react";
import { Beat, ChoiceCard, newContentId, type IdleClip, type Shot } from "@actiwave/dsl";
import {
  KINDS,
  deleteOp,
  formatNodeRef,
  insertOp,
  moveToIndexOp,
  parseNodeRef,
  sameNode,
  setOp,
  shotCanvas,
  shotEdgeRule,
  shotIssues,
  splitPortId,
  type CanvasEdge,
  type NodeRef,
  type OpTarget,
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
import { langName } from "@/lib/localization";
import { canvasSearch, readCanvasUrl, shotPageHref } from "./canvas-url";
import { useBeatMedia } from "./beat-media";
import { layoutShot, readingOrder, type PlacedNode } from "./shot-layout";
import { ShotNodeEnvContext, shotNodeTypes, type ShotNodeEnv } from "./shot-nodes";
import { SaveStatusButton, restorePointsKey, RESTORE_REASON_LABEL, formatPointTime } from "./restore-panel";
import { SelectionBar } from "./selection-bar";
import { useShotSession, type Refusal } from "./use-shot-session";

const REF_LAYER_KEY = (projectId: string) => `actiwave.shotCanvas.refs.${projectId}`;
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** 选择卡和选项的新 id(EntityId:小写字母开头) */
function freshId(prefix: "ch" | "opt"): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** 节点种类 → React Flow 的卡片类型 */
function flowType(p: PlacedNode): keyof typeof shotNodeTypes {
  switch (p.node.band) {
    case "axis": return "beat";
    case "interaction": return "choice";
    case "entry":
    case "exit": return "portal";
    case "reference": return "ref";
  }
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
  const phone = formFactor === "phone";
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
  const [preview, setPreview] = useState<{ point: RestorePointSummary; shot: Shot } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const openPreview = useCallback(
    async (point: RestorePointSummary) => {
      setPreviewError(null);
      try {
        const detail = await api.creatorShotRestorePoint(projectId, shotId, point.id);
        setPreview({ point, shot: detail.shot });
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
    : phone
      ? "手机上只能看，到电脑上改"
      : editLang.lang
        ? `正在改${langName(editLang.lang)}译文，结构切回原文再改`
        : null;
  const locked = lockReason !== null;

  // ---------- 画布内容 ----------
  const codex = useMemo(() => s.entities.map((e) => ({ id: e.slug, name: e.name, type: e.type })), [s.entities]);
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
      const graph = graphsRef.current[i]?.data?.graph;
      return graph ? [{ id: l.slug, graph }] : [];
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
    const nodes = showRefs ? canvas.nodes : canvas.nodes.filter((n) => n.band !== "reference");
    return layoutShot({
      nodes,
      anchors: new Map(shown.choices.map((c) => [c.id, c.anchorBeat])),
      optionCounts: new Map(shown.choices.map((c) => [c.id, c.options.length])),
      durations: new Map(shown.beats.map((b) => [b.id, b.durationMs])),
    });
  }, [canvas, shown, showRefs]);
  const placedByKey = useMemo(() => new Map(placed.map((p) => [p.key, p])), [placed]);
  const order = useMemo(() => readingOrder(placed), [placed]);

  const media = useBeatMedia(projectId, shown);
  const issues = useMemo(() => {
    if (!shown) return [];
    return shotIssues(shown, { codex, variables, shotIds: new Set(shotSummaries.map((x) => x.id)) });
  }, [shown, codex, variables, shotSummaries]);
  const issueNodes = useMemo(() => new Set(issues.filter((i) => i.level === "issue").map((i) => formatNodeRef(i.node))), [issues]);

  // ---------- 网址:选中和弹层 ----------
  const url = useMemo(() => readCanvasUrl(search, { readOnly: phone }), [search, phone]);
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
  const select = useCallback((ref: NodeRef | undefined) => writeUrl(ref ? { node: ref } : {}, "replace"), [writeUrl]);
  const openEditor = useCallback(
    (ref: NodeRef) => {
      if (phone) return select(ref);
      if (url.edit) writeUrl({ edit: ref }, "replace");
      else {
        pushedEdit.current = true;
        writeUrl({ edit: ref }, "push");
      }
    },
    [phone, url.edit, writeUrl, select],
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
      }
    },
    [beatIndex],
  );

  const addBeat = useCallback(() => {
    if (!view) return;
    const beat = Beat.parse({ id: newContentId("beat") });
    const after = selected?.kind === "beat" ? selected.id : undefined;
    if (apply([insertOp(view, { kind: "beats" }, beat, after)])) select({ kind: "beat", id: beat.id });
  }, [view, selected, apply, select]);

  /** 接选择卡的拍:选中的拍空着就用它,否则从后往前找第一拍空着的 */
  const freeBeat = useMemo(() => {
    if (!view) return undefined;
    const used = new Set(view.choices.map((c) => c.anchorBeat));
    if (selected?.kind === "beat" && !used.has(selected.id)) return selected.id;
    return [...view.beats].reverse().find((b) => !used.has(b.id))?.id;
  }, [view, selected]);
  const addChoice = useCallback(() => {
    if (!view || !freeBeat) return;
    const card = ChoiceCard.parse({
      id: freshId("ch"),
      anchorBeat: freeBeat,
      options: [
        { id: freshId("opt"), label: "选项一" },
        { id: freshId("opt"), label: "选项二" },
      ],
    });
    if (apply([insertOp(view, { kind: "choices" }, card)])) select({ kind: "choice", id: card.id });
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
        const idleOps = view.choices.map((c) => {
          const clips = c.idle?.clips.filter((x) => !("beat" in x.src && x.src.beat === ref.id));
          if (!c.idle || clips?.length === c.idle.clips.length) return undefined;
          return setOp(view, { kind: "choice", choice: c.id }, "idle", clips && clips.length > 0 ? { clips } : undefined);
        });
        const i = beatIndex(ref.id);
        if (!apply([...idleOps, deleteOp(view, { kind: "beats" }, ref.id)])) return false;
        setNotice({ text: `已删除第 ${i + 1} 拍`, undo: true });
      } else if (ref.kind === "choice") {
        if (!apply([deleteOp(view, { kind: "choices" }, ref.id)])) return false;
        setNotice({ text: "已删除选择卡", undo: true });
      } else return false;
      select(undefined);
      return true;
    },
    [view, apply, beatIndex, select],
  );

  const setDuration = useCallback(
    (beatId: string, ms: number) => {
      if (!view) return;
      apply([setOp(view, { kind: "beat", beat: beatId }, "durationMs", Math.max(500, Math.min(60000, Math.round(ms))))], `beat:${beatId}/durationMs`);
    },
    [view, apply],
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
      return "这条线在这一期还不能连";
    },
    [view, endOf],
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

  /** 能在画布上删的线:选项去向、待机画面;弹出时机不能删(选择卡总要接在一拍后面) */
  const edgeDeleteOps = useCallback(
    (e: CanvasEdge): Array<ShotOp | undefined> | null => {
      if (!view || e.style !== "manual") return null;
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
    [view],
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
          draggable: !locked && ref.kind === "beat" && (shown?.beats.length ?? 0) > 1,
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
            },
          };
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
    [placed, drag, selected, locked, shown, media, lastBeatId, shotSummaries],
  );
  const edgeById = useMemo(() => new Map((canvas?.edges ?? []).map((e) => [e.id, e])), [canvas]);
  const flowEdges = useMemo<Edge[]>(() => {
    if (!canvas || !shown) return [];
    return canvas.edges.flatMap((e) => {
      let source = formatNodeRef(e.from.node);
      let sourceHandle = e.from.port;
      if (e.from.node.kind === "shot" && e.from.node.id === shown.id) {
        if (!lastBeatId) return [];
        source = formatNodeRef({ kind: "beat", id: lastBeatId });
        sourceHandle = "out";
      }
      const target = formatNodeRef(e.to.node);
      if (!placedByKey.has(source) || !placedByKey.has(target)) return [];
      const deletable = !locked && edgeDeleteOps(e) !== null;
      return [
        {
          id: e.id,
          source,
          sourceHandle,
          target,
          targetHandle: e.to.port,
          className: `shc-edge ${e.style}`,
          selectable: deletable,
          deletable,
          focusable: deletable,
          selected: selectedEdge === e.id,
          zIndex: e.style === "reference" ? 0 : 1,
        },
      ];
    });
  }, [canvas, shown, lastBeatId, placedByKey, locked, edgeDeleteOps, selectedEdge]);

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
      if (!view || ref?.kind !== "beat") return;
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
      if (e.key === "Enter" && selected) {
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
        } else if (selected && (selected.kind === "beat" || selected.kind === "choice")) {
          e.preventDefault();
          if (confirmDelete) {
            deleteNode(selected);
            setConfirmDelete(false);
          } else if (!locked) setConfirmDelete(true);
        }
      }
    },
    [locked, report, s, url.edit, selected, openEditor, selectedEdge, select, order, edgeById, edgeDeleteOps, apply, confirmDelete, deleteNode],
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

  // ---------- 渲染 ----------
  const totalMs = shown?.beats.reduce((n, b) => n + b.durationMs, 0) ?? 0;
  const lineTitle = lines.find((l) => l.slug === (search?.get("storyline") ?? "main"))?.title;
  const title = shown?.title?.trim() || shotId;
  const theme = project?.theme ?? DEFAULT_THEME;

  if (s.query.isError) {
    return (
      <div className="graph-page shc-page">
        <div className="graph-empty">
          <h3>读不到这个分镜</h3>
          <p>{s.query.error instanceof Error ? s.query.error.message : "请刷新再试"}</p>
        </div>
      </div>
    );
  }
  if (!shown) return <Loading />;

  const env: ShotNodeEnv = { locked, issues: issueNodes, onEnterShot: enterShot };
  const selectedPlaced = selected ? placedByKey.get(formatNodeRef(selected)) : undefined;

  return (
    <div className="graph-page shc-page" ref={rootRef}>
      <div className="canvas-workspace-bar shc-bar">
        {phone ? (
          <div className="canvas-bar-nav">
            <CanvasStackNav variant="inline" compact titles={{ project: project?.title ?? "作品", shot: title }} />
          </div>
        ) : (
          <div>
            <button type="button" className="shc-title" title="本镜属性" onClick={() => openEditor({ kind: "shot", id: shown.id })}>
              {title}
            </button>
            <span className="shc-meta">
              {lineTitle ? `${lineTitle} · ` : ""}
              {shown.beats.length} 拍 · {Number((totalMs / 1000).toFixed(1))} 秒
            </span>
          </div>
        )}
        <div className="canvas-bar-actions">
          <EditLangSwitch edit={editLang} />
          <SaveStatusButton
            projectId={projectId}
            shotId={shotId}
            status={s.status}
            error={s.error}
            conflicts={s.session?.conflicts ?? []}
            rejections={s.session?.rejections ?? []}
            where={where}
            previewing={preview?.point.id ?? null}
            onPreview={(p) => void openPreview(p)}
            onRestore={restore}
            onKeepMine={(id) => report(s.keepMine(id))}
            onDismiss={s.dismiss}
            onRetry={() => void s.flush()}
          />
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
        {!phone && <CanvasStackNav titles={{ project: project?.title ?? "作品", shot: title }} />}
        <div className="graph-canvas shc-canvas" tabIndex={-1}>
          <ShotNodeEnvContext.Provider value={env}>
            <ReactFlowProvider>
              <FlowView
                nodes={flowNodes}
                edges={flowEdges}
                focusKey={selected ? formatNodeRef(selected) : null}
                ready={graphsReady}
                onNodesChange={onNodesChange}
                onNodeDragStop={onNodeDragStop}
                onConnect={onConnect}
                isValidConnection={isValidConnection}
                onNodeClick={(ref) => {
                  setSelectedEdge(null);
                  select(ref);
                  rootRef.current?.querySelector<HTMLElement>(".shc-canvas")?.focus({ preventScroll: true });
                }}
                onNodeDoubleClick={(ref) => {
                  if (ref.kind === "shot") enterShot(ref.id);
                  else openEditor(ref);
                }}
                onEdgeClick={(id) => {
                  select(undefined);
                  setSelectedEdge(id);
                }}
                onPaneClick={() => {
                  setSelectedEdge(null);
                  select(undefined);
                }}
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
                          onSelect: addBeat,
                        },
                        {
                          key: "choice",
                          label: "选择",
                          note: freeBeat ? `接在第 ${beatIndex(freeBeat) + 1} 拍后面，播完弹出` : "每一拍都已经接了选择",
                          disabled: locked || !freeBeat,
                          onSelect: addChoice,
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
              onEdit={() => selected && openEditor(selected)}
              onEnterShot={enterShot}
              projectId={projectId}
              entityType={selected?.kind === "entity" ? codex.find((c) => c.id === selected.id)?.type : undefined}
            />
          )}
          {!selectedPlaced && !phone && <div className="shc-hint">单击选中 · 双击或回车打开编辑 · 拖动节拍调顺序</div>}
          {notice && (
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
    </div>
  );
}

/** React Flow 本体:要在 Provider 里面才能用视口(适应、定位) */
function FlowView({
  nodes,
  edges,
  focusKey,
  ready,
  onNodesChange,
  onNodeDragStop,
  onConnect,
  isValidConnection,
  onNodeClick,
  onNodeDoubleClick,
  onEdgeClick,
  onPaneClick,
  editIsland,
  viewExtras,
}: {
  nodes: Node[];
  edges: Edge[];
  focusKey: string | null;
  ready: boolean;
  onNodesChange: (changes: NodeChange[]) => void;
  onNodeDragStop: (e: unknown, node: Node) => void;
  onConnect: (c: Connection) => void;
  isValidConnection: (c: Connection | Edge) => boolean;
  onNodeClick: (ref: NodeRef) => void;
  onNodeDoubleClick: (ref: NodeRef) => void;
  onEdgeClick: (id: string) => void;
  onPaneClick: () => void;
  editIsland: React.ReactNode;
  viewExtras: React.ReactNode;
}) {
  const { fitView, getNode, setCenter, getZoom } = useReactFlow();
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
      onPaneClick={onPaneClick}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      zoomOnDoubleClick={false}
      minZoom={0.2}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={20} color="var(--canvas-grid)" />
      <Panel position="top-right">{editIsland}</Panel>
      <Panel position="bottom-right">
        <ViewIsland onFit={fit} onLocate={focusKey ? locate : undefined} minimapOpen={minimap} onMinimap={() => setMinimap((m) => !m)}>
          {viewExtras}
        </ViewIsland>
      </Panel>
      {minimap && <MiniMap pannable zoomable position="bottom-left" />}
    </ReactFlow>
  );
}
