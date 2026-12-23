/**
 * 生成前的检查(第 2A 期,修订 ADR-030):按这一拍的连线和所用的模型决定这次请求带哪些图,
 * 接上的东西用不上时先问清楚,不在受理之后才失败,也不悄悄丢掉。
 * 服务端受理时用它组装请求(以服务端为准),网页用同一份规则显示端口和页脚的状态。
 * 纯函数:图从哪来、能不能用由调用方的 resolve 回答(服务端查库,网页按它知道的回答)。
 */
import type { AssetRef, BoardNode, BoardSrc } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { beatBoardOf, boardNodeOf } from "./board-ops";
import { autoRefOf, entityImageOf } from "./board-auto";

/** 视频模型里生成前检查要看的几项(和 @actiwave/generation 的 VideoCapabilities 同名同义) */
export interface PlanVideoCaps {
  firstFrame: boolean;
  lastFrame: boolean;
  subjectRefs: number;
  refsExcludeFrames: boolean;
  textOnly: boolean;
  maxPromptChars: number;
}

/** 出图模型里要看的几项(和 ImageCapabilities 同名同义) */
export interface PlanImageCaps {
  subjectRefs: number;
}

/** 一个来源这次拿到的图;拿不到时说明原因,生成时按没接处理 */
export type SrcImage =
  | { ok: true; image: AssetRef }
  | { ok: false; why: "noPicked" | "broken" | "later"; message: string; nodeId?: string };

type CardLike = Parameters<typeof entityImageOf>[0] & Parameters<typeof autoRefOf>[2][number];

export interface SrcContext {
  codex: readonly CardLike[];
  /** 这张图现在还能不能用(属于本作品、已就绪);不给 = 都当能用(网页预览) */
  assetOk?: (ref: AssetRef) => boolean;
}

/** 来源 → 图。节点要是图片节点(AI 的要已经挑了一张);设定按槽位或定妆照取图;上一拍末帧第 3 期才接通 */
export function srcImageOf(doc: ShotDoc, src: BoardSrc, ctx: SrcContext): SrcImage {
  const usable = (ref: AssetRef, what: string): SrcImage =>
    !ctx.assetOk || ctx.assetOk(ref) ? { ok: true, image: ref } : { ok: false, why: "broken", message: `${what}已经不可用` };
  if ("node" in src) {
    const node = boardNodeOf(doc, src.node);
    if (!node) return { ok: false, why: "broken", message: "接的节点已经不在了" };
    if (node.kind === "image") return usable(node.asset, "接的图片");
    if (node.kind === "imageAi") {
      if (!node.picked) return { ok: false, why: "noPicked", message: "接的 AI 图片还没有出图", nodeId: node.id };
      return usable(node.picked, "接的 AI 图片");
    }
    return { ok: false, why: "broken", message: "视频节点不能当图用" };
  }
  if ("entity" in src) {
    const card = ctx.codex.find((c) => c.id === src.entity);
    if (!card) return { ok: false, why: "broken", message: "接的设定已经删了" };
    const ref = entityImageOf(card, src.slot);
    if (!ref) return { ok: false, why: "broken", message: `「${card.name}」没有可用的图` };
    return usable(ref, `「${card.name}」的图`);
  }
  return { ok: false, why: "later", message: "上一拍末帧还不能用(接续在后面一期接通)" };
}

export type GenPort = "first" | "last" | "refs";

/** 创作者要先回答的问题。message 是给人看的一句话,网页和 AI 小秘书的确认卡片都用它 */
export type GenQuestion =
  /** 首尾帧和参考图都接了,模型只能用一边;答案记在这一拍上(画布板 prefer),不是这次请求的回答 */
  | { kind: "prefer"; message: string }
  /** 手动接的图当前模型用不上;回答 drop = 这次不带它们(超出上限时只带前 keep 张) */
  | { kind: "unusable"; message: string; items: Array<{ port: GenPort; reason: string }>; keep?: number }
  /** 一张图都不带,模型可以只用提示词生成;回答 go = 直接生成。nodeId:首帧口上还没出图的那个节点(「先去出首帧」打开它) */
  | { kind: "noImage"; message: string; nodeId?: string };

/** 对确认项的回答(没有「不再提示」:每次生成各问各的) */
export interface GenAnswers {
  noImage?: "go";
  unusable?: "drop";
}

export type GenPlanBlocked = { status: "blocked"; reason: string; nodeId?: string };
export type GenPlanConfirm = { status: "confirm"; questions: GenQuestion[] };

export interface BeatVideoPlanReady {
  status: "ready";
  first?: AssetRef;
  last?: AssetRef;
  refs: AssetRef[];
  /** 按没接处理的连线(图失效、还没出图、末帧还不能用),受理后提示一句 */
  notices: string[];
}

export type BeatVideoPlan = GenPlanBlocked | GenPlanConfirm | BeatVideoPlanReady;

export const NO_IMAGE_MESSAGE = "这一拍没有接首帧，模型只按提示词出画面，人物和场景可能和其它拍对不上。";
export const PREFER_MESSAGE = "首尾帧和参考图都接了，这个模型只能用一边：用首尾帧还是用参考图？";

const PORT_LABEL: Record<GenPort, string> = { first: "首帧", last: "尾帧", refs: "参考图" };

export interface BeatVideoPlanInput {
  doc: ShotDoc;
  beatId: string;
  caps: PlanVideoCaps;
  /** 给人看的模型名(说明里用) */
  modelLabel: string;
  /** 这次要发出去的提示词(写过的或现拼的) */
  prompt: string;
  src: SrcContext;
  answers?: GenAnswers;
}

/**
 * 拍的视频:组装之前按方案「生成前的检查」那张表检查。
 * 先看哪些图拿得到(拿不到的按没接处理并提示),再看首尾帧和参考图二选一、模型用不上的图、提示词字数,
 * 最后看是不是一张图都不带。不可用的情况直接说明;要创作者拿主意的一次列出来。
 */
export function planBeatVideo(input: BeatVideoPlanInput): BeatVideoPlan {
  const { doc, beatId, caps, modelLabel, prompt, src, answers = {} } = input;
  const entry = beatBoardOf(doc, beatId);
  const notices: string[] = [];
  let emptyFirstNode: string | undefined;

  const take = (port: GenPort, s: BoardSrc | undefined): AssetRef | undefined => {
    if (!s) return undefined;
    const got = srcImageOf(doc, s, src);
    if (got.ok) return got.image;
    if (got.why === "noPicked" && port === "first") emptyFirstNode = got.nodeId;
    else notices.push(`${PORT_LABEL[port]}:${got.message}，这次按没接处理`);
    return undefined;
  };
  let first = take("first", entry?.first);
  let last = take("last", entry?.last);
  let refs = (entry?.refs ?? []).map((s) => take("refs", s)).filter((x): x is AssetRef => x !== undefined);
  if (last && !first) {
    notices.push("尾帧:首帧没有图，尾帧这次不带");
    last = undefined;
  }

  if (prompt.trim().length === 0) return { status: "blocked", reason: "提示词是空的" };
  if (prompt.length > caps.maxPromptChars) {
    return { status: "blocked", reason: `提示词 ${prompt.length} 字，${modelLabel} 最多 ${caps.maxPromptChars} 字，先压缩一下` };
  }

  const questions: GenQuestion[] = [];
  // 首尾帧与参考图二选一:选过的按选的那边;没选过先问(答案是画布板上的 prefer)
  if (caps.refsExcludeFrames && (first || last) && refs.length > 0) {
    if (entry?.prefer === "frames") refs = [];
    else if (entry?.prefer === "refs") first = last = undefined;
    else questions.push({ kind: "prefer", message: PREFER_MESSAGE });
  }

  // 手动接的图当前模型用不上
  const unusable: Array<{ port: GenPort; reason: string }> = [];
  if (first && !caps.firstFrame) unusable.push({ port: "first", reason: `${modelLabel} 不收首帧` });
  if (last && !caps.lastFrame) unusable.push({ port: "last", reason: `${modelLabel} 不收尾帧` });
  let keep: number | undefined;
  if (refs.length > 0 && caps.subjectRefs === 0) unusable.push({ port: "refs", reason: `${modelLabel} 不收参考图` });
  else if (refs.length > caps.subjectRefs) {
    keep = caps.subjectRefs;
    unusable.push({ port: "refs", reason: `${modelLabel} 最多带 ${caps.subjectRefs} 张参考图，这里接了 ${refs.length} 张` });
  }
  let imagelessAfterDrop = false;
  if (unusable.length > 0) {
    const kept = dropUnusable({ first, last, refs }, unusable, keep);
    if (answers.unusable === "drop") ({ first, last, refs } = kept);
    else {
      imagelessAfterDrop = isImageless(kept);
      // 不带它们之后什么图都没有了、模型又不能只用提示词:这条路走不通,只能换模型
      if (imagelessAfterDrop && !caps.textOnly && questions.length === 0) {
        return { status: "blocked", reason: `${unusable.map((u) => u.reason).join("；")}，换一个模型再生成` };
      }
      const dropWord = keep !== undefined && unusable.length === 1 ? `只带前 ${keep} 张` : "不带它";
      questions.push({
        kind: "unusable",
        message: `${unusable.map((u) => u.reason).join("；")}。换一个模型，或者这次${dropWord}。`,
        items: unusable,
        ...(keep !== undefined ? { keep } : {}),
      });
    }
  }

  // 一张图都不带(包括「这次不带它」之后才变成一张都没有):能只用提示词的模型先确认一次,不能的直接说明
  if (isImageless({ first, last, refs }) || imagelessAfterDrop) {
    if (!caps.textOnly) {
      if (questions.length === 0) {
        return { status: "blocked", reason: `${modelLabel} 不能只用提示词生成，先接首帧或参考图`, ...(emptyFirstNode ? { nodeId: emptyFirstNode } : {}) };
      }
    } else if (answers.noImage !== "go") {
      questions.push({ kind: "noImage", message: NO_IMAGE_MESSAGE, ...(emptyFirstNode ? { nodeId: emptyFirstNode } : {}) });
    }
  }
  if (questions.length > 0) return { status: "confirm", questions };
  return { status: "ready", ...(first ? { first } : {}), ...(last ? { last } : {}), refs, notices };
}

/** 这一拍生成视频时会随提示词带的图(AI 写视频提示词时读) */
export interface BeatVideoImages {
  first: boolean;
  last: boolean;
  /** 参考图按接的设定分类(名字);直接接的图片节点说不出画的是什么,只计张数 */
  refs: { character: string[]; scene: string[]; item: string[]; other: number };
}

/**
 * 按现在的连线和所用的模型,这一拍生成视频时会带哪些图(ADR-026 补充 2026-12-23)。
 * AI 写视频提示词时读它:带首帧的从首帧起笔,带参考图的才写参考图使用规则,一张图都不带的把人物和场景写完整。
 * 只看连线和模型收不收,图还在不在是生成前检查的事;首尾帧和参考图只能用一边、创作者还没选的,两边都算上。
 */
export function beatVideoImagesOf(
  doc: ShotDoc,
  beatId: string,
  caps: Pick<PlanVideoCaps, "firstFrame" | "lastFrame" | "subjectRefs" | "refsExcludeFrames">,
  codex: ReadonlyArray<{ id: string; name: string; type: string }>,
): BeatVideoImages {
  const entry = beatBoardOf(doc, beatId);
  let first = Boolean(entry?.first) && caps.firstFrame;
  let last = first && Boolean(entry?.last) && caps.lastFrame;
  let srcs = caps.subjectRefs > 0 ? (entry?.refs ?? []).slice(0, caps.subjectRefs) : [];
  if (caps.refsExcludeFrames && first && srcs.length > 0) {
    if (entry?.prefer === "frames") srcs = [];
    else if (entry?.prefer === "refs") first = last = false;
  }
  const refs: BeatVideoImages["refs"] = { character: [], scene: [], item: [], other: 0 };
  for (const src of srcs) {
    const card = "entity" in src ? codex.find((c) => c.id === src.entity) : undefined;
    if (!card) refs.other += 1;
    else if (card.type === "character") refs.character.push(card.name);
    else if (card.type === "scene") refs.scene.push(card.name);
    else refs.item.push(card.name);
  }
  return { first, last, refs };
}

/** 上面那份清单写成一句话(给 skill 的「随提示词发送的图」) */
export function beatVideoImagesText(images: BeatVideoImages): string {
  const { first, last, refs } = images;
  const parts = [
    ...(first ? ["首帧图(视频从这张图开始)"] : []),
    ...(last ? ["尾帧图(视频收在这张图上)"] : []),
    ...(refs.character.length ? [`角色参考图(${refs.character.join("、")})`] : []),
    ...(refs.scene.length ? [`场景参考图(${refs.scene.join("、")})`] : []),
    ...(refs.item.length ? [`道具参考图(${refs.item.join("、")})`] : []),
    ...(refs.other ? [`其它参考图 ${refs.other} 张`] : []),
  ];
  return parts.length ? parts.join("、") : "不带图(模型只按这段提示词出画面)";
}

type Picked = { first?: AssetRef; last?: AssetRef; refs: AssetRef[] };

function isImageless(p: Picked): boolean {
  return !p.first && !p.last && p.refs.length === 0;
}

/** 「这次不带它」之后剩下的图:超出上限只留前 keep 张;首帧不带了尾帧也不能带 */
function dropUnusable(p: Picked, unusable: ReadonlyArray<{ port: GenPort }>, keep: number | undefined): Picked {
  let { first, last, refs } = p;
  for (const u of unusable) {
    if (u.port === "first") first = undefined;
    if (u.port === "last") last = undefined;
    if (u.port === "refs") refs = keep !== undefined ? refs.slice(0, keep) : [];
  }
  if (!first) last = undefined;
  return { first, last, refs };
}

export interface NodeImagePlanReady {
  status: "ready";
  /** 这次带的人物参考;auto = 自动接上的那条 */
  ref?: { image: AssetRef; auto: boolean };
  notices: string[];
}

export type NodeImagePlan = GenPlanBlocked | GenPlanConfirm | NodeImagePlanReady;

export interface NodeImagePlanInput {
  doc: ShotDoc;
  nodeId: string;
  caps: PlanImageCaps;
  modelLabel: string;
  /** 写过的或跟随归属现拼的画面提示词;undefined = 没写过也没有归属 */
  prompt: string | undefined;
  src: SrcContext;
  answers?: GenAnswers;
}

/**
 * AI 图片节点出图:参考口容量是 1。手动接的那张优先;没有手动的才看自动接上的人物参考。
 * 自动的那条出图模型用不上时不发送,也不算降级;手动的那张用不上时先问。
 */
export function planNodeImage(input: NodeImagePlanInput): NodeImagePlan {
  const { doc, nodeId, caps, modelLabel, prompt, src, answers = {} } = input;
  const node: BoardNode | undefined = boardNodeOf(doc, nodeId);
  if (!node || node.kind !== "imageAi") return { status: "blocked", reason: "这个节点不是 AI 图片节点" };
  if (prompt === undefined || prompt.trim().length === 0) {
    return { status: "blocked", reason: "这个节点没有跟随哪一拍，先写画面提示词" };
  }
  const notices: string[] = [];
  const manual = node.refs?.[0];
  if (manual) {
    const got = srcImageOf(doc, manual, src);
    if (!got.ok) {
      notices.push(`参考图:${got.message}，这次按没接处理`);
      return { status: "ready", notices };
    }
    if (caps.subjectRefs === 0) {
      if (answers.unusable === "drop") return { status: "ready", notices };
      return {
        status: "confirm",
        questions: [{
          kind: "unusable",
          message: `${modelLabel} 不收参考图。换一个模型，或者这次不带它。`,
          items: [{ port: "refs", reason: `${modelLabel} 不收参考图` }],
        }],
      };
    }
    return { status: "ready", ref: { image: got.image, auto: false }, notices };
  }
  const auto = autoRefOf(doc, node, src.codex);
  if (auto && caps.subjectRefs > 0) {
    const got = srcImageOf(doc, auto, src);
    if (got.ok) return { status: "ready", ref: { image: got.image, auto: true }, notices };
  }
  return { status: "ready", notices };
}
