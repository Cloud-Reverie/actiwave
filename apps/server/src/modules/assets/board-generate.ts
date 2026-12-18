/**
 * 画布板上的生成(第 2A 期,方案「首帧、尾帧与参考图 · 生成前的检查」,修订 ADR-030):
 * 服务端按请求带的版本号读剧本、画布板和设定,组装请求并写进溯源,前端不自己拼;版本号对不上就拒绝。
 * 检查规则在 canvas-model 的 planBeatVideo / planNodeImage,网页用同一份规则显示端口状态。
 *
 * 和 AI 小秘书约定的进程内方法(方案「与其它文档的同步」):参数是版本号、对确认项的回答,以及可选的来源运行 id;
 * 来源运行 id 先记在溯源里,c_generation_executions 上的那一列由小秘书第 0 期加。
 * 拍和 AI 图片节点的生成只走这里:旧的 /assets/video、/assets/generate(第 2B 期)和 /assets/batch(第 2A 期)已删除。
 */
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { cAiChannels, cAiModels, cAssets, cCodexEntities, cProjects, cShots, type CAiChannelRow, type CAiModelRow } from "@actiwave/db";
import { channelCooling, firstUsable, loadSkillPlan, namedModelProblem, type SkillPlan } from "@actiwave/db/ai";
import { skillLabel } from "@actiwave/db/skills";
import { hydrateAssetFiles } from "@actiwave/db/files";
import {
  BoardBatchSchema,
  BoardGenerateSchema,
  type BoardBatchAnswers,
  type BoardBatchCategory,
  type BoardBatchInput,
  type BoardBatchResult,
  type BoardGenerateInput,
  type BoardGenerateResult,
  type ProjectGenDefaults,
  type PromptWriteTarget,
  readGenDefaults,
} from "@actiwave/api";
import {
  addNodeOps,
  beatBoardOf,
  beatVideoPromptOf,
  boardNodeOf,
  firstPortOf,
  nodeImagePromptOf,
  planBeatVideo,
  planNodeImage,
  replayOps,
  setOp,
  type BeatVideoPlanReady,
  type GenAnswers,
  type NodeImagePlanReady,
  type ShotDoc,
  type ShotOp,
} from "@actiwave/canvas-model";
import { EntityCard, WAIST_UP_SHOT_SIZES, IMAGE_NODE_COUNT_MAX, newContentId, type AssetRef, type BoardNode } from "@actiwave/dsl";
import type { GenerationContext } from "@actiwave/db";
import { dispatchGeneration, ensureGenerationExecutions } from "@actiwave/db/jobs";
import { BudgetError, quote, reserveGeneration, resolveGenerationContext, type GenerationKind } from "@actiwave/db/budget";
import { pickPool, type PoolOption } from "@actiwave/db/credits";
import { discounted } from "@actiwave/db/price";
import { imageCapabilitiesOf, snapVideoDuration, videoCapabilitiesOf, type VideoCapabilities } from "@actiwave/generation";
import { assetGenerateJob, assetVideoJob } from "@actiwave/queue";
import { db } from "../../infra/db/client";
import { queue } from "../../infra/queue";
import { log } from "../../common/log";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { applyShotOps, readShotDoc } from "../projects/shot-ops";
import { ProjectsRepository } from "../projects/projects.repository";
import { budgetHttpError } from "../llm/quota.service";
import { AssetsService } from "./assets.service";
import { WAIST_UP_FRAME_HINT, guardFramePrompt } from "./frame-prompt";
import { beatKey, roundKeyOf } from "./frame-wall";
import { imageUsable } from "./usable-image";

/** 一轮出几张候选(方案:一轮出 2 张);节点上记了 count 用它 */
export const NODE_ROUND_DEFAULT = 2;
/** 首帧出图的尺寸(和今天一样,横屏 3:2) */
const FRAME_SIZE = { width: 1536, height: 1024 } as const;
const FRAME_PROMPT_LIMIT = 2000;

/** 进程内调用的参数(HTTP 的请求体加上小秘书用的来源运行 id) */
export type BoardGenerateCall = BoardGenerateInput & { originRunId?: string };

interface ModelPick {
  /** 模型标识 */
  key: string;
  /** 创作者点名的(这一拍、作品默认、节点上选的);跟着技能默认走的为 false,调用时渠道没收下可以换下一个(ADR-083) */
  named: boolean;
  /** 显示名 */
  label: string;
  /** 渠道协议、上游模型名(查能力表用) */
  protocol: string;
  upstream: string;
}

/** 一轮出几张(节点上记的每轮张数,缺省一轮 2 张) */
function roundSizeOf(node: Extract<BoardNode, { kind: "imageAi" }>): number {
  return Math.min(Math.max(node.count ?? NODE_ROUND_DEFAULT, 1), IMAGE_NODE_COUNT_MAX);
}

/** 估价要的东西:出几张图,或几秒视频 */
type BatchCost =
  | { kind: "image"; skill: string; modelKey?: string; amount: number; count: number }
  | { kind: "video"; skill: string; modelKey?: string; amount: number; durationSec: number; resolution?: string };

interface BatchPlan {
  category: BoardBatchCategory;
  message?: string;
  creates?: boolean;
  cost?: BatchCost;
  /** 受理时才有:要先改画布板的操作、各个任务的溯源(版本号受理时填) */
  job?: { ops: ShotOp[]; notices: string[]; provenances: Array<Record<string, unknown>> };
  /** 受理时这一拍改过画布板:改过之后的内容 */
  work?: ShotDoc;
}

type BatchPlanned = BatchPlan & { shotId: string; beatId: string; label: string };

interface BatchContext {
  projectId: string;
  userId: string;
  stylePrompt: string;
  genDefaults: ProjectGenDefaults;
  codex: EntityCard[];
  assetOk: (ref: AssetRef) => boolean;
  /** 这一批所有任务共用的轮次(= idempotencyKey):每个节点这一批出的是一轮 */
  round: string;
  models: Map<string, unknown>;
}

@Injectable()
export class BoardGenerateService {
  constructor(private readonly assets: AssetsService) {}

  /** 读作品、分镜(剧本 + 画布板)和设定;带了版本号就核对 */
  private async load(user: AuthUser, projectId: string, slug: string, revision?: number) {
    const [found] = await db.select({ id: cProjects.id, stylePrompt: cProjects.stylePrompt, genDefaults: cProjects.genDefaults }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1);
    if (!found) throw new NotFoundException("作品不存在(或不属于你)");
    const project = { ...found, genDefaults: readGenDefaults(found.genDefaults) };
    const [row] = await db.select({ doc: cShots.doc, board: cShots.board, revision: cShots.revision }).from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug))).limit(1);
    if (!row) throw new NotFoundException("分镜不存在(或不属于你)");
    if (revision !== undefined && row.revision !== revision) {
      throw new ConflictException({ message: "分镜刚保存过别的改动,等页面把改动发完再生成", currentRevision: row.revision });
    }
    const doc = readShotDoc(slug, row);
    const codex = (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => {
        const parsed = EntityCard.safeParse(r.doc);
        return parsed.success ? [parsed.data] : [];
      });
    return { project, doc, codex, revision: row.revision };
  }

  /** 画布板这次要用到的图,一次查完能不能用(属于本作品、已就绪的单张图或已采纳的图组) */
  private async usableRefs(projectId: string, assetIds: string[]): Promise<(ref: AssetRef) => boolean> {
    const ids = [...new Set(assetIds)].filter((x) => z.uuid().safeParse(x).success);
    const rows = ids.length === 0 ? [] : await hydrateAssetFiles(db, await db.select().from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), inArray(cAssets.id, ids))));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return (ref) => {
      const row = byId.get(ref.assetId);
      return row ? imageUsable(row, ref.variant) : false;
    };
  }

  /** 画布板里可能被取图的素材(节点上的图、设定的图),给 usableRefs 一次查 */
  private boardAssetIds(doc: ShotDoc, codex: EntityCard[]): string[] {
    const ids: string[] = [];
    for (const n of doc.board.nodes) {
      if (n.kind === "image") ids.push(n.asset.assetId);
      if (n.kind === "imageAi" && n.picked) ids.push(n.picked.assetId);
    }
    for (const c of codex) {
      if (c.visual.anchor) ids.push(c.visual.anchor.assetId);
      for (const s of c.visual.slots) if (s.asset.assetId) ids.push(s.asset.assetId);
    }
    return ids;
  }

  /** 按标识取某个模态的模型和它的渠道;不在了返回 undefined */
  private async modelRow(key: string, modality: "image" | "video") {
    const [row] = await db.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(and(eq(cAiModels.key, key), eq(cAiModels.modality, modality))).limit(1);
    return row;
  }

  /**
   * 选中的模型能不能用(ADR-082、ADR-083):who 是「这一拍选的」「作品默认的」「这个节点选的」。
   * 创作者点名的模型不会被悄悄换掉:不在了、下线了、不在技能的模型顺序里、没开放就拦下来,让创作者换一个。
   */
  private modelProblem(row: { model: CAiModelRow; channel: CAiChannelRow } | undefined, who: string, kind: "视频" | "出图", plan: SkillPlan): string | null {
    if (!row) return `${who}${kind}模型已经不在了,请换一个模型`;
    const { model, channel } = row;
    if (model.scope === "offline" || !channel.enabled) return `${who}${kind}模型「${model.name}」已下线,请换一个模型`;
    if (namedModelProblem(model, [plan])) return `${who}${kind}模型「${model.name}」不能用于「${skillLabel(plan.skill)}」,请换一个模型`;
    if (channelCooling(channel)) return `${who}${kind}模型「${model.name}」暂时不可用,请稍后再试或换一个模型`;
    return null;
  }

  /**
   * 不点名时用技能调用顺序里第一个能用的模型(ADR-083);受理时同样这么挑,调用时渠道没收下请求再换下一个。
   * 技能没配模型、都不能用时给出拦下的原因。
   */
  private skillPick(plan: SkillPlan, kind: "视频" | "出图"): { model: CAiModelRow; channel: CAiChannelRow } | { blocked: string } {
    if (!plan.order.length) return { blocked: `后台还没有给「${skillLabel(plan.skill)}」配置${kind}模型` };
    return firstUsable(plan.order) ?? { blocked: `「${skillLabel(plan.skill)}」的${kind}模型暂时都不可用,请稍后再试` };
  }

  /**
   * 用哪个视频模型:这一拍单独选的(画布板 gen.modelKey)→ 作品生成默认 → 「生成视频」技能调用顺序里第一个能用的。
   * 选了的那个不能用时不回退,拦下来让创作者换一个(ADR-082:创作者点名的模型不换)。
   */
  private async videoModel(chosen: string | undefined, work: ProjectGenDefaults, _notices: string[]): Promise<(ModelPick & { caps: VideoCapabilities }) | { blocked: string }> {
    const plan = await loadSkillPlan(db, "video.beat", "video");
    const named = chosen ?? work.videoModelKey;
    let row: { model: CAiModelRow; channel: CAiChannelRow };
    if (named) {
      const hit = await this.modelRow(named, "video");
      const problem = this.modelProblem(hit, chosen ? "这一拍选的" : "作品默认的", "视频", plan);
      if (problem) return { blocked: problem };
      row = hit!;
    } else {
      const pick = this.skillPick(plan, "视频");
      if ("blocked" in pick) return pick;
      row = pick;
    }
    const { model, channel } = row;
    const caps = videoCapabilitiesOf(channel.protocol, model.upstream);
    if (!caps) return { blocked: `视频模型「${model.name}」还不能在分镜页使用` };
    return { key: model.key, named: Boolean(named), label: model.name, protocol: channel.protocol, upstream: model.upstream, caps };
  }

  /**
   * 写提示词时的字数上限(第 2B 期):视频提示词按这一拍会用的视频模型,画面提示词按节点会用的出图模型;
   * 模型选法和生成时一样。算不出来(模型不能用、目标不在了)按 2000 字。
   */
  async promptLimitOf(doc: ShotDoc, target: PromptWriteTarget, work: ProjectGenDefaults): Promise<number> {
    const fallback = 2000;
    if (target.kind === "beat") {
      if (!doc.beats.some((b) => b.id === target.beatId)) return fallback;
      const model = await this.videoModel(beatBoardOf(doc, target.beatId)?.gen?.modelKey, work, []);
      return "blocked" in model ? fallback : model.caps.maxPromptChars;
    }
    const node = doc.board.nodes.find((n) => n.id === target.nodeId);
    const model = await this.imageModel(node?.kind === "imageAi" ? node.modelKey : undefined, []);
    if ("blocked" in model) return fallback;
    return imageCapabilitiesOf(model.protocol, model.upstream)?.maxPromptChars ?? fallback;
  }

  /** 出图模型:节点上选了就用它(不能用时拦下来让创作者换),否则「AI 图片节点」技能调用顺序里第一个能用的 */
  private async imageModel(chosen: string | undefined, _notices: string[]): Promise<(ModelPick & { subjectRefs: number }) | { blocked: string }> {
    const plan = await loadSkillPlan(db, "shot.beat.frame", "image");
    let row: { model: CAiModelRow; channel: CAiChannelRow };
    if (chosen) {
      const hit = await this.modelRow(chosen, "image");
      const problem = this.modelProblem(hit, "这个节点选的", "出图", plan);
      if (problem) return { blocked: problem };
      row = hit!;
    } else {
      const pick = this.skillPick(plan, "出图");
      if ("blocked" in pick) return pick;
      row = pick;
    }
    const { model, channel } = row;
    // 认不出的渠道协议按不收参考图算:不发送自动参考,手动的会先问
    return { key: model.key, named: Boolean(chosen), label: model.name, protocol: channel.protocol, upstream: model.upstream,
      subjectRefs: imageCapabilitiesOf(channel.protocol, model.upstream)?.subjectRefs ?? 0 };
  }

  /**
   * 分辨率:这一拍选的档 → 作品生成默认的档 → 模型的默认档。拍上选的档模型没有时用模型的默认档并提示;
   * 作品默认的档这个模型没有(拍上换了别的模型)时不提示,直接用模型的默认档。能力表不限档时原样给。
   */
  private resolutionOf(beatWanted: string | undefined, workWanted: string | undefined, model: ModelPick & { caps: VideoCapabilities }, notices: string[]): string | undefined {
    const fromWork = !beatWanted && workWanted && (model.caps.resolutions.length === 0 || model.caps.resolutions.some((r) => r.toLowerCase() === workWanted.toLowerCase()));
    const wanted = beatWanted ?? (fromWork ? workWanted : undefined);
    const hit = wanted ? model.caps.resolutions.find((r) => r.toLowerCase() === wanted.toLowerCase()) : undefined;
    const resolution = !wanted ? model.caps.defaultResolution : model.caps.resolutions.length === 0 ? wanted : hit ?? model.caps.defaultResolution;
    if (wanted && model.caps.resolutions.length > 0 && !hit) notices.push(`${model.label} 没有 ${wanted} 这一档,这次用 ${resolution ?? "渠道默认"}`);
    return resolution;
  }

  /** 视频任务的溯源:组装好的请求(检查过的图、时长、分辨率、模型) */
  private videoProvenance(a: {
    slug: string; beatId: string; beat: { durationMs: number }; prompt: string; revision: number;
    model: ModelPick & { caps: VideoCapabilities }; resolution: string | undefined; plan: BeatVideoPlanReady; extra?: Record<string, unknown>;
  }): Record<string, unknown> {
    const { plan } = a;
    return {
      prompt: a.prompt,
      skill: "video.beat",
      // 时长跟随节拍,按模型的范围取整(ADR-078);预占和溯源都是实际会提交的秒数
      durationSec: snapVideoDuration(a.beat.durationMs / 1000, a.model.caps),
      // 只记创作者点名的模型;跟着技能默认走的受理时按技能顺序挑(同一个),调用时渠道没收下可以换下一个(ADR-083)
      ...(a.model.named ? { modelKey: a.model.key } : {}),
      ...(a.resolution ? { resolution: a.resolution } : {}),
      shotId: a.slug,
      beatId: a.beatId,
      revision: a.revision,
      ...(plan.first ? { firstFrameAssetId: plan.first.assetId, ...(plan.first.variant ? { firstFrameVariant: plan.first.variant } : {}) } : {}),
      ...(plan.last ? { lastFrameAssetId: plan.last.assetId, ...(plan.last.variant ? { lastFrameVariant: plan.last.variant } : {}) } : {}),
      ...(plan.refs.length > 0 ? { refAssets: plan.refs } : {}),
      ...a.extra,
    };
  }

  /** 一轮出图的各张溯源:画面提示词加护栏、参考图、节点 id 和轮次 */
  private imageProvenances(a: {
    slug: string; doc: ShotDoc; node: Extract<BoardNode, { kind: "imageAi" }>; prompt: string; revision: number;
    model: ModelPick; plan: NodeImagePlanReady; round: string; extra?: Record<string, unknown>;
  }): Array<Record<string, unknown>> {
    const { node, plan } = a;
    // 带人物参考、归属的拍是中近景到半身景时,追加腰部以上的构图约束(P-88);首帧防文字护栏(P-90)
    const owner = node.owner ? a.doc.beats.find((b) => b.id === node.owner!.beatId) : undefined;
    const hint = plan.ref && owner && WAIST_UP_SHOT_SIZES.has(owner.shotSize) ? WAIST_UP_FRAME_HINT : undefined;
    const text = guardFramePrompt(a.prompt.slice(0, FRAME_PROMPT_LIMIT), FRAME_PROMPT_LIMIT, hint);
    const count = roundSizeOf(node);
    return Array.from({ length: count }, (_, i) => ({
      prompt: text,
      skill: "shot.beat.frame",
      ...FRAME_SIZE,
      ...(a.model.named ? { modelKey: a.model.key } : {}),
      shotId: a.slug,
      // 归属的拍:任务列表按它显示;节点 id 和轮次找回各轮候选
      ...(node.owner ? { beatId: node.owner.beatId } : {}),
      nodeId: node.id,
      batchKey: a.round,
      ...(count > 1 ? { candidate: i + 1, candidates: count } : {}),
      revision: a.revision,
      ...(plan.ref ? { referenceAssetId: plan.ref.image.assetId, ...(plan.ref.image.variant ? { referenceVariant: plan.ref.image.variant } : {}), referenceAuto: plan.ref.auto } : {}),
      ...a.extra,
    }));
  }

  /** 溯源里跟着这次调用走的:小秘书发起的那一轮、创作者选的额度池(受理时只从它扣,ADR-085) */
  private callExtra(input: BoardGenerateCall): Record<string, unknown> | undefined {
    const extra = { ...(input.originRunId ? { originRunId: input.originRunId } : {}), ...(input.poolTypeId ? { poolTypeId: input.poolTypeId } : {}) };
    return Object.keys(extra).length ? extra : undefined;
  }

  /** 生成这一拍的视频:检查 → 组装 → 受理(一个任务) */
  async generateBeatVideo(user: AuthUser, projectId: string, slug: string, beatId: string, input: BoardGenerateCall): Promise<BoardGenerateResult> {
    const { project, doc, codex, revision } = await this.load(user, projectId, slug, input.revision);
    const beat = doc.beats.find((b) => b.id === beatId);
    if (!beat) throw new NotFoundException("这一拍已经不在了");
    const notices: string[] = [];
    const entry = doc.board.beats.find((b) => b.beatId === beatId);
    const model = await this.videoModel(entry?.gen?.modelKey, project.genDefaults, notices);
    if ("blocked" in model) return { status: "blocked", reason: model.blocked };

    const prompt = beatVideoPromptOf(beat, { stylePrompt: project.stylePrompt, entities: codex }).text;
    const assetOk = await this.usableRefs(projectId, this.boardAssetIds(doc, codex));
    const plan = planBeatVideo({
      doc, beatId, caps: model.caps, modelLabel: model.label, prompt, answers: input.answers,
      src: { codex, assetOk },
    });
    if (plan.status !== "ready") return plan;
    const resolution = this.resolutionOf(entry?.gen?.resolution, project.genDefaults.resolution, model, notices);

    const [row] = await this.assets.acceptAssets([{
      projectId,
      kind: "video",
      status: "pending",
      createdBy: user.id,
      provenance: this.videoProvenance({
        slug, beatId, beat, prompt, revision, model, resolution, plan,
        extra: this.callExtra(input),
      }),
    }], assetVideoJob);
    return { status: "accepted", assetIds: [row!.id], notices: [...notices, ...plan.notices] };
  }

  /** AI 图片节点出一轮候选:检查 → 组装 → 受理(一轮几张,各一个任务,共用一个轮次) */
  async generateNodeImage(user: AuthUser, projectId: string, slug: string, nodeId: string, input: BoardGenerateCall): Promise<BoardGenerateResult> {
    const { project, doc, codex, revision } = await this.load(user, projectId, slug, input.revision);
    const node = boardNodeOf(doc, nodeId);
    if (!node) throw new NotFoundException("这个节点已经不在了");
    if (node.kind !== "imageAi") throw new BadRequestException("只有 AI 图片节点能出图");
    const notices: string[] = [];
    const model = await this.imageModel(node.modelKey, notices);
    if ("blocked" in model) return { status: "blocked", reason: model.blocked };

    const prompt = nodeImagePromptOf(doc, node, { stylePrompt: project.stylePrompt, entities: codex })?.text;
    const assetOk = await this.usableRefs(projectId, this.boardAssetIds(doc, codex));
    const plan = planNodeImage({
      doc, nodeId, caps: { subjectRefs: model.subjectRefs }, modelLabel: model.label, prompt, answers: input.answers,
      src: { codex, assetOk },
    });
    if (plan.status !== "ready") return plan;

    const round = randomUUID();
    const rows = await this.assets.acceptAssets(this.imageProvenances({
      slug, doc, node, prompt: prompt!, revision, model, plan, round,
      extra: this.callExtra(input),
    }).map((provenance) => ({
      projectId,
      kind: "image" as const,
      status: "pending" as const,
      createdBy: user.id,
      provenance,
    })), assetGenerateJob, "这一轮没有受理:");
    return { status: "accepted", assetIds: rows.map((r) => r.id), notices: [...notices, ...plan.notices] };
  }

  /**
   * 批量出首帧或生成视频(首帧墙,第 2A 期):先逐拍按单拍生成的同一套检查归类,给汇总;
   * 回答之后在一个事务里建节点、记选择、受理任务、预占额度,任何一拍出错整批不受理。
   * 出首帧:首帧口空着的拍建一个归属于它的 AI 图片节点接到首帧口(和在画布上从首帧口新建同一个操作);
   * 首帧口上是 AI 图片节点的出一轮;是上传的图或设定图的不用出图。视频:按这一拍的连线和模型。
   */
  async batch(user: AuthUser, projectId: string, input: BoardBatchInput): Promise<BoardBatchResult> {
    const [project] = await db.select({ id: cProjects.id, stylePrompt: cProjects.stylePrompt, genDefaults: cProjects.genDefaults }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1);
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    const prior = await this.batchReplay(db, projectId, input.idempotencyKey);
    if (prior) return prior;

    const seen = new Set<string>();
    for (const it of input.items) {
      const k = beatKey(it.shotId, it.beatId);
      if (seen.has(k)) throw new BadRequestException(`同一拍重复出现:${it.shotId} / ${it.beatId}`);
      seen.add(k);
    }
    const slugs = [...new Set(input.items.map((i) => i.shotId))];
    const shotRows = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc, board: cShots.board, revision: cShots.revision })
      .from(cShots).where(and(eq(cShots.projectId, projectId), inArray(cShots.slug, slugs)));
    const shots = new Map(shotRows.map((r) => [r.slug, { title: r.title, revision: r.revision, doc: readShotDoc(r.slug, r) as ShotDoc }]));
    const codex = (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => {
        const parsed = EntityCard.safeParse(r.doc);
        return parsed.success ? [parsed.data] : [];
      });
    const assetOk = await this.usableRefs(projectId, [...shots.values()].flatMap((s) => this.boardAssetIds(s.doc, codex)));
    const ctx: BatchContext = { projectId, userId: user.id, stylePrompt: project.stylePrompt, genDefaults: readGenDefaults(project.genDefaults), codex, assetOk, round: input.idempotencyKey, models: new Map() };

    const missing = input.items.filter((it) => !shots.get(it.shotId)?.doc.beats.some((b) => b.id === it.beatId));
    if (missing.length > 0) throw new BadRequestException(`这些拍已经不在了:${missing.map((m) => `${m.shotId} / ${m.beatId}`).join("、")}`);

    const answers = input.preview ? undefined : input.answers ?? {};
    const planned: BatchPlanned[] = [];
    for (const it of input.items) {
      const shot = shots.get(it.shotId)!;
      const beatIndex = shot.doc.beats.findIndex((b) => b.id === it.beatId);
      const label = `「${shot.title ?? shot.doc.title ?? it.shotId}」第 ${beatIndex + 1} 拍`;
      const one = input.kind === "frame"
        ? await this.planBatchFrame(ctx, it.shotId, shot.doc, it.beatId, answers)
        : await this.planBatchVideo(ctx, it.shotId, shot.doc, it.beatId, answers);
      // 同一镜后面的拍在改过的内容上接着算(新建的节点按顺序排在后面)
      if (one.work) shot.doc = one.work;
      planned.push({ ...one, shotId: it.shotId, beatId: it.beatId, label });
    }

    const needsPrefer = !input.preview && planned.some((p) => p.category === "prefer") && !input.answers?.prefer;
    if (input.preview || needsPrefer) {
      const summary = await this.summarize(user.id, planned.map((p) => p.cost), input.poolTypeId);
      return {
        status: "summary",
        items: planned.map((p, i) => ({
          shotId: p.shotId, beatId: p.beatId, label: p.label, category: p.category,
          ...(p.message ? { message: p.message } : {}),
          ...(p.creates ? { creates: true } : {}),
          amount: p.cost?.amount ?? 0,
          ...summary.items[i]!,
        })),
        pools: summary.pools, totalMpt: summary.totalMpt, totalListMpt: summary.totalListMpt, shortMpt: summary.shortMpt, options: summary.options,
      };
    }

    const jobs = planned.filter((p) => p.job);
    const skipped = planned.filter((p) => !p.job).map((p) => ({ shotId: p.shotId, beatId: p.beatId, reason: `${p.label}:${p.message ?? "这次跳过"}` }));
    const notices = [...new Set(jobs.flatMap((p) => p.job!.notices.map((n) => `${p.label}:${n}`)))];
    if (jobs.length === 0) return { status: "accepted", replayed: false, beats: 0, assetIds: [], skipped, notices };

    const opsByShot = new Map<string, ShotOp[]>();
    for (const p of jobs) if (p.job!.ops.length > 0) opsByShot.set(p.shotId, [...(opsByShot.get(p.shotId) ?? []), ...p.job!.ops]);
    const spec = input.kind === "video" ? assetVideoJob : assetGenerateJob;
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`board-batch:${projectId}:${input.idempotencyKey}`}))`);
        const again = await this.batchReplay(tx, projectId, input.idempotencyKey);
        if (again) return again;
        // 先改画布板(建节点、记二选一):每个分镜一次,旧值对不上就整批不受理
        const revisions = new Map<string, number>();
        if (opsByShot.size > 0) {
          await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, projectId)).for("update");
          const repo = new ProjectsRepository(tx as unknown as typeof db, true);
          for (const [slug, ops] of opsByShot) {
            const r = await applyShotOps(repo, { projectId, slug, userId: user.id, ops, restorePoint: "idle" });
            if (r.outcomes.some((o) => o.status !== "applied")) {
              const title = shots.get(slug)!.title ?? slug;
              throw new ConflictException(`「${title}」刚在别处改过,整批没有受理,重新提交一次就好`);
            }
            revisions.set(slug, r.revision);
          }
        }
        const assetIds: string[] = [];
        for (const p of jobs) {
          const revision = revisions.get(p.shotId) ?? shots.get(p.shotId)!.revision;
          for (const provenance of p.job!.provenances) {
            const [asset] = await tx.insert(cAssets).values({
              projectId, kind: input.kind === "video" ? "video" : "image", status: "pending", createdBy: user.id,
              provenance: { ...provenance, revision, ...(input.poolTypeId ? { poolTypeId: input.poolTypeId } : {}) },
            }).returning();
            if (!asset) throw new Error("资产受理失败");
            for (const run of await ensureGenerationExecutions(tx, asset)) await reserveGeneration(tx, run, asset.kind as GenerationKind);
            const sent = await dispatchGeneration(tx, queue, spec, asset.id);
            if (!sent) throw new Error("queue.send returned null");
            assetIds.push(asset.id);
          }
        }
        return { status: "accepted" as const, replayed: false, beats: jobs.length, assetIds, skipped, notices };
      });
    } catch (error) {
      if (error instanceof BudgetError) throw budgetHttpError(error, "整批未受理:");
      if (error instanceof HttpException) throw error;
      log.error("批量生成受理回滚", { error: error instanceof Error ? error.message : String(error) });
      throw new ServiceUnavailableException("生成服务暂时不可用,整批未受理,请稍后重试");
    }
  }

  /** 同一个 idempotencyKey 已经受理过:返回首次的结果 */
  private async batchReplay(conn: Pick<typeof db, "select">, projectId: string, key: string): Promise<BoardBatchResult | null> {
    const prior = await conn.select({ id: cAssets.id, provenance: cAssets.provenance }).from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), sql`${cAssets.provenance} @> ${JSON.stringify({ batchKey: key, boardBatch: true })}::jsonb`))
      .orderBy(cAssets.createdAt);
    if (prior.length === 0) return null;
    const beats = new Set(prior.map((r) => {
      const p = r.provenance as { shotId?: string; batchBeatId?: string };
      return beatKey(p.shotId ?? "", p.batchBeatId ?? "");
    }));
    return { status: "accepted", replayed: true, beats: beats.size, assetIds: prior.map((r) => r.id), skipped: [], notices: [] };
  }

  /** 出首帧的一拍:看首帧口上接的是什么 */
  private async planBatchFrame(ctx: BatchContext, slug: string, doc: ShotDoc, beatId: string, answers: BoardBatchAnswers | undefined): Promise<BatchPlan> {
    const port = firstPortOf(doc, beatId, ctx.codex);
    if (port.kind === "file") return { category: "skip", message: "首帧口接的是上传的图，不用出图" };
    if (port.kind === "entity") return { category: "skip", message: `首帧口接的是「${port.name}」的设定图，不用出图` };
    if (port.kind === "other") return { category: "skip", message: port.message };

    let work = doc;
    let ops: ShotOp[] = [];
    let nodeId: string;
    if (port.kind === "none") {
      const node: BoardNode = { id: newContentId("node"), kind: "imageAi", owner: { beatId, when: "start" } };
      const add = addNodeOps(doc, node, { beat: beatId, port: "first" });
      if (!Array.isArray(add)) return { category: "blocked", message: add.refused };
      ops = add;
      work = replayOps(doc, ops).shot;
      nodeId = node.id;
    } else nodeId = port.nodeId;
    const node = boardNodeOf(work, nodeId);
    if (!node || node.kind !== "imageAi") return { category: "blocked", message: "首帧口上的节点不在了" };
    const creates = port.kind === "none";
    const notices: string[] = [];
    const model = await this.cachedImageModel(ctx, node.modelKey, notices);
    if ("blocked" in model) return { category: "blocked", message: model.blocked, creates };
    const count = roundSizeOf(node);
    const cost: BatchCost = { kind: "image", skill: "shot.beat.frame", modelKey: model.named ? model.key : undefined, amount: count, count };
    const prompt = nodeImagePromptOf(work, node, { stylePrompt: ctx.stylePrompt, entities: ctx.codex })?.text;
    const plan = planNodeImage({
      doc: work, nodeId, caps: { subjectRefs: model.subjectRefs }, modelLabel: model.label, prompt,
      answers: answers?.unusable === "drop" ? { unusable: "drop" } : undefined,
      src: { codex: ctx.codex, assetOk: ctx.assetOk },
    });
    if (plan.status === "blocked") return { category: "blocked", message: plan.reason, creates };
    if (plan.status === "confirm") return { category: "unusable", message: plan.questions[0]!.message, creates, cost };
    const base: BatchPlan = { category: "go", creates, cost, ...(creates ? { message: "新建一个 AI 图片节点接到首帧口" } : {}) };
    if (!answers) return base;
    return {
      ...base,
      ...(ops.length > 0 ? { work } : {}),
      job: {
        ops,
        notices: [...notices, ...plan.notices],
        provenances: this.imageProvenances({ slug, doc: work, node, prompt: prompt!, revision: 0, model, plan, round: ctx.round, extra: { boardBatch: true, batchBeatId: beatId } })
          .map(({ revision: _r, ...rest }) => rest),
      },
    };
  }

  /** 生成视频的一拍:先不带回答检查一次归类;受理时按回答再检查一次 */
  private async planBatchVideo(ctx: BatchContext, slug: string, doc: ShotDoc, beatId: string, answers: BoardBatchAnswers | undefined): Promise<BatchPlan> {
    const beat = doc.beats.find((b) => b.id === beatId)!;
    const entry = beatBoardOf(doc, beatId);
    const notices: string[] = [];
    const model = await this.cachedVideoModel(ctx, entry?.gen?.modelKey, notices);
    if ("blocked" in model) return { category: "blocked", message: model.blocked };
    const resolution = this.resolutionOf(entry?.gen?.resolution, ctx.genDefaults.resolution, model, notices);
    const seconds = snapVideoDuration(beat.durationMs / 1000, model.caps);
    const cost: BatchCost = { kind: "video", skill: "video.beat", modelKey: model.named ? model.key : undefined, amount: seconds, durationSec: seconds, resolution };
    const prompt = beatVideoPromptOf(beat, { stylePrompt: ctx.stylePrompt, entities: ctx.codex }).text;
    const run = (d: ShotDoc, a?: GenAnswers) => planBeatVideo({
      doc: d, beatId, caps: model.caps, modelLabel: model.label, prompt, answers: a, src: { codex: ctx.codex, assetOk: ctx.assetOk },
    });
    const first = run(doc);
    if (first.status === "blocked") return { category: "blocked", message: first.reason };
    const asks = first.status === "confirm" ? first.questions : [];
    const ask = asks.find((q) => q.kind === "prefer") ?? asks.find((q) => q.kind === "unusable") ?? asks[0];
    const category: BoardBatchCategory = ask ? ask.kind : "go";
    const message = ask?.kind === "prefer" ? "首尾帧和参考图都接了，还没选过用哪边"
      : ask?.kind === "noImage" ? "没有接首帧，也没有能用的参考图，只按提示词出画面"
        : ask?.message;
    const base: BatchPlan = { category, cost, ...(message ? { message } : {}) };
    if (!answers) return base;

    // 受理:二选一的答案记在这一拍上;另外两类按回答,没回答的跳过
    let work = doc;
    const ops: ShotOp[] = [];
    if (asks.some((q) => q.kind === "prefer")) {
      if (!answers.prefer) return base;
      const op = setOp(doc, { kind: "beatBoard", beat: beatId }, "prefer", answers.prefer);
      if (op) {
        ops.push(op);
        work = replayOps(doc, ops).shot;
      }
    }
    const plan = run(work, {
      ...(answers.unusable === "drop" ? { unusable: "drop" as const } : {}),
      ...(answers.noImage === "go" ? { noImage: "go" as const } : {}),
    });
    if (plan.status === "blocked") return { category, cost, message: plan.reason };
    if (plan.status === "confirm") return { category, cost, message: `${plan.questions.map((q) => q.message).join(" ")}（这次跳过）` };
    return {
      ...base,
      ...(ops.length > 0 ? { work } : {}),
      job: {
        ops,
        notices: [...notices, ...plan.notices],
        provenances: [this.videoProvenance({ slug, beatId, beat, prompt, revision: 0, model, resolution, plan, extra: { batchKey: ctx.round, boardBatch: true, batchBeatId: beatId } })]
          .map(({ revision: _r, ...rest }) => rest),
      },
    };
  }

  private async cachedVideoModel(ctx: BatchContext, chosen: string | undefined, notices: string[]) {
    const key = `video:${chosen ?? ""}`;
    let hit = ctx.models.get(key) as { model: Awaited<ReturnType<BoardGenerateService["videoModel"]>>; notices: string[] } | undefined;
    if (!hit) {
      const own: string[] = [];
      hit = { model: await this.videoModel(chosen, ctx.genDefaults, own), notices: own };
      ctx.models.set(key, hit);
    }
    notices.push(...hit.notices);
    return hit.model;
  }

  private async cachedImageModel(ctx: BatchContext, chosen: string | undefined, notices: string[]) {
    const key = `image:${chosen ?? ""}`;
    let hit = ctx.models.get(key) as { model: Awaited<ReturnType<BoardGenerateService["imageModel"]>>; notices: string[] } | undefined;
    if (!hit) {
      const own: string[] = [];
      hit = { model: await this.imageModel(chosen, own), notices: own };
      ctx.models.set(key, hit);
    }
    notices.push(...hit.notices);
    return hit.model;
  }

  /**
   * 批量确认的点数汇总(ADR-085):按受理时的售价估每一拍,再照受理的规则逐次挑额度池(手动发起的挑池顺序;一笔不拆,
   * 一个池子不够了后面的换下一个;指定了额度池就只用它)。一拍出几张图就是几次调用,各挑各的。
   * 返回每拍的标价和折后点数、预计扣哪种额度池,按额度池分组的合计,放不下的还差多少点,以及能选的额度池。
   */
  private async summarize(userId: string, costs: Array<BatchCost | undefined>, poolTypeId?: string) {
    return db.transaction(async (tx) => {
      const contexts = new Map<string, GenerationContext | null>();
      const pending = new Map<string, number>();
      const groups = new Map<string, { id: string; name: string; beats: number; amount: number; listMpt: number; chargeMpt: number; balanceMpt: number; discountPermille: number }>();
      const options = new Map<string, { id: string; name: string; balanceMpt: number; discountPermille: number }>();
      const seenPools = new Set<string>();
      const items: Array<{ estimateListMpt: number | null; estimateMpt: number | null; pool: { id: string; name: string } | null }> = [];
      let shortMpt = 0, totalMpt = 0, totalListMpt = 0;
      const offer = (o: PoolOption) => {
        const g = options.get(o.pool.poolTypeId) ?? { id: o.pool.poolTypeId, name: o.type.name, balanceMpt: 0, discountPermille: o.pool.discountPermille };
        if (!seenPools.has(`opt:${o.pool.id}`)) { seenPools.add(`opt:${o.pool.id}`); g.balanceMpt += Math.max(0, o.balanceMpt); }
        options.set(o.pool.poolTypeId, g);
      };
      for (const c of costs) {
        if (!c) { items.push({ estimateListMpt: null, estimateMpt: null, pool: null }); continue; }
        const key = `${c.kind}:${c.skill}:${c.modelKey ?? ""}`;
        if (!contexts.has(key)) {
          try { contexts.set(key, (await resolveGenerationContext(tx, c.skill, c.kind, c.modelKey)).context); } catch { contexts.set(key, null); }
        }
        const context = contexts.get(key);
        let listMpt: number;
        try {
          if (!context) throw new Error("没有可用模型");
          listMpt = c.kind === "image" ? quote(context, "image").listMpt
            : quote(context, "video", { inputBytes: 0, video: { durationSec: c.durationSec, ...(c.resolution ? { resolution: c.resolution } : {}) } }).listMpt;
        } catch { items.push({ estimateListMpt: null, estimateMpt: null, pool: null }); continue; }
        const calls = c.kind === "image" ? c.count : 1;
        const modelDiscountPermille = context!.discountPermille ?? 1000;
        let charge = 0, first: { id: string; name: string } | null = null;
        const counted = new Set<string>();
        for (let i = 0; i < calls; i++) {
          const pick = await pickPool(tx, { userId, initiator: "manual", skill: c.skill, modelKey: context!.modelKey, listMpt, modelDiscountPermille,
            poolTypeId, pending });
          for (const o of pick.eligible) offer(o);
          if (!pick.picked) {
            const need = discounted(listMpt, modelDiscountPermille, pick.eligible[0]?.pool.discountPermille ?? 1000, pick.planDiscountPermille);
            charge += need; shortMpt += need;
            continue;
          }
          const o = pick.picked.option;
          pending.set(o.pool.id, (pending.get(o.pool.id) ?? 0) + pick.picked.chargeMpt);
          charge += pick.picked.chargeMpt;
          first ??= { id: o.pool.poolTypeId, name: o.type.name };
          const g = groups.get(o.pool.poolTypeId) ?? { id: o.pool.poolTypeId, name: o.type.name, beats: 0, amount: 0, listMpt: 0, chargeMpt: 0, balanceMpt: 0,
            discountPermille: o.pool.discountPermille };
          if (!seenPools.has(o.pool.id)) { seenPools.add(o.pool.id); g.balanceMpt += o.balanceMpt; }
          if (!counted.has(o.pool.poolTypeId)) { counted.add(o.pool.poolTypeId); g.beats += 1; }
          g.amount += c.kind === "image" ? 1 : c.amount;
          g.listMpt += listMpt; g.chargeMpt += pick.picked.chargeMpt;
          groups.set(o.pool.poolTypeId, g);
        }
        items.push({ estimateListMpt: listMpt * calls, estimateMpt: charge, pool: first });
        totalMpt += charge; totalListMpt += listMpt * calls;
      }
      return { items, pools: [...groups.values()], totalMpt, totalListMpt, shortMpt, options: [...options.values()] };
    });
  }

  /** 这一镜各个 AI 图片节点出过的各轮候选(新→旧,一轮里按候选编号) */
  async nodeRounds(user: AuthUser, projectId: string, slug: string) {
    const [owned] = await db.select({ id: cProjects.id }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await hydrateAssetFiles(db, await db.select().from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"),
        sql`${cAssets.provenance} ? 'nodeId'`, sql`${cAssets.provenance} @> ${JSON.stringify({ shotId: slug })}::jsonb`))
      .orderBy(desc(cAssets.createdAt)));
    const byNode = new Map<string, Map<string, typeof rows>>();
    for (const row of rows) {
      const nodeId = String((row.provenance as { nodeId?: unknown }).nodeId);
      const rounds = byNode.get(nodeId) ?? new Map<string, typeof rows>();
      const key = roundKeyOf(row);
      rounds.set(key, [...(rounds.get(key) ?? []), row]);
      byNode.set(nodeId, rounds);
    }
    const candidateNo = (r: (typeof rows)[number]) => Number((r.provenance as { candidate?: unknown }).candidate) || 0;
    return {
      nodes: [...byNode].map(([nodeId, rounds]) => ({
        nodeId,
        rounds: [...rounds].map(([key, list]) => ({
          round: key,
          createdAt: list[0]!.createdAt.toISOString(),
          candidates: [...list].sort((a, b) => candidateNo(a) - candidateNo(b)).map((r) => this.assets.infoOf(r)),
        })),
      })),
    };
  }
}

const slugParam = new ZodValidationPipe(z.string().min(1).max(64));

@Controller("creator/projects")
export class BoardGenerateController {
  constructor(private readonly board: BoardGenerateService) {}

  /** 按画布板生成这一拍的视频:要确认的返回问题,版本号对不上 409 */
  @Post(":id/shots/:slug/beats/:beatId/video")
  @HttpCode(200)
  beatVideo(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", slugParam) slug: string,
    @Param("beatId", slugParam) beatId: string,
    @Body(new ZodValidationPipe(BoardGenerateSchema)) input: BoardGenerateInput,
  ) {
    return this.board.generateBeatVideo(user, id, slug, beatId, input);
  }

  /** AI 图片节点出一轮候选 */
  @Post(":id/shots/:slug/nodes/:nodeId/image")
  @HttpCode(200)
  nodeImage(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", slugParam) slug: string,
    @Param("nodeId", slugParam) nodeId: string,
    @Body(new ZodValidationPipe(BoardGenerateSchema)) input: BoardGenerateInput,
  ) {
    return this.board.generateNodeImage(user, id, slug, nodeId, input);
  }

  /** 批量出首帧或生成视频:preview 只要汇总;回答之后整批受理 */
  @Post(":id/board/batch")
  @HttpCode(200)
  boardBatch(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(BoardBatchSchema)) input: BoardBatchInput,
  ) {
    return this.board.batch(user, id, input);
  }

  @Get(":id/shots/:slug/node-rounds")
  nodeRounds(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", slugParam) slug: string,
  ) {
    return this.board.nodeRounds(user, id, slug);
  }
}
