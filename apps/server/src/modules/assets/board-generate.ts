/**
 * 画布板上的生成(第 2A 期,方案「首帧、尾帧与参考图 · 生成前的检查」,修订 ADR-030):
 * 服务端按请求带的版本号读剧本、画布板和设定,组装请求并写进溯源,前端不自己拼;版本号对不上就拒绝。
 * 检查规则在 canvas-model 的 planBeatVideo / planNodeImage,网页用同一份规则显示端口状态。
 *
 * 和 AI 小秘书约定的进程内方法(方案「与其它文档的同步」):参数是版本号、对确认项的回答,以及可选的来源运行 id;
 * 来源运行 id 先记在溯源里,c_generation_executions 上的那一列由小秘书第 0 期加。
 * 旧的生成接口(/assets/video、/assets/generate 的首帧、/assets/batch)第 2B 期删除。
 */
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { cAssets, cCodexEntities, cLlmModels, cLlmProviders, cLlmRoutes, cProjects, cShots } from "@actiwave/db";
import { hydrateAssetFiles } from "@actiwave/db/files";
import { BoardGenerateSchema, type BoardGenerateInput, type BoardGenerateResult } from "@actiwave/api";
import {
  beatVideoPromptOf,
  boardNodeOf,
  nodeImagePromptOf,
  planBeatVideo,
  planNodeImage,
  type ShotDoc,
} from "@actiwave/canvas-model";
import { EntityCard, WAIST_UP_SHOT_SIZES, IMAGE_NODE_COUNT_MAX, type AssetRef } from "@actiwave/dsl";
import { imageCapabilitiesOf, snapVideoDuration, videoCapabilitiesOf, videoModelLabel, type VideoCapabilities } from "@actiwave/generation";
import { assetGenerateJob, assetVideoJob } from "@actiwave/queue";
import { db } from "../../infra/db/client";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { readShotDoc } from "../projects/shot-ops";
import { AssetsService } from "./assets.service";
import { WAIST_UP_FRAME_HINT, guardFramePrompt } from "./frame-prompt";
import { roundKeyOf } from "./frame-wall";
import { imageUsable } from "./usable-image";

/** 一轮出几张候选(方案:一轮出 2 张);节点上记了 count 用它 */
export const NODE_ROUND_DEFAULT = 2;
/** 首帧出图的尺寸(和今天一样,横屏 3:2) */
const FRAME_SIZE = { width: 1536, height: 1024 } as const;
const FRAME_PROMPT_LIMIT = 2000;

/** 进程内调用的参数(HTTP 的请求体加上小秘书用的来源运行 id) */
export type BoardGenerateCall = BoardGenerateInput & { originRunId?: string };

interface ModelPick {
  id: string;
  label: string;
  providerType: string;
}

@Injectable()
export class BoardGenerateService {
  constructor(private readonly assets: AssetsService) {}

  /** 读作品、分镜(剧本 + 画布板)和设定;带了版本号就核对 */
  private async load(user: AuthUser, projectId: string, slug: string, revision?: number) {
    const [project] = await db.select({ id: cProjects.id, stylePrompt: cProjects.stylePrompt }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1);
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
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

  /**
   * 用哪个视频模型:这一拍单独选的(画布板 gen.modelId),停用或认不出时回退并提示;否则后台 video.beat 路由。
   * 作品生成默认在第 2B 期加进来,排在两者之间。
   */
  private async videoModel(chosen: string | undefined, notices: string[]): Promise<(ModelPick & { caps: VideoCapabilities }) | { blocked: string }> {
    const base = db.select({ id: cLlmModels.id, model: cLlmModels.model, type: cLlmProviders.type, enabled: cLlmModels.enabled, providerEnabled: cLlmProviders.enabled })
      .from(cLlmModels).innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId));
    if (chosen && z.uuid().safeParse(chosen).success) {
      const [row] = await base.where(and(eq(cLlmModels.id, chosen), eq(cLlmModels.modality, "video")));
      const caps = row && row.enabled && row.providerEnabled ? videoCapabilitiesOf(row.type, row.model) : null;
      if (row && caps) return { id: row.id, label: videoModelLabel(row.model), providerType: row.type, caps };
      notices.push(`这一拍单独选的视频模型${row ? `「${videoModelLabel(row.model)}」` : ""}已经不能用,这次用默认模型`);
    }
    const [route] = await db.select({ id: cLlmModels.id, model: cLlmModels.model, type: cLlmProviders.type }).from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmModels.id, cLlmRoutes.modelId))
      .innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
      .where(and(eq(cLlmRoutes.skill, "video.beat"), eq(cLlmModels.modality, "video"), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)));
    if (!route) return { blocked: "后台还没有配可用的视频模型(video.beat 路由)" };
    const caps = videoCapabilitiesOf(route.type, route.model);
    if (!caps) return { blocked: `默认视频模型 ${videoModelLabel(route.model)} 还不能在分镜页使用` };
    return { id: route.id, label: videoModelLabel(route.model), providerType: route.type, caps };
  }

  /** 出图模型:节点上选了就用它(停用时回退并提示),否则后台 shot.beat.frame 路由 */
  private async imageModel(chosen: string | undefined, notices: string[]): Promise<(ModelPick & { subjectRefs: number }) | { blocked: string }> {
    if (chosen && z.uuid().safeParse(chosen).success) {
      const [row] = await db.select({ id: cLlmModels.id, model: cLlmModels.model, type: cLlmProviders.type, enabled: cLlmModels.enabled, providerEnabled: cLlmProviders.enabled })
        .from(cLlmModels).innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
        .where(and(eq(cLlmModels.id, chosen), eq(cLlmModels.modality, "image")));
      const caps = row && row.enabled && row.providerEnabled ? imageCapabilitiesOf(row.type) : null;
      if (row && caps) return { id: row.id, label: row.model, providerType: row.type, subjectRefs: caps.subjectRefs };
      notices.push(`这个节点选的出图模型${row ? `「${row.model}」` : ""}已经不能用,这次用默认模型`);
    }
    const [route] = await db.select({ id: cLlmModels.id, model: cLlmModels.model, type: cLlmProviders.type }).from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmModels.id, cLlmRoutes.modelId))
      .innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
      .where(and(eq(cLlmRoutes.skill, "shot.beat.frame"), eq(cLlmModels.modality, "image"), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)));
    if (!route) return { blocked: "后台还没有配可用的出图模型(shot.beat.frame 路由)" };
    // 认不出的渠道类型按不收参考图算:不发送自动参考,手动的会先问
    return { id: route.id, label: route.model, providerType: route.type, subjectRefs: imageCapabilitiesOf(route.type)?.subjectRefs ?? 0 };
  }

  /** 生成这一拍的视频:检查 → 组装 → 受理(一个任务) */
  async generateBeatVideo(user: AuthUser, projectId: string, slug: string, beatId: string, input: BoardGenerateCall): Promise<BoardGenerateResult> {
    const { project, doc, codex, revision } = await this.load(user, projectId, slug, input.revision);
    const beat = doc.beats.find((b) => b.id === beatId);
    if (!beat) throw new NotFoundException("这一拍已经不在了");
    const notices: string[] = [];
    const entry = doc.board.beats.find((b) => b.beatId === beatId);
    const model = await this.videoModel(entry?.gen?.modelId, notices);
    if ("blocked" in model) return { status: "blocked", reason: model.blocked };

    const prompt = beatVideoPromptOf(beat, { stylePrompt: project.stylePrompt, entities: codex }).text;
    const assetOk = await this.usableRefs(projectId, this.boardAssetIds(doc, codex));
    const plan = planBeatVideo({
      doc, beatId, caps: model.caps, modelLabel: model.label, prompt, answers: input.answers,
      src: { codex, assetOk },
    });
    if (plan.status !== "ready") return plan;

    // 分辨率:这一拍选的档模型有就用它(按能力表的写法),没有时用模型的默认档并提示;能力表不限档时原样给
    const wanted = entry?.gen?.resolution;
    const hit = wanted ? model.caps.resolutions.find((r) => r.toLowerCase() === wanted.toLowerCase()) : undefined;
    const resolution = !wanted ? model.caps.defaultResolution : model.caps.resolutions.length === 0 ? wanted : hit ?? model.caps.defaultResolution;
    if (wanted && model.caps.resolutions.length > 0 && !hit) notices.push(`${model.label} 没有 ${wanted} 这一档,这次用 ${resolution ?? "渠道默认"}`);

    const [row] = await this.assets.acceptAssets([{
      projectId,
      kind: "video",
      status: "pending",
      createdBy: user.id,
      provenance: {
        prompt,
        skill: "video.beat",
        // 时长跟随节拍,按模型的范围取整(ADR-078);预占和溯源都是实际会提交的秒数
        durationSec: snapVideoDuration(beat.durationMs / 1000, model.caps),
        modelId: model.id,
        ...(resolution ? { resolution } : {}),
        shotId: slug,
        beatId,
        revision,
        ...(plan.first ? { firstFrameAssetId: plan.first.assetId, ...(plan.first.variant ? { firstFrameVariant: plan.first.variant } : {}) } : {}),
        ...(plan.last ? { lastFrameAssetId: plan.last.assetId, ...(plan.last.variant ? { lastFrameVariant: plan.last.variant } : {}) } : {}),
        ...(plan.refs.length > 0 ? { refAssets: plan.refs } : {}),
        ...(input.originRunId ? { originRunId: input.originRunId } : {}),
      },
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
    const model = await this.imageModel(node.modelId, notices);
    if ("blocked" in model) return { status: "blocked", reason: model.blocked };

    const prompt = nodeImagePromptOf(doc, node, { stylePrompt: project.stylePrompt, entities: codex })?.text;
    const assetOk = await this.usableRefs(projectId, this.boardAssetIds(doc, codex));
    const plan = planNodeImage({
      doc, nodeId, caps: { subjectRefs: model.subjectRefs }, modelLabel: model.label, prompt, answers: input.answers,
      src: { codex, assetOk },
    });
    if (plan.status !== "ready") return plan;

    // 带人物参考、归属的拍是中近景到半身景时,追加腰部以上的构图约束(P-88);首帧防文字护栏(P-90)
    const owner = node.owner ? doc.beats.find((b) => b.id === node.owner!.beatId) : undefined;
    const hint = plan.ref && owner && WAIST_UP_SHOT_SIZES.has(owner.shotSize) ? WAIST_UP_FRAME_HINT : undefined;
    const text = guardFramePrompt(prompt!.slice(0, FRAME_PROMPT_LIMIT), FRAME_PROMPT_LIMIT, hint);
    const count = Math.min(Math.max(node.count ?? NODE_ROUND_DEFAULT, 1), IMAGE_NODE_COUNT_MAX);
    const round = randomUUID();
    const rows = await this.assets.acceptAssets(Array.from({ length: count }, (_, i) => ({
      projectId,
      kind: "image" as const,
      status: "pending" as const,
      createdBy: user.id,
      provenance: {
        prompt: text,
        skill: "shot.beat.frame",
        ...FRAME_SIZE,
        ...(node.modelId && model.id === node.modelId ? { modelId: model.id } : {}),
        shotId: slug,
        // 归属的拍:首帧墙和任务列表按它显示;节点 id 和轮次找回各轮候选
        ...(node.owner ? { beatId: node.owner.beatId } : {}),
        nodeId,
        batchKey: round,
        ...(count > 1 ? { candidate: i + 1, candidates: count } : {}),
        revision,
        ...(plan.ref ? { referenceAssetId: plan.ref.image.assetId, ...(plan.ref.image.variant ? { referenceVariant: plan.ref.image.variant } : {}), referenceAuto: plan.ref.auto } : {}),
        ...(input.originRunId ? { originRunId: input.originRunId } : {}),
      },
    })), assetGenerateJob, "这一轮没有受理:");
    return { status: "accepted", assetIds: rows.map((r) => r.id), notices: [...notices, ...plan.notices] };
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

  @Get(":id/shots/:slug/node-rounds")
  nodeRounds(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", slugParam) slug: string,
  ) {
    return this.board.nodeRounds(user, id, slug);
  }
}
