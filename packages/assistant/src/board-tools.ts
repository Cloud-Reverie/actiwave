/**
 * 画布板(第三期,ADR-089):shot_get 带上的画布板视图,和改画布板的暂存类工具 shot_board_edit。
 * 画布板是「这一镜怎么做出来」:每拍首帧、尾帧、参考图接哪张图,首尾帧和参考图都接了时用哪边,每拍单独选的视频模型和分辨率,
 * AI 图片节点的画面提示词和出图模型。操作全部取自 canvas-model(connectImageOps、addNodeOps、setOp),和分镜编辑器同一套;
 * 每拍的模型和分辨率按编辑器的同一个算法存(nextBeatGen:和作品默认一样就不存,回到跟随作品默认)。
 * - 画面提示词只写用户亲口给的原话(记为自己写),清空回到跟随剧本;要重写用 skill_draft,这里不拟提示词。
 * - 接素材库里的图(asset)时,图要是本作品已就绪的图片:服务端在调用前查好能用的素材 id(EditContext.usableImages)。
 * - 一拍一项:同一个动作作用在几拍上,卡片上每拍一行,可以分别应用、撤销。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { newContentId, type BoardNode, type BoardSrc, type EntityCard, type GenPrompt, type Project, type Shot } from "@actiwave/dsl";
import {
  addNodeOps,
  beatBoardOf,
  beatGenSettings,
  boardNodeOf,
  connectImageOps,
  disconnectImageOps,
  entityImageOf,
  joinShotDoc,
  nextBeatGen,
  setOp,
  srcsAt,
  type ImagePortRef,
  type ShotDoc,
  type ShotOp,
} from "@actiwave/canvas-model";
import { shotDocOf, type WorkCopy } from "./changeset";
import { BeatRef, beatOrThrow, idsOf, shotOrThrow, type EditContext } from "./edit-refs";
import { beatNo, slotLabel } from "./board-view";
import { candidates } from "./format";
import { modelsOrThrow, pickModel, resolutionOrThrow } from "./gen";
import { findEntity } from "./read-tools";
import { ToolInputError, type ToolSpec } from "./tools";
import { draftBuilder, type EditPlan, type EditTool } from "./edit-tools";

// ---------- shot_board_edit ----------

const Beats = z.union([z.literal("all"), z.array(BeatRef).min(1).max(50)]).describe("哪几拍:拍 id 或第几拍的列表;\"all\" = 这一镜的每一拍");

const ImageInput = z.object({
  entity: z.string().min(1).max(100).optional().describe("设定条目(人物、场景、道具)的名字或 id:接它的图,设定换图后自动跟随"),
  slot: z.string().min(1).max(64).optional().describe("和 entity 一起用:接设定的哪一张(槽位名,如 portrait、full_front、establishing);不填 = 定妆照,没有定妆照取第一张主图"),
  node: z.string().min(1).max(200).optional().describe("画布板上已有的图片节点 id(shot_get 带 board 时 nodes[].id)"),
  asset: z.string().min(1).max(64).optional().describe("素材 id(asset_list 给出的本作品已就绪的图片):在画布板上加一个图片节点接上;画布上已有这张图时直接接它"),
}).strict().describe("接哪张图:entity、node、asset 三选一");
type ImageInput = z.infer<typeof ImageInput>;

const Port = z.enum(["first", "last", "refs"]).describe("first 首帧;last 尾帧(要先有首帧);refs 参考图");

const BoardEditAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_gen"),
    beats: Beats,
    model: z.string().min(1).max(100).nullable().optional().describe("这几拍单独用的视频模型(模型名);null = 回到跟随作品默认"),
    resolution: z.string().min(1).max(40).nullable().optional().describe("分辨率(要是所用模型有的档,如 720P);null = 用模型的默认档"),
  }).strict(),
  z.object({
    action: z.literal("connect"),
    beats: Beats.optional().describe("接到哪几拍的口上(和 node 二选一)"),
    node: z.string().min(1).max(200).optional().describe("接到哪个 AI 图节点的参考口(这时 port 填 refs;参考口只收 1 张,满了就换掉)"),
    port: Port,
    image: ImageInput,
  }).strict(),
  z.object({
    action: z.literal("disconnect"),
    beats: Beats.optional().describe("断开哪几拍口上的线(和 node 二选一)"),
    node: z.string().min(1).max(200).optional().describe("断开哪个 AI 图节点参考口上的线"),
    port: Port,
    image: ImageInput.optional().describe("断开哪一张;不填 = 这个口上的全部(断首帧时尾帧一起断)"),
  }).strict(),
  z.object({
    action: z.literal("set_prefer"),
    beats: Beats,
    prefer: z.enum(["frames", "refs"]).nullable().describe("首尾帧和参考图都接了、模型只能用一边时用哪边:frames 首尾帧,refs 参考图;null = 不定,生成时再问"),
  }).strict(),
  z.object({
    action: z.literal("set_image_node"),
    node: z.string().min(1).max(200).describe("AI 图节点 id"),
    prompt: z.string().max(2000).optional().describe("画面提示词:只填用户亲口给出的原话(记为自己写);空字符串 = 清空,回到跟随剧本。不要自己拟提示词"),
    model: z.string().min(1).max(100).nullable().optional().describe("这个节点单独用的出图模型(模型名);null = 跟随后台默认"),
  }).strict(),
]);
type BoardEditAction = z.infer<typeof BoardEditAction>;

export const ShotBoardEditInput = z.object({
  shot: z.string().min(1).max(100).describe("分镜 id 或标题"),
  edits: z.array(BoardEditAction).min(1).max(20).describe("按顺序做的修改"),
}).strict();
export type ShotBoardEditInput = z.infer<typeof ShotBoardEditInput>;

export const shotBoardEditSpec: ToolSpec<ShotBoardEditInput> = {
  name: "shot_board_edit",
  label: "改画布板",
  tier: "stage",
  description:
    "改一个分镜的画布板(这一镜怎么生成):set_gen 每拍单独用的视频模型和分辨率;connect / disconnect 首帧、尾帧、参考图接哪张图" +
    "(设定的定妆照或某个槽位、画布上已有的图片节点、素材库里的图);set_prefer 首尾帧和参考图都接了时用哪边;" +
    "set_image_node 改 AI 图节点的画面提示词(只写用户给的原话)和出图模型。改之前先用 shot_get(board=true)看画布板现在的样子和能选的模型。" +
    "「全片换成某个模型」改的是作品的生成默认(work_edit_meta 的 genDefaults),不是给每一拍各设一遍。修改只进暂存区,用户确认才写进作品。",
  input: ShotBoardEditInput,
};

/** 这次调用里接的素材 id(服务端调用前查它们能不能用) */
export function boardAssetIds(input: ShotBoardEditInput): string[] {
  return [...new Set(input.edits.flatMap((e) => ("image" in e && e.image?.asset ? [e.image.asset] : [])))];
}

const isRefusal = (x: unknown): x is { refused: string } => !!x && typeof x === "object" && "refused" in x;

function beatsOf(shot: Shot, ref: "all" | Array<string | number>): string[] {
  if (ref === "all") return shot.beats.map((b) => b.id);
  return [...new Set(ref.map((r) => beatOrThrow(shot, r).id))];
}

function entityOrThrow(project: Project, ref: string): EntityCard {
  const card = findEntity(project, ref);
  if (!card) throw new ToolInputError(`没有找到设定条目「${ref}」。现有条目:${candidates(project.codex.map((c) => c.name))}。`);
  return card;
}

/** 认来源:设定(槽位要有图)、画布上的图片节点;素材在 connect 里另外处理(要先加节点) */
function srcOf(image: ImageInput, doc: ShotDoc, project: Project): BoardSrc | { asset: string } {
  const given = [image.entity, image.node, image.asset].filter((x) => x !== undefined).length;
  if (given !== 1) throw new ToolInputError("image 里 entity、node、asset 只填一个。");
  if (image.slot && !image.entity) throw new ToolInputError("slot 要和 entity 一起用。");
  if (image.entity) {
    const card = entityOrThrow(project, image.entity);
    if (image.slot) {
      const slots = card.visual.slots.filter((s) => s.asset.assetId);
      if (!slots.some((s) => s.slot === image.slot)) {
        throw new ToolInputError(`设定「${card.name}」没有「${image.slot}」这一张图。${slots.length ? `有图的槽位:${candidates(slots.map((s) => `${s.slot}(${slotLabel(s.slot)})`))};` : "它还没有槽位图;"}不填 slot 就用定妆照。`);
      }
      return { entity: card.id, slot: image.slot };
    }
    return { entity: card.id };
  }
  if (image.node) {
    const node = boardNodeOf(doc, image.node);
    if (!node) throw new ToolInputError(`画布板上没有节点「${image.node}」。节点 id 用 shot_get(board=true)给出的 nodes[].id。`);
    if (node.kind === "video") throw new ToolInputError(`节点「${image.node}」是视频,不能接到画面口。`);
    return { node: node.id };
  }
  return { asset: image.asset! };
}

/** 接线之后的提醒:这一拍现在用的模型接不接这个口、首尾帧和参考图要不要二选一 */
function capabilityNotes(work: WorkCopy, shotId: string, beatId: string, label: string): string[] {
  const shot = work.project.shots.find((s) => s.id === shotId);
  if (!shot || !work.models) return [];
  const doc = joinShotDoc(shot, work.boards[shotId]);
  const s = beatGenSettings(doc, beatId, work.models.video, work.genDefaults ?? {});
  const entry = beatBoardOf(doc, beatId);
  const caps = s.model?.capabilities;
  if (!caps || !entry) return [];
  const out: string[] = [];
  const name = s.model!.label;
  if (entry.first && !caps.firstFrame) out.push(`${label}现在用的 ${name} 不接首帧`);
  if (entry.last && !caps.lastFrame) out.push(`${label}现在用的 ${name} 不接尾帧`);
  if (entry.refs?.length && caps.subjectRefs === 0) out.push(`${label}现在用的 ${name} 不接参考图`);
  else if (entry.refs && entry.refs.length > caps.subjectRefs) out.push(`${label}现在用的 ${name} 最多用 ${caps.subjectRefs} 张参考图,接了 ${entry.refs.length} 张`);
  if ((entry.first || entry.last) && entry.refs?.length && caps.refsExcludeFrames && !entry.prefer) {
    out.push(`${label}首尾帧和参考图都接了,${name} 只能用一边,生成时会让用户选(也可以用 set_prefer 先定)`);
  }
  return out;
}

function shotBoardEditPlan(input: ShotBoardEditInput, ctx: EditContext): EditPlan {
  const ids = idsOf(ctx);
  const b = draftBuilder(ctx);
  const shotId = shotOrThrow(ctx.work.project, input.shot).id;
  const shot = () => b.work.project.shots.find((s) => s.id === shotId)!;
  const doc = () => shotDocOf(b.work, shotId)!;
  const push = (ops: Array<ShotOp | undefined>) => b.push({ res: "shot", shot: shotId, ops: ops.filter((o): o is ShotOp => !!o) });
  const notes: string[] = [];
  const noteOnce = (n: string) => { if (!notes.includes(n)) notes.push(n); };

  /** 来源:素材要能用;画布上已有这张图就接那个节点,没有就先加一个图片节点 */
  const wire = (port: ImagePortRef, image: ImageInput) => {
    const src = srcOf(image, doc(), b.work.project);
    if (!("asset" in src)) {
      const ops = connectImageOps(doc(), port, src);
      if (isRefusal(ops)) throw new ToolInputError(`接不上:${ops.refused}。`);
      if ("entity" in src) {
        const card = b.work.project.codex.find((c) => c.id === src.entity)!;
        if (!entityImageOf(card, src.slot)) noteOnce(`设定「${card.name}」还没有${src.slot ? slotLabel(src.slot) : "定妆照或主图"},这条线生成时拿不到图;在「人物与场景」页给它出图或上传后会自动跟上`);
      }
      push(ops);
      return;
    }
    if (!ctx.usableImages?.has(src.asset)) throw new ToolInputError(`素材「${src.asset}」不是本作品已就绪的图片,接不上;素材 id 用 asset_list 给出的。`);
    const existing = doc().board.nodes.find((n) => n.kind === "image" && n.asset.assetId === src.asset && !n.asset.variant);
    if (existing) {
      const ops = connectImageOps(doc(), port, { node: existing.id });
      if (isRefusal(ops)) throw new ToolInputError(`接不上:${ops.refused}。`);
      push(ops);
      return;
    }
    const node: BoardNode = { id: (ctx.newContentId ?? newContentId)("node"), kind: "image", asset: { assetId: src.asset } };
    const ops = addNodeOps(doc(), node, port);
    if (isRefusal(ops)) throw new ToolInputError(`接不上:${ops.refused}。`);
    push(ops);
  };

  const portsOf = (e: { beats?: "all" | Array<string | number>; node?: string; port: "first" | "last" | "refs" }): ImagePortRef[] => {
    if ((e.beats === undefined) === (e.node === undefined)) throw new ToolInputError("beats 和 node 填一个:接到拍的口上填 beats,接到 AI 图节点的参考口填 node。");
    if (e.node !== undefined) {
      const node = boardNodeOf(doc(), e.node);
      if (!node || node.kind !== "imageAi") throw new ToolInputError(`「${e.node}」不是画布板上的 AI 图节点;只有 AI 图节点有参考口。`);
      if (e.port !== "refs") throw new ToolInputError("AI 图节点只有参考口,port 填 refs。");
      return [{ node: node.id, port: "refs" }];
    }
    return beatsOf(shot(), e.beats!).map((beat) => ({ beat, port: e.port }));
  };

  for (const edit of input.edits) {
    switch (edit.action) {
      case "set_gen": {
        if (edit.model === undefined && edit.resolution === undefined) throw new ToolInputError("set_gen 要给 model 或 resolution。");
        const models = modelsOrThrow(b.work);
        const defaults = b.work.genDefaults ?? {};
        for (const beat of beatsOf(shot(), edit.beats)) {
          const current = beatGenSettings(doc(), beat, models.video, defaults);
          let next: { modelKey: string; resolution?: string } | undefined;
          if (edit.model === null && (edit.resolution === undefined || edit.resolution === null)) {
            next = undefined;
          } else {
            const model = edit.model ? pickModel(models.video, edit.model, "视频模型")
              : edit.model === null ? current.workModel : current.model;
            if (!model) throw new ToolInputError("后台还没有可用的视频模型。");
            if (model.offline) throw new ToolInputError(`${beatNo(shot(), beat)}用的视频模型「${model.label}」已下线,先换一个模型(set_gen 的 model)。`);
            const resolution = edit.resolution ? resolutionOrThrow(model, edit.resolution) : undefined;
            next = nextBeatGen(models.video, defaults, { modelKey: model.key, ...(resolution ? { resolution } : {}) });
          }
          push([setOp(doc(), { kind: "beatBoard", beat }, "gen", next)]);
        }
        break;
      }
      case "connect": {
        for (const port of portsOf(edit)) {
          wire(port, edit.image);
          if ("beat" in port) for (const n of capabilityNotes(b.work, shotId, port.beat, beatNo(shot(), port.beat))) noteOnce(n);
        }
        break;
      }
      case "disconnect": {
        for (const port of portsOf(edit)) {
          let src: BoardSrc | undefined;
          if (edit.image) {
            const s = srcOf(edit.image, doc(), b.work.project);
            if ("asset" in s) {
              const hit = srcsAt(doc(), port).find((x) => "node" in x && (() => {
                const n = boardNodeOf(doc(), x.node);
                return n?.kind === "image" && n.asset.assetId === s.asset;
              })());
              if (!hit) continue;
              src = hit;
            } else {
              src = s;
            }
          }
          push(disconnectImageOps(doc(), port, src));
        }
        break;
      }
      case "set_prefer": {
        for (const beat of beatsOf(shot(), edit.beats)) push([setOp(doc(), { kind: "beatBoard", beat }, "prefer", edit.prefer ?? undefined)]);
        break;
      }
      case "set_image_node": {
        const node = boardNodeOf(doc(), edit.node);
        if (!node || node.kind !== "imageAi") throw new ToolInputError(`「${edit.node}」不是画布板上的 AI 图节点。节点 id 用 shot_get(board=true)给出的 nodes[].id。`);
        if (edit.prompt === undefined && edit.model === undefined) throw new ToolInputError("set_image_node 要给 prompt 或 model。");
        const target = { kind: "node" as const, node: node.id };
        if (edit.prompt !== undefined) {
          const text = edit.prompt.trim();
          if (!text) push([setOp(doc(), target, "prompt", undefined)]);
          else if (!(node.prompt?.src === "mine" && node.prompt.text === text)) push([setOp(doc(), target, "prompt", { src: "mine", text, writtenAt: ids.now() } satisfies GenPrompt)]);
          if (!text && !node.owner) noteOnce(`节点「${node.id}」不归哪一拍,清空提示词后就没有提示词了,出图前要再写`);
        }
        if (edit.model !== undefined) {
          const models = modelsOrThrow(b.work);
          const key = edit.model === null ? undefined : pickModel(models.image, edit.model, "出图模型").key;
          push([setOp(doc(), target, "modelKey", key)]);
        }
        break;
      }
    }
  }
  return { drafts: b.drafts, ...(notes.length ? { note: notes.join(";") } : {}) };
}

/** 第三期的画布板工具(暂存类) */
export const BOARD_TOOLS: EditTool[] = [{ spec: shotBoardEditSpec, plan: shotBoardEditPlan } as EditTool];
