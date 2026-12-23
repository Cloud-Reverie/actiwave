/**
 * 画布板写成人话(第三期,ADR-089):shot_get 带 board 时的视图,改动卡片上画布板字段的「原」「改」。
 * 来源写成「设定「沈砚」的定妆照」「AI 图 node_x(第 2 拍开头)」「第 2 拍末帧」;模型标识写成模型名。全部纯函数。
 * 节点 id 只给模型看(它要拿 id 指节点);改动卡片上不写 id,写「AI 图(第 2 拍开头)」。
 */
import { VISUAL_SLOT_TEMPLATES, type BoardNode, type BoardSrc, type EntityCard, type GenPrompt, type Shot } from "@actiwave/dsl";
import { beatBoardOf, boardNodeOf, entityImageOf, joinShotDoc, type ShotDoc } from "@actiwave/canvas-model";
import type { WorkCopy } from "./changeset";
import { clip } from "./format";
import { beatGenView, modelLabel, type GenModels } from "./gen";

// ---------- 来源和节点写成人话 ----------

const SLOT_LABELS = new Map(Object.values(VISUAL_SLOT_TEMPLATES).flat().map((t) => [t.slot, t.label]));

export function slotLabel(slot: string): string {
  return SLOT_LABELS.get(slot) ?? slot;
}

type CardLike = Pick<EntityCard, "id" | "name" | "visual"> & { type?: EntityCard["type"] };

export function beatNo(doc: Pick<Shot, "beats">, beatId: string): string {
  const i = doc.beats.findIndex((b) => b.id === beatId);
  return i >= 0 ? `第 ${i + 1} 拍` : "某一拍";
}

/**
 * 画布板上的一个节点:给模型看「AI 图 node_x(第 2 拍开头)」「图片 node_x」;
 * 给用户看(withId = false)「AI 图(第 2 拍开头)」「画布上的图片」。
 */
export function nodeLabel(doc: ShotDoc, node: BoardNode, withId = true): string {
  const id = withId ? ` ${node.id}` : "";
  if (node.kind === "imageAi") {
    const parts = [node.owner ? `${beatNo(doc, node.owner.beatId)}${node.owner.when === "start" ? "开头" : "结尾"}` : "", node.picked ? "" : "还没有图"].filter(Boolean);
    return `AI 图${id}${parts.length ? `(${parts.join(",")})` : ""}`;
  }
  const kind = node.kind === "image" ? "图片" : "视频";
  return withId ? `${kind}${id}` : `画布上的${kind}`;
}

/** 一条来源:「设定「沈砚」的定妆照」「AI 图 node_x」「第 2 拍末帧」;withId = false 时节点不写 id(改动卡片上) */
export function srcLabel(src: BoardSrc, doc: ShotDoc, codex: readonly CardLike[], withId = true): string {
  if ("entity" in src) {
    const card = codex.find((c) => c.id === src.entity);
    if (!card) return `已删除的设定(${src.entity})`;
    const which = src.slot ? slotLabel(src.slot) : "type" in card && card.type !== "character" ? "主图" : "定妆照";
    return `设定「${card.name}」的${which}${entityImageOf(card, src.slot) ? "" : "(还没有图)"}`;
  }
  if ("node" in src) {
    const node = boardNodeOf(doc, src.node);
    return node ? nodeLabel(doc, node, withId) : withId ? `已经不在的节点(${src.node})` : "已经不在的节点";
  }
  return `${beatNo(doc, src.beatEnd)}末帧`;
}

export const PREFER_TEXT = { frames: "用首尾帧", refs: "用参考图" } as const;

function promptText(p: GenPrompt | undefined, owned: boolean): string {
  if (!p) return owned ? "跟随剧本" : "没有提示词";
  return `${p.src === "ai" ? "AI 写" : "自己写"}:${p.text}`;
}

/** 画布板字段的值写成人话(卡片的「原」「改」;节点不写 id) */
export function boardFieldText(field: string, v: unknown, doc: ShotDoc, codex: readonly CardLike[], models: GenModels | undefined): string | null {
  if (v === undefined || v === null) {
    if (field === "gen") return "跟随作品默认";
    if (field === "prompt") return "跟随剧本";
    if (field === "modelKey") return "跟随后台默认";
    return null;
  }
  switch (field) {
    case "first": case "last": return srcLabel(v as BoardSrc, doc, codex, false);
    case "refs": return Array.isArray(v) ? (v as BoardSrc[]).map((s) => srcLabel(s, doc, codex, false)).join("、") : null;
    case "prefer": return PREFER_TEXT[v as keyof typeof PREFER_TEXT] ?? String(v);
    case "gen": {
      const g = v as { modelKey?: string; resolution?: string };
      return [g.modelKey ? modelLabel(models, g.modelKey) : "作品默认的模型", g.resolution].filter(Boolean).join(" · ");
    }
    case "modelKey": return modelLabel(models, String(v)) ?? String(v);
    case "prompt": return promptText(v as GenPrompt, true);
    case "owner": {
      const o = v as { beatId: string; when: string };
      return `${beatNo(doc, o.beatId)}${o.when === "start" ? "开头" : "结尾"}`;
    }
    default: return typeof v === "string" ? v : clip(JSON.stringify(v), 300);
  }
}

// ---------- shot_get 的画布板视图 ----------

const NODES_MAX = 40;

/** 一镜的画布板:每拍接了什么、用哪个模型和分辨率;画布上的节点(AI 图的提示词、挑没挑图、出图模型) */
export function boardView(work: WorkCopy, shot: Shot) {
  const doc = joinShotDoc(shot, work.boards[shot.id]);
  const codex = work.project.codex;
  const beats = shot.beats.map((b, i) => {
    const entry = beatBoardOf(doc, b.id);
    const gen = beatGenView(work, shot.id, b.id);
    return {
      beat: i + 1,
      id: b.id,
      ...(entry?.first ? { first: srcLabel(entry.first, doc, codex) } : {}),
      ...(entry?.last ? { last: srcLabel(entry.last, doc, codex) } : {}),
      ...(entry?.refs ? { refs: entry.refs.map((s) => srcLabel(s, doc, codex)) } : {}),
      ...(entry?.prefer ? { prefer: PREFER_TEXT[entry.prefer] } : {}),
      ...(gen ? { gen } : {}),
    };
  });
  const nodes = doc.board.nodes.slice(0, NODES_MAX).map((n) => {
    if (n.kind !== "imageAi") return { id: n.id, kind: n.kind === "image" ? "图片" : "视频", asset: n.asset.assetId };
    return {
      id: n.id,
      kind: "AI 图",
      ...(n.owner ? { for: `${beatNo(doc, n.owner.beatId)}${n.owner.when === "start" ? "开头" : "结尾"}` } : { for: "草稿(不归哪一拍)" }),
      prompt: clip(promptText(n.prompt, !!n.owner), 240),
      picked: !!n.picked,
      model: n.modelKey ? modelLabel(work.models, n.modelKey) : "跟随后台默认",
      ...(n.refs?.length ? { refs: n.refs.map((s) => srcLabel(s, doc, codex)) } : {}),
    };
  });
  return {
    beats,
    nodes,
    ...(doc.board.nodes.length > NODES_MAX ? { moreNodes: doc.board.nodes.length - NODES_MAX } : {}),
  };
}

/** 能选的视频模型(画布板视图里给一次):名字、分辨率档、默认档 */
export function videoModelsView(models: GenModels | undefined) {
  if (!models) return undefined;
  return models.video.filter((m) => !m.offline).map((m) => ({
    name: m.label,
    ...(m.isDefault ? { routeDefault: true } : {}),
    resolutions: m.capabilities.resolutions,
    ...(m.capabilities.defaultResolution ? { defaultResolution: m.capabilities.defaultResolution } : {}),
    frames: [m.capabilities.firstFrame ? "首帧" : "", m.capabilities.lastFrame ? "尾帧" : ""].filter(Boolean).join("、") || "不接首尾帧",
    refs: m.capabilities.subjectRefs,
  }));
}
