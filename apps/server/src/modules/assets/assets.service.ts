/**
 * 资产模块(ADR-019/025):发起生成(建 pending 记录 + 入队,秒回 assetId)→ 状态查询 → 采纳转正
 * → 资产库(目录树/上传/AI 子树只读)。
 * 生成执行在 apps/agent(队列消费);本模块只管鉴权/校验/入队/读状态。
 * 采纳时若 provenance 带 target(实体卡+槽位),把 AssetRef 回填实体卡 visual.slots(ADR-021),
 * 并把资产物化进 AI/{实体名} 系统目录(ADR-025)。
 */
import {
  BadRequestException,
  Body,
  HttpCode,
  HttpException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { hydrateAssetFiles, ensureAssetFiles, registerBlob, bindAssetFile } from "@actiwave/db/files";
import { z } from "zod";
import { eq, and, desc, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { cAssetFolders, cAssets, cCodexEntities, cExportJobs, cLlmModels, cLlmProviders, cLlmRoutes, cProjects, cGenerationExecutions, cShots, cStoryboardMaps } from "@actiwave/db";
import { AssetBatchSchema, BackdropGenerateSchema, type BackdropGenerateInput, type BackdropGenerateResult, EchoVoiceBatchSchema, RecapVoiceBatchSchema, VoiceBatchSchema, VoicePreviewSchema, type EchoVoiceBatchInput, type RecapVoiceBatchInput, type VoiceBatchInput, type AssetBatchInput, type AssetTask, type FrameWallAsset, type FrameWallItem, type FrameWallUnreadable, type TaskQueueItem } from "@actiwave/api";
import { BACKDROP_SIZE, EntityCard, Graph, VISUAL_SLOT_TEMPLATES, entityFactsLine, voicePreviewText } from "@actiwave/dsl";
import { assetGenerateJob, assetVideoJob, type JobSpec } from "@actiwave/queue";
import { parseVoiceRef, snapVideoDuration, videoCapabilitiesOf, videoModelLabel, type VideoCapabilities } from "@actiwave/generation";
import { log } from "../../common/log";
import { UPLOAD_SIZE_LIMIT } from "../../app.setup";
import { db } from "../../infra/db/client";
import { queue } from "../../infra/queue";
import { dispatchGeneration, ensureGenerationExecutions, keptRuns, latestExecutions, syncGenerationAsset } from "@actiwave/db/jobs";
import type { JobTransaction } from "@actiwave/db/jobs";
import { BudgetError, reserveGeneration, type GenerationKind } from '@actiwave/db/budget';
import { storage } from "../../infra/storage";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { QuotaService } from "../llm/quota.service";
import { IMAGESET_SKILL_OF_TYPE, SKILLS, renderTemplate, tidyPrompt } from "../llm/skills";
import { frameReferencePlan, guardFramePrompt } from "./frame-prompt";
import { backdropPrompt, chapterContext, lineContext, lineShotOrder, type BackdropPromptInput } from "./backdrop-prompt";

/** 画卷背景的生成技能(路由启动时从首帧 shot.beat.frame 复制) */
export const BACKDROP_SKILL = "storyline.backdrop";
import { estimateQueue, median, type QueueEstimate } from "./queue-eta";
import { beatKey, chooseFrame, firstCharacterRef, latestByBeat, parseWallShot, readWallShot, videoDurationOf } from "./frame-wall";
import { readChapters } from "../projects/chapters";
import { schedulePosters } from "./video-poster";

export type AssetRow = typeof cAssets.$inferSelect;
/** 受理生成任务的事务(调用方可在同一事务里记下任务结果的去处) */
export type AssetTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type FolderRow = typeof cAssetFolders.$inferSelect;

/** 上传白名单单源(图片、H.264 视频、BGM 音频;契约 summary/extraErrors 文案同步) */
const UPLOAD_RULES: Record<string, { ext: string; maxBytes: number; kind: "image" | "video" | "audio" }> = {
  "image/png": { ext: "png", maxBytes: 10 * 1024 * 1024, kind: "image" },
  "image/jpeg": { ext: "jpg", maxBytes: 10 * 1024 * 1024, kind: "image" },
  "image/webp": { ext: "webp", maxBytes: 10 * 1024 * 1024, kind: "image" },
  "image/gif": { ext: "gif", maxBytes: 10 * 1024 * 1024, kind: "image" },
  // 拍视频(ADR-050):只收 H.264 的 MP4;上限受 Cloudflare 单请求 100MB 约束
  "video/mp4": { ext: "mp4", maxBytes: 80 * 1024 * 1024, kind: "video" },
  // 分镜 BGM(整改计划 1.1):mp3 / m4a / ogg,各浏览器报的 MIME 不一致,按文件头再核一次
  "audio/mpeg": { ext: "mp3", maxBytes: 20 * 1024 * 1024, kind: "audio" },
  "audio/mp3": { ext: "mp3", maxBytes: 20 * 1024 * 1024, kind: "audio" },
  "audio/mp4": { ext: "m4a", maxBytes: 20 * 1024 * 1024, kind: "audio" },
  "audio/x-m4a": { ext: "m4a", maxBytes: 20 * 1024 * 1024, kind: "audio" },
  "audio/m4a": { ext: "m4a", maxBytes: 20 * 1024 * 1024, kind: "audio" },
  "audio/ogg": { ext: "ogg", maxBytes: 20 * 1024 * 1024, kind: "audio" },
};

/** 音频文件头检查:按扩展名对应的容器校验,防止把任意文件改个 MIME 传上来。只看头部,不解码。 */
export function isAudioOf(ext: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (ext === "mp3") {
    // ID3v2 标签,或直接以 MPEG 帧同步字开头(11 个 1)
    return buf.toString("latin1", 0, 3) === "ID3" || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0);
  }
  if (ext === "m4a") return buf.toString("latin1", 4, 8) === "ftyp" && buf.includes("mp4a", 0, "latin1");
  if (ext === "ogg") return buf.toString("latin1", 0, 4) === "OggS";
  return false;
}

/** MP4 头部检查(ADR-050):ftyp 盒 + H.264 采样描述(avc1/avc3)。只看容器,不解码。 */
export function isH264Mp4(buf: Buffer): boolean {
  if (buf.length < 12 || buf.toString("latin1", 4, 8) !== "ftyp") return false;
  return buf.includes("avc1", 0, "latin1") || buf.includes("avc3", 0, "latin1");
}

/** AI 子树根目录名(项目顶层保留名,用户目录不可占用) */
const AI_FOLDER_NAME = "AI";
const MAX_FOLDER_DEPTH = 5;

const GenerateAssetSchema = z.object({
  kind: z.literal("image"),
  prompt: z.string().min(1).max(2000),
  /** 生成 skill(路由键,须已配模型路由;如首帧用 shot.beat.frame)。不设缺省:旧缺省 image.entity 无路由,静默 503 */
  skill: z.string().min(1, "缺少 skill(生成技能),如首帧用 shot.beat.frame").max(100),
  width: z.number().int().min(256).max(2048).optional(),
  height: z.number().int().min(256).max(2048).optional(),
  /** 采纳时回填目标:实体卡 slug + 槽位名(ADR-021;缺省不回填,纯预览型生成) */
  entitySlug: z.string().min(1).max(64).optional(),
  slot: z.string().min(1).max(32).optional(),
  /** 溯源信息(ADR-027 首帧先行:首帧任务记拍/拍号;生成不消费) */
  shotId: z.string().min(1).max(64).optional(),
  beatId: z.string().min(1).max(64).optional(),
  durationSec: z.number().int().min(1).max(15).optional(),
  /** 人物主体参考图资产(ADR-029:定妆照 → MiniMax subject_reference) */
  referenceAssetId: z.string().uuid().optional(),
  /** 参考图是图组时取哪个槽位的文件(ADR-056,P-89) */
  referenceVariant: z.string().min(1).max(32).optional(),
});

/** 视频生成(ADR-027):prompt 上限是渠道约束(MiniMax ≤2000),超长先压缩再生成 */
const GenerateVideoSchema = z.object({
  prompt: z.string().min(1).max(2000),
  /** 首帧;和人物主体参考都不带时只用提示词生成,要模型支持(能力表 textOnly,service 校验) */
  firstFrameAssetId: z.string().uuid().optional(),
  /** 人物主体参考资产(ADR-029:S2V-01 锁人脸) */
  subjectRefAssetId: z.string().uuid().optional(),
  subjectRefVariant: z.string().min(1).max(32).optional(),
  skill: z.string().max(100).default("video.beat"),
  /** 节拍时长(秒);受理时按模型的范围取整,不因超出范围报错(ADR-078) */
  durationSec: z.number().int().min(1).max(600).default(6),
  /** 生成区选项(ADR-078):尾帧、模型、分辨率、宽高比、声音 */
  lastFrameAssetId: z.string().uuid().optional(),
  modelId: z.string().uuid().optional(),
  resolution: z.string().min(2).max(16).optional(),
  ratio: z.enum(["adaptive", "16:9", "9:16", "4:3", "1:1", "3:4", "21:9"]).optional(),
  generateAudio: z.boolean().optional(),
  shotId: z.string().min(1).max(64).optional(),
  beatId: z.string().min(1).max(64).optional(),
});
type GenerateVideoInput = z.infer<typeof GenerateVideoSchema>;

/** 槽位 → 构图尺寸(全身竖图/定场横图,其余方形) */
function imagesetSizeOf(slot: string): { width: number; height: number } {
  if (slot.startsWith("full_")) return { width: 1024, height: 1536 };
  // 定妆照是半身像:2:3 竖幅会把模型带向全身像(真实验收两张都出成全身),用 4:5
  if (slot.startsWith("anchor_")) return { width: 1024, height: 1280 };
  if (slot === "establishing") return { width: 1536, height: 1024 };
  return { width: 1024, height: 1024 };
}

/** 定妆照候选(ADR-056):一次 2 张,构图固定为腰部以上正面;采纳时挑一张写入 visual.anchor */
const ANCHOR_CANDIDATE_SLOTS = ["anchor_a", "anchor_b"];
const ANCHOR_COMPOSITION = "半身肖像:画面从头顶到腰部,腰部以下(腿、脚)不入画,不要全身像;正面朝向镜头,面部清晰,占画面上半部分,单一画面";
/** 有定妆照时,图组各槽位追加的一致性要求(参考图本身经 subject_reference 下发) */
const ANCHOR_CONSISTENCY = "人物的相貌、发型、服装与参考图是同一个人,保持一致";

/** 对白配音的路由键(admin 为它配 modality=audio 的模型;价格「输入」一栏记每千字符) */
const VOICE_SKILL = "tts.dialogue";

/** 旧单张任务的回填槽位(顶层 slot 字段;组任务的槽位集合在 provenance.items) */
function strSlotsOf(provenance: unknown): string[] {
  const slot = (provenance as { slot?: unknown } | null)?.slot;
  return typeof slot === "string" && slot ? [slot] : [];
}

/** 槽位 → 中文标签(库内文件卡名;不在模板词表的槽位显示原名) */
function slotLabelOf(slot: string): string {
  for (const list of Object.values(VISUAL_SLOT_TEMPLATES)) {
    const hit = list.find((t) => t.slot === slot);
    if (hit) return hit.label;
  }
  return slot;
}

/** Postgres 唯一约束冲突(23505):并发建同名目录时回落到重查。
 *  drizzle 会把驱动错误包进 cause,两层都看。 */
function isUniqueViolation(err: unknown): boolean {
  const codeOf = (e: unknown): string | undefined =>
    typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined;
  return codeOf(err) === "23505" || codeOf((err as { cause?: unknown } | null)?.cause) === "23505";
}

@Injectable()
export class AssetsService implements OnModuleInit {
  constructor(
    private readonly llm: LlmService,
    private readonly quota: QuotaService,
  ) {}

  /**
   * 存量 AI 资产归类(幂等,ADR-025):已 ready 但还没挂目录的历史行(迁移前采纳的)
   * 补挂 AI/{实体名}。启动时跑一次;行数 = 历史采纳量,量级安全。
   */
  async onModuleInit(): Promise<void> {
    const rows = await db
      .select({ id: cAssets.id, projectId: cAssets.projectId, provenance: cAssets.provenance })
      .from(cAssets)
      .where(and(eq(cAssets.source, "ai"), isNull(cAssets.folderId), eq(cAssets.status, "ready")));
    if (rows.length === 0) return;
    const entityNames = await this.entityNameMap([...new Set(rows.map((r) => r.projectId))]);
    let fixed = 0;
    for (const row of rows) {
      const entitySlug = (row.provenance as { entitySlug?: string } | null)?.entitySlug ?? null;
      try {
        const folder = await this.ensureAiFolder(row.projectId, entitySlug);
        await db
          .update(cAssets)
          .set({
            folderId: folder.id,
            displayName: entitySlug ? (entityNames.get(`${row.projectId}/${entitySlug}`) ?? entitySlug) : null,
            updatedAt: new Date(),
          })
          .where(eq(cAssets.id, row.id));
        fixed++;
      } catch (err) {
        log.error(`存量归类失败`, { assetId: row.id, err: err instanceof Error ? err.message : err });
      }
    }
    log.info(`存量 AI 资产归类完成`, { fixed, total: rows.length });
  }

  /** 归属校验(所有项目域入口共用):不存在或不属于当前用户一律 404 */
  private async assertOwnedProject(user: AuthUser, projectId: string): Promise<{ id: string; title: string }> {
    const row = (
      await db
        .select({ id: cProjects.id, title: cProjects.title })
        .from(cProjects)
        .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return row;
  }

  /** projectId + entitySlug → 实体当前名(目录显示名/资产名解析;删除的实体查不到) */
  private async entityNameMap(projectIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (projectIds.length === 0) return map;
    const rows = await db
      .select({ projectId: cCodexEntities.projectId, slug: cCodexEntities.slug, name: cCodexEntities.name })
      .from(cCodexEntities)
      .where(inArray(cCodexEntities.projectId, projectIds));
    for (const r of rows) map.set(`${r.projectId}/${r.slug}`, r.name);
    return map;
  }

  /**
   * 生成设定集图组:按实体类型选 imageset skill(codex.entity.*.imageset.generate),
   * 用 skill 配置(代码默认+admin 覆盖)渲染每槽位 prompt。**一个任务一套图**(ADR-022 修订):
   * 单行 c_assets,provenance.items 携带每槽位 prompt/尺寸,agent 循环生成、整组 ready/failed、采纳整组回填。
   */
  async generateImageset(
    user: AuthUser,

    projectId: string,
    input: { entitySlug: string; slots?: string[]; target?: "anchor" },
  ): Promise<{ id: string; slots: string[] }> {

    const project = (
      await db
        .select({ id: cProjects.id, stylePrompt: cProjects.stylePrompt })
        .from(cProjects)
        .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id)))
        .limit(1)
    )[0];
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    const entity = (
      await db
        .select()
        .from(cCodexEntities)
        .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, input.entitySlug)))
        .limit(1)
    )[0];
    if (!entity) throw new NotFoundException("实体卡不存在");
    const parsed = EntityCard.safeParse(entity.doc);
    if (!parsed.success) throw new NotFoundException("实体卡数据损坏,无法生成");
    const card = parsed.data;

    const skillKey = IMAGESET_SKILL_OF_TYPE[card.type];
    const def = SKILLS[skillKey]!;
    const override = await this.llm.getSkillOverride(skillKey);
    const userTemplate = override?.userTemplate ?? def.userTemplate;

    const anchorMode = input.target === "anchor";
    if (anchorMode && card.type !== "character") throw new BadRequestException("定妆照目前只用于人物卡");
    const template = VISUAL_SLOT_TEMPLATES[card.type];
    const hintOf = new Map(anchorMode
      ? ANCHOR_CANDIDATE_SLOTS.map((slot) => [slot, ANCHOR_COMPOSITION] as const)
      : template.map((t) => [t.slot, t.compositionHint] as const));
    const slots = anchorMode ? ANCHOR_CANDIDATE_SLOTS : input.slots?.length ? input.slots : template.map((t) => t.slot);
    // 有定妆照时,图组所有槽位都以它作主体参考(ADR-056);生成定妆照本身不带参考
    const anchor = !anchorMode ? card.visual.anchor : undefined;
    if (anchor) await this.assertUsableImage(projectId, anchor.assetId, "定妆照");
    if (new Set(slots).size !== slots.length) throw new BadRequestException("槽位不可重复");
    for (const s of slots) {
      if (!hintOf.has(s)) throw new BadRequestException(`槽位 "${s}" 不在 ${card.type} 类型的默认槽位集内`);
    }

    // 尾部标点/空白剥掉:模板占位后自带句读,叠加会出「。。」
    const tail = (s: string) => s.replace(/[。，,.、;；!！?？\s]+$/u, "");
    // 外观描述优先(整改计划阶段 4,报告 10):填了就不再带简介,简介里的书名号、台词容易诱发画面文字;没填才截取简介
    const visualPrompt = tail(card.visual.prompt.trim().slice(0, 500));
    // 结构化字段里进画面的几项(身份、年龄;位置、类型、关键词)总是带上:短、没有台词引号
    const facts = tail(entityFactsLine(card, { visualOnly: true }));
    const vars = {
      name: card.name,
      profile: [facts, visualPrompt ? "" : tail(card.profile.trim().slice(0, 300))].filter(Boolean).join(";"),
      visualPrompt,
      // 画风从项目继承(ADR-022:skill 不写死画风);空串由 skill variables 兜底
      stylePrompt: tail(project.stylePrompt.trim()),
    };
    const row = await this.acceptAsset({
        projectId,
        kind: "image",
        status: "pending",
        provenance: {
          skill: skillKey,
          entitySlug: input.entitySlug,
          ...(anchorMode ? { target: "anchor" } : {}),
          ...(anchor ? { referenceAssetId: anchor.assetId, referenceVariant: anchor.variant } : {}),
          items: slots.map((slot) => ({
            slot,
            // tidyPrompt:空 visualPrompt/profile 的实体卡会渲染出「。。 ,」类连续句读,污染图片 prompt
            prompt: tidyPrompt(renderTemplate(userTemplate, {
              ...vars,
              compositionHint: anchor ? `${hintOf.get(slot)!}。${ANCHOR_CONSISTENCY}` : hintOf.get(slot)!,
            })),
            ...imagesetSizeOf(slot),
          })),
        },
        createdBy: user.id,
      }, assetGenerateJob);
    const assetId = row.id;
    return { id: assetId, slots };
  }

  /** 发起视频生成(ADR-027/029):首帧 I2V 或主体参考 S2V(两者至少其一),建 kind=video 任务,agent 两段式执行 */
  async generateVideo(
    user: AuthUser,

    projectId: string,
    input: GenerateVideoInput,
  ): Promise<{ id: string; status: string }> {

    await this.assertOwnedProject(user, projectId);
    if (input.lastFrameAssetId && !input.firstFrameAssetId) throw new BadRequestException("尾帧要和首帧一起用");
    const model = await this.videoModelFor(input.modelId, input.skill);
    if (input.modelId && !model) throw new BadRequestException("所选视频模型不存在,请换一个模型");
    if (input.modelId && !model!.caps) throw new BadRequestException(`模型 ${model!.label} 还不能在生成区使用`);
    if (!input.firstFrameAssetId && !input.subjectRefAssetId && !model?.caps?.textOnly) {
      throw new BadRequestException(model?.caps
        ? `${model.label} 不能只用提示词生成,请接一张首帧或人物参考,或换一个模型`
        : "首帧与人物主体参考至少传其一");
    }
    if (input.modelId) this.assertVideoResolution(input, model!);
    // 时长跟随节拍,按模型的范围取整(ADR-078):受理时就取整,预占和溯源都是实际会提交的秒数
    if (model?.caps) input = { ...input, durationSec: snapVideoDuration(input.durationSec, model.caps) };
    const frame = input.firstFrameAssetId
      ? await this.assertUsableImage(projectId, input.firstFrameAssetId, "首帧资产")
      : null;
    const lastFrame = input.lastFrameAssetId
      ? await this.assertUsableImage(projectId, input.lastFrameAssetId, "尾帧资产")
      : null;
    const subjectRef = input.subjectRefAssetId
      ? await this.assertUsableImage(projectId, input.subjectRefAssetId, "人物主体参考图")
      : null;
    const row = await this.acceptAsset({
        projectId,
        kind: "video",
        status: "pending",
        provenance: {
          prompt: input.prompt,
          skill: input.skill,
          durationSec: input.durationSec,
          firstFrameAssetId: frame?.id,
          lastFrameAssetId: lastFrame?.id,
          subjectRefAssetId: subjectRef?.id,
          subjectRefVariant: subjectRef ? input.subjectRefVariant : undefined,
          // 生成区选项(ADR-078):受理时按 modelId 冻结模型与价格,worker 按能力表降级并记录
          modelId: input.modelId,
          resolution: input.resolution,
          ratio: input.ratio,
          generateAudio: input.generateAudio,
          shotId: input.shotId,
          beatId: input.beatId,
        },
        createdBy: user.id,
      }, assetVideoJob);
    const assetId = row.id;
    return { id: assetId, status: "pending" };
  }

  /**
   * 受理时用哪个视频模型(ADR-078):生成区选了模型按它,否则按 skill 路由。
   * 返回能力表(认不出的组合为 null)与给创作者看的名字;查不到模型返回 null,由受理时的预算冻结报错。
   */
  private async videoModelFor(modelId: string | undefined, skill: string): Promise<{ label: string; caps: VideoCapabilities | null } | null> {
    const usable = eq(cLlmModels.modality, "video");
    const [row] = modelId
      ? await db.select({ model: cLlmModels.model, type: cLlmProviders.type }).from(cLlmModels)
        .innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
        .where(and(eq(cLlmModels.id, modelId), usable))
      : await db.select({ model: cLlmModels.model, type: cLlmProviders.type }).from(cLlmRoutes)
        .innerJoin(cLlmModels, eq(cLlmModels.id, cLlmRoutes.modelId))
        .innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
        .where(and(eq(cLlmRoutes.skill, skill), usable, eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true)));
    if (!row) return null;
    return { label: videoModelLabel(row.model), caps: videoCapabilitiesOf(row.type, row.model) };
  }

  /** 生成区选了分辨率时按能力表核对,给创作者明确的错,不让 worker 悄悄改写(时长不报错,受理时取整) */
  private assertVideoResolution(input: GenerateVideoInput, model: { label: string; caps: VideoCapabilities | null }) {
    const caps = model.caps!;
    if (input.resolution && caps.resolutions.length && !caps.resolutions.some(r => r.toLowerCase() === input.resolution!.toLowerCase())) {
      throw new BadRequestException(`${model.label} 不支持 ${input.resolution},可选 ${caps.resolutions.join(" / ")}`);
    }
  }

  /** 首帧墙(整改计划 1.2):全部分镜的拍(按分镜创建顺序),带提示词与最新首帧/视频任务 */
  async frameWall(user: AuthUser, projectId: string): Promise<{ items: FrameWallItem[]; unreadable: FrameWallUnreadable[] }> {
    await this.assertOwnedProject(user, projectId);
    const reads = (
      await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots)
        .where(eq(cShots.projectId, projectId)).orderBy(cShots.createdAt)
    ).map((r) => readWallShot(r));
    const shots = reads.flatMap((r) => (r.ok ? [r.wall] : []));
    // 读不过校验的分镜不改、不跳过不提:列出来,墙上显示,创作者能看到哪一镜有问题
    const unreadable = reads.flatMap((r) => (r.ok ? [] : [{ shotId: r.slug, shotTitle: r.title, at: r.at }]));
    const rows = await hydrateAssetFiles(db, await db.select().from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), eq(cAssets.source, "ai"), inArray(cAssets.kind, ["image", "video"]),
        sql`${cAssets.provenance} ? 'beatId'`))
      .orderBy(desc(cAssets.createdAt)));
    const latest = latestByBeat(rows);
    const brief = (row: AssetRow | undefined): FrameWallAsset | null => row ? {
      id: row.id,
      status: row.status,
      url: this.assetUrl(row),
      error: typeof (row.meta as { error?: unknown } | null)?.error === "string" ? (row.meta as { error: string }).error : null,
      createdAt: row.createdAt.toISOString(),
      ...(row.kind === "image" ? { adopted: row.status === "ready" && row.adopted } : {}),
    } : null;
    const items: FrameWallItem[] = [];
    for (const { slug, title, shot } of shots) {
      shot.beats.forEach((beat, beatIndex) => {
        const hit = latest.get(beatKey(slug, beat.id));
        items.push({
          shotId: slug,
          shotTitle: title ?? shot.title ?? null,
          beatId: beat.id,
          beatIndex,
          durationMs: beat.durationMs,
          description: beat.description.slice(0, 120),
          shotPrompt: beat.videoprompt?.shotPrompt || null,
          motionPrompt: beat.videoprompt?.motionPrompt || null,
          frame: brief(hit?.frame),
          candidates: (hit?.round ?? []).map((r) => brief(r)!),
          chosenFrame: brief(hit?.chosenFrame),
          video: brief(hit?.video),
          ...(beat.video !== undefined ? { beatVideoAssetId: beat.video?.assetId ?? null } : {}),
        });
      });
    }
    return { items, unreadable };
  }

  /**
   * 批量受理首帧或视频(ADR-054):先逐拍解析并校验,任何一拍有问题整批 400;
   * 再在同一事务里写资产行、执行行、预算预留与队列记录,任何一拍预算不足整批回滚。
   * 幂等:provenance.batchKey 记录 idempotencyKey,事务内加咨询锁后复查,重复提交返回首次结果。
   */
  async generateBatch(user: AuthUser, projectId: string, raw: AssetBatchInput) {
    const input = AssetBatchSchema.parse(raw);
    await this.assertOwnedProject(user, projectId);
    const replay = async (conn: Pick<typeof db, "select">) => {
      const prior = await conn.select({ id: cAssets.id, provenance: cAssets.provenance }).from(cAssets)
        .where(and(eq(cAssets.projectId, projectId), sql`${cAssets.provenance} @> ${JSON.stringify({ batchKey: input.idempotencyKey })}::jsonb`))
        .orderBy(cAssets.createdAt);
      return prior.map((r) => {
        const p = r.provenance as { shotId: string; beatId: string };
        return { shotId: p.shotId, beatId: p.beatId, assetId: r.id };
      });
    };
    const already = await replay(db);
    if (already.length) return { replayed: true, accepted: already };

    const seen = new Set<string>();
    for (const it of input.items) {
      const k = beatKey(it.shotId, it.beatId);
      if (seen.has(k)) throw new BadRequestException(`同一拍重复出现:${it.shotId} / ${it.beatId}`);
      seen.add(k);
    }
    const shotIds = [...new Set(input.items.map((i) => i.shotId))];
    const shots = new Map((
      await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots)
        .where(and(eq(cShots.projectId, projectId), inArray(cShots.slug, shotIds)))
    ).map((r) => { const w = parseWallShot(r); return [w.slug, w] as const; }));
    const codexDocs = input.kind === "frame"
      ? (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId))).map((r) => r.doc)
      : [];
    const frames = input.kind === "video"
      ? latestByBeat(await db.select().from(cAssets)
          .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"), eq(cAssets.status, "ready"),
            sql`${cAssets.provenance} ? 'beatId'`))
          .orderBy(desc(cAssets.createdAt)))
      : new Map();

    const videoModel = input.kind === "video" ? await this.videoModelFor(undefined, "video.beat") : null;
    const problems: string[] = [];
    const plans: Array<{ shotId: string; beatId: string; values: typeof cAssets.$inferInsert }> = [];
    for (const it of input.items) {
      const ws = shots.get(it.shotId);
      const beatIndex = ws ? ws.shot.beats.findIndex((b) => b.id === it.beatId) : -1;
      const label = ws ? `「${ws.title ?? ws.shot.title ?? it.shotId}」第 ${beatIndex + 1} 拍` : `分镜 ${it.shotId}`;
      if (!ws || beatIndex < 0) { problems.push(`${label}不存在`); continue; }
      const beat = ws.shot.beats[beatIndex]!;
      const base = { shotId: it.shotId, beatId: it.beatId, batchKey: input.idempotencyKey };
      if (input.kind === "frame") {
        const prompt = it.prompt ?? beat.videoprompt?.shotPrompt;
        if (!prompt?.trim()) { problems.push(`${label}缺分镜提示词`); continue; }
        // 景别决定带不带人物参考(ADR-056,P-88):远景不带,近景带并追加腰部以上的构图约束
        const plan = frameReferencePlan(beat.shotSize, firstCharacterRef(beat, codexDocs));
        // 多候选(整改计划 3.3):同一拍出 N 张独立任务,共用 batchKey 成为一轮,在首帧墙里挑一张采纳
        const candidates = input.candidates ?? 1;
        for (let c = 1; c <= candidates; c++) {
          plans.push({ shotId: it.shotId, beatId: it.beatId, values: {
            projectId, kind: "image", status: "pending", createdBy: user.id,
            provenance: { ...base, prompt: guardFramePrompt(prompt.slice(0, 2000), 2000, plan.hint), skill: "shot.beat.frame", width: 1536, height: 1024,
              durationSec: Math.max(1, Math.round(beat.durationMs / 1000)), referenceAssetId: plan.ref?.assetId, referenceVariant: plan.ref?.variant,
              ...(candidates > 1 ? { candidate: c, candidates } : {}) },
          } });
        }
      } else {
        const prompt = it.prompt ?? beat.videoprompt?.motionPrompt;
        if (!prompt?.trim()) { problems.push(`${label}缺视频运动提示词`); continue; }
        if (prompt.length > 2000) { problems.push(`${label}的运动提示词超过 2000 字`); continue; }
        const frame = frames.get(beatKey(it.shotId, it.beatId))?.chosenFrame;
        // 没有首帧时只用提示词生成,要路由的模型支持(ADR-078)
        if (!frame && !videoModel?.caps?.textOnly) { problems.push(`${label}还没有可用的首帧`); continue; }
        plans.push({ shotId: it.shotId, beatId: it.beatId, values: {
          projectId, kind: "video", status: "pending", createdBy: user.id,
          provenance: { ...base, prompt, skill: "video.beat", durationSec: videoDurationOf(beat, videoModel?.caps ?? null),
            ...(frame ? { firstFrameAssetId: frame.id } : {}) },
        } });
      }
    }
    if (problems.length) throw new BadRequestException(`整批未受理:${problems.join(";")}`);

    const spec = input.kind === "video" ? assetVideoJob : assetGenerateJob;
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`asset-batch:${projectId}:${input.idempotencyKey}`}))`);
        const again = await replay(tx);
        if (again.length) return { replayed: true, accepted: again };
        const accepted: { shotId: string; beatId: string; assetId: string }[] = [];
        for (const plan of plans) {
          const [asset] = await tx.insert(cAssets).values(plan.values).returning();
          if (!asset) throw new Error("资产受理失败");
          for (const run of await ensureGenerationExecutions(tx, asset)) await reserveGeneration(tx, run, asset.kind as "image" | "video");
          const sent = await dispatchGeneration(tx, queue, spec, asset.id);
          if (!sent) throw new Error("queue.send returned null");
          accepted.push({ shotId: plan.shotId, beatId: plan.beatId, assetId: asset.id });
        }
        return { replayed: false, accepted };
      });
    } catch (error) {
      if (error instanceof BudgetError) throw new HttpException(`整批未受理:${error.message}`, error.status);
      log.error("批量生成受理回滚", { error: error instanceof Error ? error.message : String(error) });
      throw new ServiceUnavailableException("生成服务暂时不可用,整批未受理,请稍后重试");
    }
  }

  /** 可用图资产校验(视频首帧/人物参考共用):ready 单图任务、已采纳图组(tmp 残稿不行)、上传图片 */
  private async assertUsableImage(projectId: string, assetId: string, label: string) {
    let row = (
      await db.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).limit(1)
    )[0];
    if (!row) throw new NotFoundException(`${label}不存在(或不属于你)`);
    row = (await hydrateAssetFiles(db, [row]))[0]!;
    let key: string | null = null;
    if (row.kind === "image" && row.storageKey) {
      if (row.status === "ready" && this.itemsOf(row.provenance).length === 0) key = row.storageKey;
      else if (row.adopted) key = row.storageKey;
    } else if (row.kind === "image" && row.source === "upload" && row.storageKey) {
      key = row.storageKey;
    }
    if (!key) throw new BadRequestException(`${label}不可用:需 ready 的图片任务、已采纳的图组或上传图片`);
    return row;
  }

  /** 发起生成:建 pending 记录 + 入队,秒回 assetId(生成在 agent,状态轮询) */
  async generate(
    user: AuthUser,

    projectId: string,
    input: {
      kind: "image";
      prompt: string;
      skill: string;
      width?: number;
      height?: number;
      entitySlug?: string;
      slot?: string;
      shotId?: string;
      beatId?: string;
      durationSec?: number;
      /** 人物主体参考图(ADR-029:定妆照 → MiniMax subject_reference) */
      referenceAssetId?: string;
      referenceVariant?: string;
    },
  ): Promise<{ id: string; status: string }> {

    await this.assertOwnedProject(user, projectId);
    if (input.referenceAssetId) {
      await this.assertUsableImage(projectId, input.referenceAssetId, "人物参考图");
    }
    // 带参考的近景首帧追加腰部以上的构图约束(P-88);参考本身由创作者决定,这里不替他去掉
    const hint = input.skill === "shot.beat.frame" && input.referenceAssetId && input.shotId && input.beatId
      ? frameReferencePlan(await this.beatShotSize(projectId, input.shotId, input.beatId) ?? "中景", { assetId: input.referenceAssetId }).hint
      : undefined;
    const row = await this.acceptAsset({
        projectId,
        kind: input.kind,
        status: "pending",
        // agent 从 provenance 读全部生成参数(DB 单源,job 只带 assetId);
        // entitySlug/slot 是采纳时的回填目标,生成本身不消费
        provenance: {
          prompt: input.skill === "shot.beat.frame" ? guardFramePrompt(input.prompt, 2000, hint) : input.prompt,
          skill: input.skill,
          width: input.width,
          height: input.height,
          entitySlug: input.entitySlug,
          slot: input.slot,
          shotId: input.shotId,
          beatId: input.beatId,
          durationSec: input.durationSec,
          referenceAssetId: input.referenceAssetId,
          referenceVariant: input.referenceAssetId ? input.referenceVariant : undefined,
        },
        createdBy: user.id,
      }, assetGenerateJob);
    const assetId = row.id;
    return { id: assetId, status: "pending" };
  }

  /** 某一拍的景别;分镜或拍不存在时返回 undefined(分镜读不过校验时明确报错) */
  private async beatShotSize(projectId: string, shotId: string, beatId: string) {
    const [row] = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId))).limit(1);
    return (row ? parseWallShot(row) : null)?.shot.beats.find((b) => b.id === beatId)?.shotSize;
  }

  /**
   * 重试失败任务:置回 pending 再入队。图组任务的 provenance.items 保留着已成功槽位的 ext,
   * agent 只补缺 ext 的槽位(按槽位失败语义,ADR-022);单张任务整体重生成。
   * 视频任务(ADR-027):provenance.vendorTaskId 已在渠道侧的,重试只续传轮询(不重提交,防重复扣费);
   * 且对「generating 但轮询 job 丢失」的在途任务允许手动续传(status 保持 generating)。
   */
  async retry(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: boolean }> {
    await this.assertOwnedProject(user, projectId);
    return db.transaction(async tx => {
      const [asset] = await tx.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).for('update');
      if (!asset) throw new NotFoundException("资产不存在(或不属于你)");
      const p = (asset.provenance ?? {}) as Record<string, unknown>;
      const videoResume = asset.kind === 'video' && typeof p.vendorTaskId === 'string';
      if (asset.status !== 'failed' && !(videoResume && asset.status === 'generating')) throw new BadRequestException("仅失败的任务或已提交的视频可续查");
      await ensureGenerationExecutions(tx, asset);
      const runs = keptRuns(asset.provenance, await latestExecutions(tx, assetId));
      if (runs.some(r => r.status === 'needs_reconciliation')) throw new ConflictException("渠道结果和费用待核对,请勿直接重试;确认后使用重新生成创建新任务");
      if (runs.some(r => r.status === 'running' || r.status === 'calling')) throw new ConflictException("任务仍在执行或等待恢复,请稍后刷新");
      for (const run of runs) {
        if (run.status === 'succeeded') continue;
        if (run.status === 'failed' && !run.vendorTaskId && !run.result) {
          await tx.insert(cGenerationExecutions).values({ assetId, projectId, slot: run.slot, attempt: run.attempt + 1, input: run.input });
        } else {
          await tx.update(cGenerationExecutions).set({
            status: run.result ? 'materializing' : run.vendorTaskId ? 'submitted' : 'queued',
            pollStartedAt: new Date(), error: null, leaseToken: null, leaseExpiresAt: null,
            nextDispatchAt: new Date(Date.now() + 30_000), updatedAt: new Date(),
          }).where(eq(cGenerationExecutions.id, run.id));
        }
      }
      for (const run of keptRuns(asset.provenance, await latestExecutions(tx, assetId))) {
        if (run.status !== 'succeeded') await this.quota.reserveGeneration(tx, run, asset.kind as GenerationKind);
      }
      await tx.update(cAssets).set({ status: videoResume ? 'generating' : 'pending', meta: null,
        provenance: { ...p, ...(videoResume ? { pollStartedAt: new Date().toISOString() } : {}) }, updatedAt: new Date(),
      }).where(eq(cAssets.id, assetId));
      const sent = await dispatchGeneration(tx, queue, asset.kind === 'video' ? assetVideoJob : assetGenerateJob, assetId);
      if (!sent) throw new ServiceUnavailableException("生成服务暂时不可用,状态未改变,请稍后重试");
      return { ok: true };
    });
  }

  private async acceptAsset(input: typeof cAssets.$inferInsert, spec: JobSpec<{ assetId: string }>): Promise<AssetRow> {
    return (await this.acceptAssets([input], spec))[0]!;
  }

  /** 多个生成任务同一事务受理:任何一个预算不足或入队失败,整批回滚(ADR-054 同款) */
  private async acceptAssets(
    inputs: Array<typeof cAssets.$inferInsert>,
    spec: JobSpec<{ assetId: string }>,
    batchLabel = "",
    record?: (tx: AssetTx, rows: AssetRow[]) => Promise<void>,
  ): Promise<AssetRow[]> {
    try {
      return await db.transaction(async tx => {
        const out: AssetRow[] = [];
        for (const input of inputs) {
          const [asset] = await tx.insert(cAssets).values(input).returning();
          if (!asset) throw new Error('资产受理失败');
          const runs = await ensureGenerationExecutions(tx, asset);
          for (const run of runs) await reserveGeneration(tx, run, asset.kind as GenerationKind);
          const sent = await dispatchGeneration(tx, queue, spec, asset.id);
          if (!sent) throw new Error('queue.send returned null');
          out.push(asset);
        }
        if (record) await record(tx, out);
        return out;
      });
    } catch (error) {
      if (error instanceof BudgetError) throw new HttpException(`${batchLabel}${error.message}`, error.status);
      log.error('生成任务受理回滚', { error: error instanceof Error ? error.message : String(error) });
      throw new ServiceUnavailableException(`生成服务暂时不可用,${batchLabel || "任务未受理,"}请稍后重试`);
    }
  }

  /**
   * 对白配音(ADR-058):按已保存的分镜取台词,每行一个音频任务,整批同一事务受理。
   * 按台词 id 认是哪一句(ADR-080),溯源也记台词 id:别处在前面插一句、调了顺序,也不会配到另一句上。
   * 说话人是「旁白」用作品的旁白音色,否则按名字或标识找实体卡的音色;找不到音色的行整批拒绝并列出。
   */
  async generateVoices(user: AuthUser, projectId: string, shotId: string, lines: Array<{ beatId: string; lineId: string }>) {
    const project = (await db.select({ id: cProjects.id, narratorVoice: cProjects.narratorVoice }).from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1))[0];
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    const [row] = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId))).limit(1);
    if (!row) throw new NotFoundException("分镜不存在");
    const ws = parseWallShot(row);
    const cards = (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => { const p = EntityCard.safeParse(r.doc); return p.success ? [p.data] : []; });
    const voiceOf = new Map(cards.flatMap((c) => {
      const v = parseVoiceRef(c.audio?.voice) ? c.audio!.voice! : null;
      return v ? [[c.name, v], [c.id, v]] as const : [];
    }));
    const seen = new Set<string>();
    const problems: string[] = [];
    const plans: Array<typeof cAssets.$inferInsert> = [];
    for (const { beatId, lineId } of lines) {
      const k = `${beatId}#${lineId}`;
      if (seen.has(k)) throw new BadRequestException(`同一句重复出现:${k}`);
      seen.add(k);
      const beatIndex = ws.shot.beats.findIndex((b) => b.id === beatId);
      const dialogue = beatIndex >= 0 ? ws.shot.beats[beatIndex]!.dialogue : [];
      const lineIndex = dialogue.findIndex((l) => l.id === lineId);
      const line = dialogue[lineIndex];
      const label = `第 ${beatIndex + 1} 拍第 ${lineIndex + 1} 句`;
      if (!line) { problems.push(`${beatIndex < 0 ? `拍 ${beatId}` : `第 ${beatIndex + 1} 拍的台词 ${lineId}`}不存在(先保存分镜)`); continue; }
      const speaker = line.speaker.replace(/^@/, "").trim();
      const voice = speaker === "旁白" ? project.narratorVoice : voiceOf.get(speaker);
      if (!voice) { problems.push(speaker === "旁白" ? `${label}是旁白,作品还没设旁白音色` : `${label}的「${speaker}」还没设音色`); continue; }
      plans.push({ projectId, kind: "audio", status: "pending", createdBy: user.id,
        provenance: { skill: VOICE_SKILL, text: line.text, voice, speaker, shotId, beatId, lineId } });
    }
    if (problems.length) throw new BadRequestException(`整批未受理:${problems.join(";")}`);
    const rows = await this.acceptAssets(plans, assetGenerateJob, "整批未受理:");
    return {
      accepted: rows.map((r) => {
        const p = r.provenance as { beatId: string; lineId: string; text: string };
        return { beatId: p.beatId, lineId: p.lineId, text: p.text, assetId: r.id };
      }),
    };
  }

  /**
   * 译文配音(ADR-074 第 4 期):与对白配音同一技能、计费与路由,每句一个音频任务,整批同一事务受理。
   * 句子、说话人与音色由调用方(翻译)核对好;record 在同一事务里把配音记到译文上,受理失败一起回滚。
   */
  async acceptTranslationVoices(
    user: AuthUser,
    projectId: string,
    plans: Array<{ key: string; lang: string; text: string; voice: string; speaker: string }>,
    record: (tx: AssetTx, rows: AssetRow[]) => Promise<void>,
  ): Promise<AssetRow[]> {
    const inputs = plans.map((p) => ({
      projectId, kind: "audio" as const, status: "pending" as const, createdBy: user.id,
      provenance: { skill: VOICE_SKILL, text: p.text, voice: p.voice, speaker: p.speaker, lang: p.lang, l10nKey: p.key },
    }));
    return this.acceptAssets(inputs, assetGenerateJob, "整批未受理:", record);
  }

  /**
   * 回响配音(ADR-063 C7):按已保存的结局分镜取回响台词,每条一个音频任务,与对白配音同一条路由、计费与采纳流程。
   * 说话人是人物实体 slug,用它的音色;缺音色的整批拒绝并列出。
   */
  async generateEchoVoices(user: AuthUser, projectId: string, shotId: string, indexes: number[]) {
    await this.assertOwnedProject(user, projectId);
    const [row] = await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId))).limit(1);
    if (!row) throw new NotFoundException("分镜不存在");
    const ws = parseWallShot(row);
    const cards = (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => { const p = EntityCard.safeParse(r.doc); return p.success ? [p.data] : []; });
    const seen = new Set<number>();
    const problems: string[] = [];
    const plans: Array<typeof cAssets.$inferInsert> = [];
    for (const index of indexes) {
      if (seen.has(index)) throw new BadRequestException(`同一条回响重复出现:第 ${index + 1} 条`);
      seen.add(index);
      const echo = ws.shot.echoes?.[index];
      const label = `第 ${index + 1} 条回响`;
      if (!echo) { problems.push(`${label}不存在(先保存分镜)`); continue; }
      const card = cards.find((c) => c.id === echo.speaker);
      const voice = card && parseVoiceRef(card.audio?.voice) ? card.audio!.voice! : null;
      if (!voice) { problems.push(`${label}的「${card?.name ?? echo.speaker}」还没设音色`); continue; }
      plans.push({ projectId, kind: "audio", status: "pending", createdBy: user.id,
        provenance: { skill: VOICE_SKILL, text: echo.text, voice, speaker: card!.name, shotId, echo: index } });
    }
    if (problems.length) throw new BadRequestException(`整批未受理:${problems.join(";")}`);
    const rows = await this.acceptAssets(plans, assetGenerateJob, "整批未受理:");
    return {
      accepted: rows.map((r) => {
        const p = r.provenance as { echo: number; text: string };
        return { echo: p.echo, text: p.text, assetId: r.id };
      }),
    };
  }

  /**
   * 章节结算评语配音(ADR-064 E3):按已保存的章节取台词,与回响配音同一技能、计费与采纳流程。
   * 整批受理:评语不存在或说话人没设音色,整批拒绝。采纳后由创作端把 voice 写回评语、随章节保存。
   */
  async generateRecapVoices(user: AuthUser, projectId: string, chapterId: string, indexes: number[]) {
    await this.assertOwnedProject(user, projectId);
    const [proj] = await db.select({ chapters: cProjects.chapters }).from(cProjects).where(eq(cProjects.id, projectId)).limit(1);
    const chapter = (readChapters(proj?.chapters) ?? []).find((c) => c.id === chapterId);
    if (!chapter) throw new NotFoundException("章节不存在(先保存章节)");
    const cards = (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => { const p = EntityCard.safeParse(r.doc); return p.success ? [p.data] : []; });
    const seen = new Set<number>();
    const problems: string[] = [];
    const plans: Array<typeof cAssets.$inferInsert> = [];
    for (const index of indexes) {
      if (seen.has(index)) throw new BadRequestException(`同一条评语重复出现:第 ${index + 1} 条`);
      seen.add(index);
      const quote = chapter.recap?.quotes[index];
      const label = `第 ${index + 1} 条评语`;
      if (!quote) { problems.push(`${label}不存在(先保存章节)`); continue; }
      const card = cards.find((c) => c.id === quote.speaker);
      const voice = card && parseVoiceRef(card.audio?.voice) ? card.audio!.voice! : null;
      if (!voice) { problems.push(`${label}的「${card?.name ?? quote.speaker}」还没设音色`); continue; }
      plans.push({ projectId, kind: "audio", status: "pending", createdBy: user.id,
        provenance: { skill: VOICE_SKILL, text: quote.text, voice, speaker: card!.name, chapter: chapterId, quote: index } });
    }
    if (problems.length) throw new BadRequestException(`整批未受理:${problems.join(";")}`);
    const rows = await this.acceptAssets(plans, assetGenerateJob, "整批未受理:");
    return {
      accepted: rows.map((r) => {
        const p = r.provenance as { quote: number; text: string };
        return { quote: p.quote, text: p.text, assetId: r.id };
      }),
    };
  }

  /**
   * 剧情线画卷背景(ADR-063 C9):按作品画风与本线概要拼提示词,建一张图片任务(横版 2048×576 或竖版 576×2048)。
   * 生成完成后由创作端采纳并设为本线背景;不自动挂上,作者可以对比几次结果再选。
   */
  async generateBackdrop(user: AuthUser, projectId: string, slug: string, input: BackdropGenerateInput): Promise<BackdropGenerateResult> {
    await this.assertOwnedProject(user, projectId);
    const [project] = await db.select({ title: cProjects.title, synopsis: cProjects.synopsis, stylePrompt: cProjects.stylePrompt }).from(cProjects).where(eq(cProjects.id, projectId));
    const [line] = await db.select({ title: cStoryboardMaps.title, doc: cStoryboardMaps.doc }).from(cStoryboardMaps)
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, slug)));
    if (!project || !line) throw new NotFoundException("剧情流不存在(或不属于你)");
    const graph = Graph.safeParse(line.doc);
    const shotIds = graph.success ? lineShotOrder(graph.data) : [];
    const shots = shotIds.length ? await this.backdropShots(and(eq(cShots.projectId, projectId), inArray(cShots.slug, shotIds))!) : [];
    const codex = await this.backdropCodex(projectId);
    return this.createBackdropTask(user, projectId, input, {
      project,
      subject: { kind: "line", title: line.title },
      context: graph.success ? lineContext(graph.data, shots, codex) : { summaries: [], scenes: [] },
      provenance: { storyline: slug, storylineTitle: line.title },
    });
  }

  /**
   * 章节画卷背景(ADR-064 E7):同剧情线的取法,经过与地点换成归这一章的分镜(各条线合起来按阅读顺序)。
   * 章节须已保存;生成完成后由创作端采纳,随「保存章节」写进本章的 backdrop。
   */
  async generateChapterBackdrop(user: AuthUser, projectId: string, chapterId: string, input: BackdropGenerateInput): Promise<BackdropGenerateResult> {
    await this.assertOwnedProject(user, projectId);
    const [project] = await db.select({ title: cProjects.title, synopsis: cProjects.synopsis, stylePrompt: cProjects.stylePrompt, chapters: cProjects.chapters }).from(cProjects).where(eq(cProjects.id, projectId));
    const chapters = readChapters(project?.chapters) ?? [];
    const index = chapters.findIndex((c) => c.id === chapterId);
    const chapter = chapters[index];
    if (!project || !chapter) throw new NotFoundException("章节不存在(先保存章节)");
    const graphs = (await db.select({ doc: cStoryboardMaps.doc }).from(cStoryboardMaps).where(eq(cStoryboardMaps.projectId, projectId)).orderBy(cStoryboardMaps.storylineSlug))
      .flatMap((r) => { const g = Graph.safeParse(r.doc); return g.success ? [g.data] : []; });
    const shots = await this.backdropShots(and(eq(cShots.projectId, projectId), sql`${cShots.doc}->>'chapter' = ${chapterId}`)!);
    return this.createBackdropTask(user, projectId, input, {
      project,
      subject: { kind: "chapter", index, title: chapter.title, epigraph: chapter.epigraph },
      context: chapterContext(graphs, shots, await this.backdropCodex(projectId), chapterId),
      provenance: { chapter: chapterId, chapterTitle: chapter.title },
    });
  }

  private async backdropShots(where: SQL) {
    return (await db.select({ slug: cShots.slug, title: cShots.title, doc: cShots.doc }).from(cShots).where(where))
      .map((r) => parseWallShot(r).shot);
  }

  private async backdropCodex(projectId: string) {
    return (await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId)))
      .flatMap((r) => { const p = EntityCard.safeParse(r.doc); return p.success ? [p.data] : []; });
  }

  /** 拼好提示词建一张画卷背景图片任务;provenance 记画给谁(剧情线或章节)与横竖版,采纳时据此命名 */
  private async createBackdropTask(
    user: AuthUser,
    projectId: string,
    input: BackdropGenerateInput,
    target: {
      project: { title: string; synopsis: string | null; stylePrompt: string | null };
      subject: BackdropPromptInput["subject"];
      context: Pick<BackdropPromptInput, "summaries" | "scenes">;
      provenance: Record<string, string>;
    },
  ): Promise<BackdropGenerateResult> {
    const prompt = backdropPrompt({
      orientation: input.orientation,
      title: target.project.title,
      synopsis: target.project.synopsis,
      stylePrompt: target.project.stylePrompt,
      subject: target.subject,
      ...target.context,
      note: input.note,
    });
    const size = BACKDROP_SIZE[input.orientation];
    const row = await this.acceptAsset({
      projectId,
      kind: "image",
      status: "pending",
      createdBy: user.id,
      provenance: { prompt, skill: BACKDROP_SKILL, width: size.width, height: size.height, ...target.provenance, orientation: input.orientation },
    }, assetGenerateJob);
    return { assetId: row.id, prompt };
  }

  /** 音色试听(ADR-058):用一句固定台词合成,和配音同一条路由与计费 */
  async previewVoice(user: AuthUser, projectId: string, voice: string): Promise<{ id: string }> {
    await this.assertOwnedProject(user, projectId);
    if (!parseVoiceRef(voice)) throw new BadRequestException("音色 id 格式应为 minimax:<voice_id>");
    const row = await this.acceptAsset({ projectId, kind: "audio", status: "pending", createdBy: user.id,
      provenance: { skill: VOICE_SKILL, text: voicePreviewText(voice), voice, purpose: "preview" } }, assetGenerateJob);
    return { id: row.id };
  }

  /** 组图产物文件 key:`{storageKey(目录前缀)}/{slot}.{ext}`;旧单张任务的 storageKey 本身是完整文件 key */
  /** prompt 可缺:改编复制来的图组只有 slot / ext / storageKey(源快照不带原作者的提示词) */
  private itemsOf(provenance: unknown): { slot: string; prompt?: string; width?: number; height?: number; ext?: string; storageKey?: string; error?: string }[] {
    const items = (provenance as { items?: unknown } | null)?.items;
    return Array.isArray(items)
      ? (items as { slot: string; prompt?: string; width?: number; height?: number; ext?: string; storageKey?: string; error?: string }[])
      : [];
  }

  private itemUrl(storageKey: string, item: { slot: string; ext?: string; storageKey?: string }): string | null {
    return item.ext ? storage.publicUrl(item.storageKey ?? `${storageKey}/${item.slot}.${item.ext}`) : null;
  }

  /** 首图 URL:组图=第一槽位文件;旧单张=storageKey 本身 */
  private assetUrl(row: { status: string; storageKey: string | null; provenance: unknown }): string | null {
    if (row.status !== "ready" || !row.storageKey) return null;
    const items = this.itemsOf(row.provenance);
    if (items.length > 0) return this.itemUrl(row.storageKey, items[0]!);
    return storage.publicUrl(row.storageKey);
  }

  /** 资产行 → AssetInfo 契约形状(get 与按拍恢复共用) */
  private infoOf(row: AssetRow) {
    const items = this.itemsOf(row.provenance);
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      url: this.assetUrl(row),
      ...(items.length > 0
        ? {
            items: items.map((it) => ({
              slot: it.slot,
              // 改编复制来的图组没有 prompt:源快照不带原作者的提示词(P-109)
              prompt: it.prompt ?? "",
              url: row.status === "ready" && row.storageKey ? this.itemUrl(row.storageKey, it) : null,
              error: it.error ?? null,
            })),
          }
        : {}),
      provenance: row.provenance,
      meta: row.meta,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async get(user: AuthUser, projectId: string, assetId: string) {
    // join 归属校验;select({ a: cAssets }) 投影避免 join 结果嵌套
    const hit = (
      await db
        .select({ a: cAssets })
        .from(cAssets)
        .innerJoin(cProjects, eq(cAssets.projectId, cProjects.id))
        .where(
          and(
            eq(cAssets.id, assetId),
            eq(cAssets.projectId, projectId),
            eq(cProjects.ownerId, user.id),
          ),
        )
        .limit(1)
    )[0];
    const row = hit?.a;
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    return this.infoOf((await hydrateAssetFiles(db, [row]))[0]!);
  }

  /**
   * 排队位置与预计时间(整改计划阶段 4,queue-eta.ts):全平台同类任务按创建顺序排;
   * 常规耗时取最近 20 个完成任务的生成时长中位数:从 worker 首次领取算到最后一次执行更新(不含排队);
   * 2026-11 之前的执行没有领取时间,不参与统计。
   */
  private async queueEstimates(): Promise<Map<string, QueueEstimate>> {
    const active = await db
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, createdAt: cAssets.createdAt, startedAt: sql<string | null>`min(${cGenerationExecutions.startedAt})` })
      .from(cAssets)
      .leftJoin(cGenerationExecutions, eq(cGenerationExecutions.assetId, cAssets.id))
      .where(and(eq(cAssets.source, "ai"), inArray(cAssets.status, ["pending", "generating"])))
      .groupBy(cAssets.id);
    const kinds = [...new Set(active.map((a) => a.kind))];
    const serviceSec: Record<string, number | null> = {};
    for (const kind of kinds) {
      const recent = await db
        .select({ sec: sql<number>`extract(epoch from max(${cGenerationExecutions.updatedAt}) - min(${cGenerationExecutions.startedAt}))::float` })
        .from(cAssets)
        .innerJoin(cGenerationExecutions, eq(cGenerationExecutions.assetId, cAssets.id))
        .where(and(eq(cAssets.source, "ai"), eq(cAssets.kind, kind), eq(cAssets.status, "ready"), sql`${cGenerationExecutions.startedAt} is not null`))
        .groupBy(cAssets.id)
        .orderBy(desc(sql`max(${cGenerationExecutions.updatedAt})`))
        .limit(20);
      const m = median(recent.map((r) => Number(r.sec)).filter((s) => Number.isFinite(s) && s > 0));
      serviceSec[kind] = m === null ? null : Math.round(m);
    }
    const imageWorkers = Number(process.env.AGENT_IMAGE_TEAM_SIZE);
    return estimateQueue(
      active.map((a) => ({ ...a, status: a.status as "pending" | "generating", startedAt: a.startedAt ? new Date(a.startedAt) : null })),
      serviceSec,
      { image: Number.isInteger(imageWorkers) && imageWorkers > 0 ? imageWorkers : 2 },
      new Date(),
    );
  }

  /** 按拍查产物(provenance @> {shotId,beatId};新→旧):分镜弹层重开时恢复首帧/视频任务状态 */
  async listByBeat(user: AuthUser, projectId: string, shotId: string, beatId: string) {
    const owned = (
      await db.select({ id: cProjects.id }).from(cProjects).where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).limit(1)
    )[0];
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await db
      .select({ a: cAssets })
      .from(cAssets)
      .where(
        and(
          eq(cAssets.projectId, projectId),
          inArray(cAssets.kind, ["image", "video"]),
          sql`${cAssets.provenance} @> ${JSON.stringify({ shotId, beatId })}::jsonb`,
        ),
      )
      .orderBy(desc(cAssets.createdAt));
    const chosen = chooseFrame(rows.map((r) => r.a).filter((a) => a.kind === "image"));
    const head = rows.slice(0, 20).map((r) => r.a);
    if (chosen && !head.includes(chosen)) head.push(chosen);
    return { assets: (await hydrateAssetFiles(db, head)).map(r => this.infoOf(r)), chosenFrameId: chosen?.id ?? null };
  }

  /**
   * 任务队列(创作端 /create/tasks):统一视图 = AI 生成(c_assets) + 导出构建
   * (c_export_jobs)按 createdAt 归并。c_assets 单源(项目删除会级联删资产);
   * 项目名/实体名各一次批量查询补齐,避免逐条 N+1。
   */
  async listTasks(user: AuthUser, limit: number) {
    // 上传不是任务(无排队、无执行):只列 AI 生成,否则上传的 MP4 会显示成「生成 · 视频」
    const rows = await db
      .select()
      .from(cAssets)
      .where(and(eq(cAssets.createdBy, user.id), eq(cAssets.source, "ai")))
      .orderBy(desc(cAssets.createdAt))
      .limit(limit);

    const projectIds = [...new Set(rows.map((r) => r.projectId))];
    const titleOf = new Map<string, string>();
    const entityNameOf = new Map<string, string>(); // key: `${projectId}/${slug}`
    if (projectIds.length > 0) {
      const projects = await db
        .select({ id: cProjects.id, title: cProjects.title })
        .from(cProjects)
        .where(inArray(cProjects.id, projectIds));
      for (const p of projects) titleOf.set(p.id, p.title);
      const entities = await db
        .select({ projectId: cCodexEntities.projectId, slug: cCodexEntities.slug, name: cCodexEntities.name })
        .from(cCodexEntities)
        .where(inArray(cCodexEntities.projectId, projectIds));
      for (const e of entities) entityNameOf.set(`${e.projectId}/${e.slug}`, e.name);
    }

    const str = (v: unknown) => (typeof v === "string" ? v : null);
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    const assetTasks: AssetTask[] = (await hydrateAssetFiles(db, rows)).map((row) => {
        const p = (row.provenance ?? {}) as Record<string, unknown>;
        const entitySlug = str(p.entitySlug);
        const meta = (row.meta ?? {}) as Record<string, unknown>;
        const items = this.itemsOf(row.provenance);
        const ready = row.status === "ready" && row.storageKey != null;
        return {
          id: row.id,
          kind: row.kind,
          status: row.status,
          projectId: row.projectId,
          projectTitle: titleOf.get(row.projectId) ?? "",
          entityName: entitySlug ? (entityNameOf.get(`${row.projectId}/${entitySlug}`) ?? entitySlug) : null,
          // 拍级溯源(ADR-027 首帧/视频任务);video 任务取 durationSec
          shotId: str(p.shotId),
          beatId: str(p.beatId),
          durationSec: row.kind === "video" ? num(p.durationSec) : null,
          // 组任务槽位集合在 items 里(单槽任务也可从中取);旧单张读顶层 slot
          slot: items.length === 1 ? items[0]!.slot : (str(p.slot) ?? null),
          target: str(p.target) ?? null,
          prompt: str(p.prompt) ?? (items.length > 0 ? (items[0]?.prompt ?? null) : null),
          skill: str(p.skill),
          model: str(p.model),
          // 组任务各槽位尺寸不一,不展示单一尺寸
          width: items.length > 0 ? null : num(p.width),
          height: items.length > 0 ? null : num(p.height),
          url: this.assetUrl(row),
          // 已采纳判定来自显式状态,与物理文件路径无关
          adopted: ready && row.adopted,
          ...(items.length > 0
            ? {
                items: items.map((it) => ({
                  slot: it.slot,
                  prompt: it.prompt ?? "",
                  // 部分失败的任务:已成功槽位可预览产物,失败槽位带原因(重试只补失败的)
                  url: ready && it.ext ? this.itemUrl(row.storageKey!, it) : null,
                  error: it.error ?? null,
                })),
              }
            : {}),
          error: str(meta.error),
          requiresReconciliation: meta.requiresReconciliation === true,
          queue: null as QueueEstimate | null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        };
      });
    if (assetTasks.some((t) => t.status === "pending" || t.status === "generating")) {
      const eta = await this.queueEstimates();
      for (const t of assetTasks) t.queue = eta.get(t.id) ?? null;
    }

    // ---- 导出构建任务(c_export_jobs,归属=项目 owner;倒序 20 条) ----
    const exportRows = await db
      .select({ job: cExportJobs, projectTitle: cProjects.title })
      .from(cExportJobs)
      .innerJoin(cProjects, eq(cExportJobs.projectId, cProjects.id))
      .where(eq(cProjects.ownerId, user.id))
      .orderBy(desc(cExportJobs.createdAt))
      .limit(20);

    // ---- 统一投影归并(按 createdAt 新→旧,截 limit) ----
    const KIND_LABEL: Record<string, string> = { image: "图片生成", video: "视频生成", audio: "音频生成", other: "生成" };
    const STATUS_MAP: Record<string, "pending" | "running" | "done" | "failed"> = {
      pending: "pending",
      generating: "running",
      ready: "done",
      failed: "failed",
    };
    const items = [
      ...assetTasks.map((t): TaskQueueItem => {
        const title = `${KIND_LABEL[t.kind] ?? "生成"}${t.entityName ? ` · ${t.entityName}` : ""}`;
        const summary = (t.prompt ?? "").replace(/\s+/g, " ").slice(0, 60) || "—";
        return {
          id: t.id,
          kind: "asset" as const,
          status: STATUS_MAP[t.status] ?? "pending",
          title,
          summary,
          projectId: t.projectId,
          projectTitle: t.projectTitle,
          resultUrl: t.url,
          error: t.error,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
          assetTask: t,
          exportJob: null,
        };
      }),
      ...exportRows.map(({ job, projectTitle }): TaskQueueItem => {
        const exportJob = {
          id: job.id,
          projectId: job.projectId,
          version: job.version,
          target: job.target,
          status: job.status,
          storageKey: job.storageKey,
          downloadUrl: job.storageKey ? storage.publicUrl(job.storageKey) : null,
          fileCount: job.fileCount,
          totalBytes: job.totalBytes,
          error: job.error,
          createdAt: job.createdAt.toISOString(),
          updatedAt: job.updatedAt.toISOString(),
          projectTitle,
        };
        const mb = exportJob.totalBytes != null ? `${(exportJob.totalBytes / 1048576).toFixed(1)}MB` : null;
        const summary =
          exportJob.status === "done"
            ? `${exportJob.fileCount ?? 0} 个资产 · 下载 ${mb ?? "—"}`
            : exportJob.status === "failed"
              ? (job.error ?? "构建失败").slice(0, 60)
              : exportJob.status === "running"
                ? "flutter 构建中…"
                : "排队等待构建机…";
        return {
          id: job.id,
          kind: "export" as const,
          status: job.status,
          title: `Mac 应用导出 v${job.version}`,
          summary,
          projectId: job.projectId,
          projectTitle,
          resultUrl: exportJob.downloadUrl,
          error: job.error,
          createdAt: job.createdAt.toISOString(),
          updatedAt: job.updatedAt.toISOString(),
          assetTask: null,
          exportJob,
        };
      }),
    ]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, limit);

    return { items };
  }

  /** 采纳:tmp 复制到正式 key(迁移期保留旧 URL);组图整组转正+逐槽位回填,旧单张回填单槽(ADR-021/022)。
   *  同时物化 AI/{实体名} 系统目录并挂 folderId(ADR-025 资产库归类)。 */
  async adopt(user: AuthUser, projectId: string, assetId: string, variant?: string): Promise<{ ok: true; url: string }> {
    const hit = (
      await db
        .select({ a: cAssets })
        .from(cAssets)
        .innerJoin(cProjects, eq(cAssets.projectId, cProjects.id))
        .where(
          and(
            eq(cAssets.id, assetId),
            eq(cAssets.projectId, projectId),
            eq(cProjects.ownerId, user.id),
          ),
        )
        .limit(1)
    )[0];
    const row = hit?.a;
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    if (row.status !== "ready" || !row.storageKey) throw new NotFoundException("资产尚未生成完成");
    // 首帧挑选(整改计划 3.3):拍级首帧每次采纳都记 pickedAt,当前首帧以最后一次挑选为准
    const beatFrame = row.kind === "image" && typeof (row.provenance as { beatId?: unknown } | null)?.beatId === "string";
    const pickedMeta = () => ({ ...((row.meta ?? {}) as Record<string, unknown>), pickedAt: new Date().toISOString() });
    if (row.adopted && beatFrame) {
      const [picked] = await db.update(cAssets).set({ meta: pickedMeta(), updatedAt: new Date() }).where(eq(cAssets.id, assetId)).returning();
      return { ok: true, url: this.assetUrl((await hydrateAssetFiles(db, [picked!]))[0]!) ?? '' };
    }
    if (row.adopted && (row.provenance as { target?: unknown } | null)?.target !== "anchor") return { ok: true, url: this.assetUrl((await hydrateAssetFiles(db, [row]))[0]!) ?? '' };
    try { await ensureAssetFiles(db, storage, row); } catch (e) { log.warn("采纳文件校验失败", { assetId, error: String(e) }); throw new ConflictException("文件目录校验未通过,请核对缺失文件后再采纳"); }
    const entitySlug = (row.provenance as { entitySlug?: string } | null)?.entitySlug ?? null;
    const folder = await this.ensureAiFolder(projectId, entitySlug);
    const names = await this.entityNameMap([projectId]);
    const items = this.itemsOf(row.provenance);
    // 定妆照候选(ADR-056):采纳挑中的那一张写入 visual.anchor,不动图组槽位
    const anchorTarget = (row.provenance as { target?: unknown } | null)?.target === "anchor";
    const anchorVariant = anchorTarget ? (variant ?? items.find((i) => i.ext)?.slot) : undefined;
    if (anchorTarget && !items.some((i) => i.slot === anchorVariant && i.ext)) throw new BadRequestException("候选中没有这一张");
    const video = (row.provenance ?? {}) as { shotId?: string; beatId?: string };
    const videoName = video.beatId ? `视频·${video.shotId ?? '?'} 拍${video.beatId.replace(/^beat[-_]?/i, '')}` : '视频';
    // 画卷背景(ADR-063 C9、ADR-064 E7):素材库里按线名或章名与横竖版命名
    const backdrop = (row.provenance ?? {}) as { storylineTitle?: string; chapterTitle?: string; orientation?: string };
    const backdropName = backdrop.orientation ? `画卷背景·${backdrop.chapterTitle ?? backdrop.storylineTitle ?? ''}·${backdrop.orientation === 'portrait' ? '竖版' : '横版'}` : null;
    const adopted = await db.transaction(async tx => {
      await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, projectId)).for('update');
      const [current] = await tx.select().from(cAssets).where(eq(cAssets.id, assetId)).for('update');
      if (!current || current.status !== 'ready') throw new ConflictException('资产已改变,请刷新');
      const [updated] = await tx.update(cAssets).set({ adopted: true, folderId: folder.id, displayName: row.kind === 'video' ? videoName : entitySlug ? names.get(`${projectId}/${entitySlug}`) ?? entitySlug : backdropName, ...(beatFrame ? { meta: pickedMeta() } : {}), updatedAt: new Date() }).where(eq(cAssets.id, assetId)).returning();
      if ((!current.adopted || anchorTarget) && row.kind === 'image') {
        await this.backfillEntityVisual(tx, projectId, current.provenance, assetId, anchorTarget
          ? { anchorVariant }
          : { slots: items.length ? items.filter(i => i.ext).map(i => i.slot) : strSlotsOf(current.provenance) });
      }
      return updated!;
    });
    if (adopted.kind === 'video') schedulePosters([adopted.id]);
    return { ok: true, url: this.assetUrl((await hydrateAssetFiles(db, [adopted]))[0]!) ?? '' };
  }

  /**
   * 图组部分采纳(整改计划 2.1):放弃失败的槽位,只采纳成功的那几张。
   * 失败槽位的执行记录和费用核对状态原样保留(对账不受影响),只是不再计入整组状态;
   * 放弃后图组按剩余槽位重新同步为 ready,再走正常采纳回填。
   */
  async adoptPartial(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: true; url: string; dropped: string[] }> {
    await this.assertOwnedProject(user, projectId);
    const dropped = await db.transaction(async tx => {
      const [asset] = await tx.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).for('update');
      if (!asset) throw new NotFoundException("资产不存在(或不属于你)");
      if (asset.status !== 'failed') throw new BadRequestException("只有失败的图组可以部分采纳");
      const p = (asset.provenance ?? {}) as Record<string, unknown>;
      const items = this.itemsOf(p);
      if (items.length < 2) throw new BadRequestException("单张任务没有可部分采纳的内容,请重试或重新生成");
      const runs = keptRuns(p, await latestExecutions(tx, assetId));
      if (runs.some(r => ['queued', 'running', 'calling', 'submitted', 'materializing'].includes(r.status))) {
        throw new ConflictException("还有槽位在生成,请等它结束后再操作");
      }
      const ok = new Set(runs.filter(r => r.status === 'succeeded').map(r => r.slot));
      const keep = items.filter(i => ok.has(i.slot));
      if (keep.length === 0) throw new BadRequestException("这一组没有成功的图,无法采纳");
      const drop = items.filter(i => !ok.has(i.slot)).map(i => i.slot);
      await tx.update(cAssets).set({
        provenance: { ...p, items: keep, droppedSlots: [...(Array.isArray(p.droppedSlots) ? p.droppedSlots as string[] : []), ...drop] },
        updatedAt: new Date(),
      }).where(eq(cAssets.id, assetId));
      await syncGenerationAsset(tx, assetId);
      return drop;
    });
    const res = await this.adopt(user, projectId, assetId);
    return { ...res, dropped };
  }

  // ---------- 资产库(ADR-025) ----------

  /** 目录上下文:项目全部目录行 + 显示名解析(system 实体目录 = 实体当前名,删除后回落 slug) */
  private async folderContext(projectId: string) {
    const rows = await db.select().from(cAssetFolders).where(eq(cAssetFolders.projectId, projectId));
    const entityNames = await this.entityNameMap([projectId]);
    const byId = new Map(rows.map((f) => [f.id, f]));
    const displayOf = (f: FolderRow) =>
      f.kind === "system" && f.entitySlug
        ? (entityNames.get(`${projectId}/${f.entitySlug}`) ?? f.entitySlug)
        : f.name;
    return { rows, byId, displayOf };
  }

  /** 目录链显示名(自项目根到该目录,不含项目名;用于文件卡 path 前缀) */
  private chainNames(folderId: string | null, ctx: Awaited<ReturnType<AssetsService["folderContext"]>>): string[] {
    const names: string[] = [];
    let cur = folderId ? ctx.byId.get(folderId) : undefined;
    while (cur) {
      names.unshift(ctx.displayOf(cur));
      cur = cur.parentId ? ctx.byId.get(cur.parentId) : undefined;
    }
    return names;
  }

  /** 一行资产 → 库内文件卡(图组=每槽位一张;单张/上传=1 张)。variant=图组文件槽位(引用时写 AssetRef.variant) */
  private expandAssetFiles(
    rows: AssetRow[],
    ctx: Awaited<ReturnType<AssetsService["folderContext"]>>,
  ) {
    const out: Array<{
      assetId: string;
      variant: string | null;
      name: string;
      path: string;
      source: string;
      kind: string;
      url: string | null;
      size: number | null;
      createdAt: string;
    }> = [];
    for (const row of rows) {
      const dir = this.chainNames(row.folderId, ctx);
      const items = this.itemsOf(row.provenance).filter((it) => it.ext);
      if (items.length > 0 && row.storageKey) {
        for (const it of items) {
          const name = slotLabelOf(it.slot);
          out.push({
            assetId: row.id,
            variant: it.slot,
            name,
            path: [...dir, name].join("/"),
            source: row.source,
            kind: row.kind,
            url: this.itemUrl(row.storageKey, it),
            size: row.size,
            createdAt: row.createdAt.toISOString(),
          });
        }
      } else {
        const name = row.displayName ?? row.id;
        out.push({
          assetId: row.id,
          variant: null,
          name,
          path: [...dir, name].join("/"),
          source: row.source,
          kind: row.kind,
          url: row.storageKey ? storage.publicUrl(row.storageKey) : null,
          size: row.size,
          createdAt: row.createdAt.toISOString(),
        });
      }
    }
    return out;
  }

  /** 库内可见条件:有产物且已转正(tmp 残稿不进库,未采纳的在任务队列页) */
  private adoptedFilter(): SQL {
    return and(eq(cAssets.adopted, true), sql`${cAssets.storageKey} is not null`)!;
  }

  /** AI 子树目录(幂等 ensure):AI 根(system)+ 可选实体目录(name=slug 稳定键,显示名读时解析) */
  private async ensureAiFolder(projectId: string, entitySlug?: string | null): Promise<FolderRow> {
    const findRoot = () =>
      db
        .select()
        .from(cAssetFolders)
        .where(
          and(
            eq(cAssetFolders.projectId, projectId),
            isNull(cAssetFolders.parentId),
            eq(cAssetFolders.name, AI_FOLDER_NAME),
          ),
        )
        .limit(1);
    let root = (await findRoot())[0];
    if (!root) {
      try {
        root = (
          await db
            .insert(cAssetFolders)
            .values({ projectId, parentId: null, name: AI_FOLDER_NAME, kind: "system" })
            .returning()
        )[0]!;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        root = (await findRoot())[0]!;
      }
    }
    if (!entitySlug) return root;
    const findEntity = () =>
      db
        .select()
        .from(cAssetFolders)
        .where(
          and(
            eq(cAssetFolders.projectId, projectId),
            eq(cAssetFolders.parentId, root!.id),
            eq(cAssetFolders.name, entitySlug),
          ),
        )
        .limit(1);
    let folder = (await findEntity())[0];
    if (!folder) {
      try {
        folder = (
          await db
            .insert(cAssetFolders)
            .values({ projectId, parentId: root.id, name: entitySlug, kind: "system", entitySlug })
            .returning()
        )[0]!;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        folder = (await findEntity())[0]!;
      }
    }
    return folder;
  }

  /** 目录内容:面包屑 + 子目录 + 文件卡(folderId 缺省=项目根) */
  async library(user: AuthUser, projectId: string, folderId?: string) {
    const project = await this.assertOwnedProject(user, projectId);
    const ctx = await this.folderContext(projectId);
    const breadcrumb: Array<{ id: string | null; name: string }> = [{ id: null, name: project.title }];
    let currentId: string | null = null;
    if (folderId) {
      const folder = ctx.byId.get(folderId);
      if (!folder) throw new NotFoundException("目录不存在(或不属于你)");
      currentId = folderId;
      // 自当前目录向上走得到「当前 → … → 顶层」链,反转后接在项目根后面
      const chain: Array<{ id: string | null; name: string }> = [];
      let cur: FolderRow | undefined = folder;
      while (cur) {
        chain.push({ id: cur.id, name: ctx.displayOf(cur) });
        cur = cur.parentId ? ctx.byId.get(cur.parentId) : undefined;
      }
      breadcrumb.push(...chain.reverse());
    }
    const folders = ctx.rows
      .filter((f) => (f.parentId ?? null) === currentId)
      .sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name, "zh") : a.kind === "system" ? -1 : 1,
      )
      .map((f) => ({
        id: f.id,
        name: ctx.displayOf(f),
        kind: f.kind,
        entitySlug: f.entitySlug,
        createdAt: f.createdAt.toISOString(),
      }));
    const rows = await db
      .select()
      .from(cAssets)
      .where(
        and(
          eq(cAssets.projectId, projectId),
          this.adoptedFilter(),
          currentId ? eq(cAssets.folderId, currentId) : isNull(cAssets.folderId),
        ),
      )
      .orderBy(desc(cAssets.createdAt));
    return { breadcrumb, folders, files: this.expandAssetFiles(await hydrateAssetFiles(db, rows), ctx) };
  }

  /** 全项目可引用文件扁平列表(实体卡选图浮层) */
  async listFiles(user: AuthUser, projectId: string, kind: "image" | "video" | "audio" | "other") {
    await this.assertOwnedProject(user, projectId);
    const ctx = await this.folderContext(projectId);
    const rows = await db
      .select()
      .from(cAssets)
      .where(
        and(
          eq(cAssets.projectId, projectId),
          eq(cAssets.kind, kind),
          eq(cAssets.status, "ready"),
          this.adoptedFilter(),
        ),
      )
      .orderBy(desc(cAssets.createdAt));
    return { files: this.expandAssetFiles(await hydrateAssetFiles(db, rows), ctx) };
  }

  /** 新建用户目录:顶层保留名 AI;系统目录下不可建;深度 ≤ MAX_FOLDER_DEPTH */
  async createFolder(user: AuthUser, projectId: string, input: { name: string; parentId?: string }) {
    await this.assertOwnedProject(user, projectId);
    const name = input.name.trim();
    if (!name) throw new BadRequestException("目录名不能为空");
    let parentId: string | null = null;
    if (input.parentId) {
      const ctx = await this.folderContext(projectId);
      const parent = ctx.byId.get(input.parentId);
      if (!parent) throw new NotFoundException("父目录不存在(或不属于你)");
      if (parent.kind === "system") throw new BadRequestException("系统目录下不可创建目录");
      let depth = 1;
      let cur: FolderRow | undefined = parent;
      while (cur?.parentId) {
        depth++;
        cur = ctx.byId.get(cur.parentId);
      }
      if (depth + 1 > MAX_FOLDER_DEPTH) {
        throw new BadRequestException(`目录嵌套过深(最多 ${MAX_FOLDER_DEPTH} 层)`);
      }
      parentId = parent.id;
    } else if (name === AI_FOLDER_NAME) {
      throw new BadRequestException(`顶层目录名 "${AI_FOLDER_NAME}" 为系统保留`);
    }
    try {
      const [row] = await db
        .insert(cAssetFolders)
        .values({ projectId, parentId, name, kind: "user" })
        .returning();
      return {
        id: row!.id,
        name: row!.name,
        kind: row!.kind,
        entitySlug: null,
        createdAt: row!.createdAt.toISOString(),
      };
    } catch (err) {
      if (isUniqueViolation(err)) throw new BadRequestException("同名目录已存在");
      throw err;
    }
  }

  /** 删除空的用户目录(系统目录与非空目录拒绝) */
  async deleteFolder(user: AuthUser, projectId: string, folderId: string): Promise<{ ok: boolean }> {
    await this.assertOwnedProject(user, projectId);
    const row = (
      await db
        .select()
        .from(cAssetFolders)
        .where(and(eq(cAssetFolders.id, folderId), eq(cAssetFolders.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("目录不存在(或不属于你)");
    if (row.kind === "system") throw new ForbiddenException("系统目录(AI 子树)不可删除");
    const childFolder = (
      await db.select({ id: cAssetFolders.id }).from(cAssetFolders).where(eq(cAssetFolders.parentId, folderId)).limit(1)
    )[0];
    if (childFolder) throw new ConflictException("目录非空:还有子目录");
    const childAsset = (
      await db.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.folderId, folderId)).limit(1)
    )[0];
    if (childAsset) throw new ConflictException("目录非空:还有文件,请先删除文件");
    await db.delete(cAssetFolders).where(and(eq(cAssetFolders.id, folderId), eq(cAssetFolders.projectId, projectId)));
    return { ok: true };
  }

  /**
   * 上传(ADR-025 标准工作流,与存储后端解耦):校验白名单/大小 → 建 pending 行 → storage.put
   * → ready。物理 key 只含 assetId(不含用户输入);put 失败删行不留脏数据。
   */
  async upload(
    user: AuthUser,
    projectId: string,
    parts: Array<{ filename: string; mimetype: string; buffer: Buffer }>,
    folderId?: string,
  ) {
    await this.assertOwnedProject(user, projectId);
    if (parts.length === 0) throw new BadRequestException("没有收到文件");
    if (folderId) {
      const folder = (
        await db
          .select()
          .from(cAssetFolders)
          .where(and(eq(cAssetFolders.id, folderId), eq(cAssetFolders.projectId, projectId)))
          .limit(1)
      )[0];
      if (!folder) throw new NotFoundException("目标目录不存在(或不属于你)");
      if (folder.kind === "system") throw new BadRequestException("不能上传到系统目录");
    }
    const ctx = await this.folderContext(projectId);
    const saved: AssetRow[] = [];
    for (const part of parts) {
      const rule = UPLOAD_RULES[part.mimetype];
      if (!rule) {
        throw new BadRequestException(
          `不支持的文件类型:${part.mimetype || "未知"}(白名单:PNG/JPG/WebP/GIF 图片,H.264 编码的 MP4 视频,MP3/M4A/OGG 音频)`,
        );
      }
      if (part.buffer.length === 0) throw new BadRequestException(`文件 "${part.filename}" 为空`);
      if (part.buffer.length > rule.maxBytes) {
        throw new PayloadTooLargeException(
          `文件 "${part.filename}" 超过大小上限(${Math.round(rule.maxBytes / 1024 / 1024)}MB)`,
        );
      }
      if (rule.kind === "video" && !isH264Mp4(part.buffer)) {
        throw new BadRequestException(`视频 "${part.filename}" 不是 H.264 编码的 MP4,请导出为 H.264 后再上传`);
      }
      if (rule.kind === "audio" && !isAudioOf(rule.ext, part.buffer)) {
        throw new BadRequestException(`音频 "${part.filename}" 的内容与 ${rule.ext.toUpperCase()} 格式不符,请重新导出后再上传`);
      }
      const base = (part.filename.split(/[\\/]/).pop() ?? part.filename).replace(/\.[^.]+$/, "").trim();
      const displayName = base.slice(0, 120) || "未命名";
      const [row] = await db
        .insert(cAssets)
        .values({
          projectId,
          kind: rule.kind,
          status: "pending",
          source: "upload",
          displayName,
          size: part.buffer.length,
          mime: part.mimetype,
          folderId: folderId ?? null,
          provenance: { source: "upload", filename: part.filename },
          createdBy: user.id,
        })
        .returning();
      const assetId = row!.id;
      const key = `${projectId}/assets/${assetId}.${rule.ext}`;
      try {
        await storage.put(key, new Uint8Array(part.buffer), part.mimetype);
      } catch (err) {
        log.error(`上传落盘失败`, { assetId, err: err instanceof Error ? err.message : err });
        await db.delete(cAssets).where(eq(cAssets.id, assetId));
        throw new ServiceUnavailableException("文件保存失败,请重试");
      }
      const ready = await db.transaction(async tx => {
        const blob = await registerBlob(tx, { backend: row!.backend, storageKey: key, sha256: createHash('sha256').update(part.buffer).digest('hex'), size: part.buffer.length, mime: part.mimetype });
        await bindAssetFile(tx, assetId, '', blob.id);
        return (await tx.update(cAssets).set({ storageKey: key, status: 'ready', adopted: true, updatedAt: new Date() }).where(eq(cAssets.id, assetId)).returning())[0]!;
      });
      saved.push(ready!);
    }
    // 视频首帧图(ADR-070):后台补截,分镜缩略图随后就能用上
    schedulePosters(saved.filter((r) => r.kind === "video").map((r) => r.id));
    return { files: this.expandAssetFiles(await hydrateAssetFiles(db, saved), ctx) };
  }

  /**
   * 删除上传资产的逻辑记录(迁移期保留物理文件):AI 产物只读;被实体卡槽位/作品封面引用时 409(message 带引用清单)。
   */
  async deleteAsset(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: boolean }> {
    return db.transaction(async tx => {
      const [owned] = await tx.select({ id: cProjects.id }).from(cProjects).where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).for('update');
      if (!owned) throw new NotFoundException('作品不存在');
    const row = (
      await tx
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    if (row.source === "ai") throw new ForbiddenException("AI 生成资产不可删除");

    const refs: string[] = [];
    const entities = await tx.select().from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId));
    for (const e of entities) {
      const parsed = EntityCard.safeParse(e.doc);
      if (!parsed.success) continue;
      for (const s of parsed.data.visual.slots) {
        if (s.asset.assetId === assetId) refs.push(`实体「${e.name}」的槽位「${slotLabelOf(s.slot)}」`);
      }
      if (parsed.data.visual.anchor?.assetId === assetId) refs.push(`实体「${e.name}」的定妆照`);
    }
    const proj = (
      await tx
        .select({ cover: cProjects.coverAssetId, titleImage: cProjects.titleImageAssetId, styleRef: cProjects.styleRefAssetId, chapters: cProjects.chapters })
        .from(cProjects)
        .where(eq(cProjects.id, projectId))
        .limit(1)
    )[0];
    if (proj?.cover === assetId) refs.push("作品封面");
    if (proj?.titleImage === assetId) refs.push("作品标题图");
    if (proj?.styleRef === assetId) refs.push("画风参考图");
    // 章节(ADR-064):卷首图、画卷背景、评语配音
    for (const ch of readChapters(proj?.chapters) ?? []) {
      if (ch.cover?.assetId === assetId) refs.push(`章节「${ch.title}」的卷首图`);
      if (ch.backdrop?.landscape.assetId === assetId || ch.backdrop?.portrait?.assetId === assetId) refs.push(`章节「${ch.title}」的画卷背景`);
      if (ch.recap?.quotes.some((q) => q.voice?.asset.assetId === assetId)) refs.push(`章节「${ch.title}」的结算配音`);
    }
    // 画卷背景(ADR-063 C9)
    for (const line of await tx.select({ title: cStoryboardMaps.title, backdrop: cStoryboardMaps.backdrop }).from(cStoryboardMaps).where(eq(cStoryboardMaps.projectId, projectId))) {
      if (line.backdrop?.landscape.assetId === assetId || line.backdrop?.portrait?.assetId === assetId) refs.push(`剧情线「${line.title}」的画卷背景`);
    }
    if (refs.length > 0) throw new ConflictException(`资产仍被引用:${refs.join(";")}`);

    // ADR-042/W1:共享文件和历史快照尚无完整引用表,只删逻辑记录。
    // W5 回填/校验和备份演练完成前禁止物理清理(包括 tmp 旧地址)。
    await tx.delete(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)));
    return { ok: true };
    });
  }


  /**
   * 回填实体卡视觉槽位:同 slot 覆盖旧引用(旧资产留在 assets 表,tmp 残稿走生命周期过期),
   * 其他槽位不动;坏 doc / 实体已删只跳过回填,不阻塞采纳本身。组图=一行资产挂 N 槽(AssetRef 同 assetId)。
   */
  /**
   * 采纳回填(按目标,ADR-056):slots=图组槽位写进 visual.slots;anchorVariant=定妆照候选中挑中的那一张写进 visual.anchor。
   * 槽位与定妆照共用这一套读卡、改卡、乐观锁写回的逻辑。
   */
  private async backfillEntityVisual(
    tx: JobTransaction,
    projectId: string,
    provenance: unknown,
    assetId: string,
    target: { slots?: string[]; anchorVariant?: string },
  ): Promise<void> {
    const slots = target.slots ?? [];
    if (slots.length === 0 && !target.anchorVariant) return;
    const entitySlug = ((provenance ?? {}) as { entitySlug?: string }).entitySlug;
    if (!entitySlug) return;
    const row = (
      await tx
        .select()
        .from(cCodexEntities)
        .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, entitySlug)))
        .limit(1)
    )[0];
    if (!row) return;
    const parsed = EntityCard.safeParse(row.doc);
    if (!parsed.success) return;
    const card = parsed.data;
    if (slots.length) {
      card.visual.slots = [
        ...card.visual.slots.filter((s) => !slots.includes(s.slot)),
        ...slots.map((slot) => ({ slot, asset: { assetId } })),
      ];
    }
    if (target.anchorVariant) card.visual.anchor = { assetId, variant: target.anchorVariant };
    await tx.update(cCodexEntities).set({ doc: card, revision: sql`${cCodexEntities.revision} + 1`, updatedAt: new Date() }).where(and(eq(cCodexEntities.id, row.id), eq(cCodexEntities.revision, row.revision)));
  }

}

@Controller("creator/projects")
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post(":id/assets/generate")
  generate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GenerateAssetSchema)) input: {
      kind: "image";
      prompt: string;
      skill: string;
      width?: number;
      height?: number;
      entitySlug?: string;
      slot?: string;
    } & { shotId?: string; beatId?: string; durationSec?: number; referenceAssetId?: string; referenceVariant?: string },
  ) {
    return this.assets.generate(user, id, input);
  }

  /** 发起视频生成(ADR-027/029):首帧 I2V 或主体参考 S2V(两者至少其一),建 kind=video 任务入队 */
  @Post(":id/assets/video")
  generateVideo(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GenerateVideoSchema)) input: GenerateVideoInput,
  ) {
    return this.assets.generateVideo(user, id, input);
  }

  /** 对白配音(ADR-058):按已保存的分镜逐句建音频任务,整批受理 */
  @Post(":id/shots/:shotId/voices")
  generateVoices(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("shotId") shotId: string,
    @Body(new ZodValidationPipe(VoiceBatchSchema)) input: VoiceBatchInput,
  ) {
    return this.assets.generateVoices(user, id, shotId, input.lines);
  }

  /** 回响配音(ADR-063 C7) */
  @Post(":id/shots/:shotId/echo-voices")
  generateEchoVoices(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("shotId") shotId: string,
    @Body(new ZodValidationPipe(EchoVoiceBatchSchema)) input: EchoVoiceBatchInput,
  ) {
    return this.assets.generateEchoVoices(user, id, shotId, input.echoes);
  }

  /** 章节结算评语配音(ADR-064 E3) */
  @Post(":id/chapters/:chapterId/recap-voices")
  generateRecapVoices(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("chapterId") chapterId: string,
    @Body(new ZodValidationPipe(RecapVoiceBatchSchema)) input: RecapVoiceBatchInput,
  ) {
    return this.assets.generateRecapVoices(user, id, chapterId, input.quotes);
  }

  /** 章节画卷背景(ADR-064 E7) */
  @Post(":id/chapters/:chapterId/backdrop")
  generateChapterBackdrop(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("chapterId") chapterId: string,
    @Body(new ZodValidationPipe(BackdropGenerateSchema)) input: BackdropGenerateInput,
  ) {
    return this.assets.generateChapterBackdrop(user, id, chapterId, input);
  }

  /** 剧情线画卷背景(ADR-063 C9) */
  @Post(":id/storylines/:slug/backdrop")
  generateBackdrop(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(BackdropGenerateSchema)) input: BackdropGenerateInput,
  ) {
    return this.assets.generateBackdrop(user, id, slug, input);
  }

  /** 音色试听(ADR-058) */
  @Post(":id/voice-preview")
  previewVoice(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(VoicePreviewSchema)) input: { voice: string },
  ) {
    return this.assets.previewVoice(user, id, input.voice);
  }

  @Post(":id/assets/imageset")
  generateImageset(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({
          entitySlug: z.string().min(1).max(64),
          slots: z.array(z.string().min(1).max(32)).min(1).max(10).optional(),
          target: z.literal("anchor").optional(),
        }),
      ),
    )
    input: { entitySlug: string; slots?: string[]; target?: "anchor" },
  ) {
    return this.assets.generateImageset(user, id, input);
  }

  @Get(":id/assets/library")
  library(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(new ZodValidationPipe(z.object({ folderId: z.string().uuid().optional() })))
    query: { folderId?: string },
  ) {
    return this.assets.library(user, id, query.folderId);
  }

  @Get(":id/assets/files")
  files(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(
      new ZodValidationPipe(
        z.object({ kind: z.enum(["image", "video", "audio", "other"]).default("image") }),
      ),
    )
    query: { kind: "image" | "video" | "audio" | "other" },
  ) {
    return this.assets.listFiles(user, id, query.kind);
  }

  @Post(":id/assets/folders")
  createFolder(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({ name: z.string().trim().min(1).max(40), parentId: z.string().uuid().optional() }),
      ),
    )
    input: { name: string; parentId?: string },
  ) {
    return this.assets.createFolder(user, id, input);
  }

  @Delete(":id/assets/folders/:folderId")
  deleteFolder(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("folderId", new ZodValidationPipe(z.uuid())) folderId: string,
  ) {
    return this.assets.deleteFolder(user, id, folderId);
  }

  /** multipart 上传:控制器只做流→buffer 收集,校验/入库全在 service(标准工作流) */
  @Post(":id/assets/upload")
  async upload(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(new ZodValidationPipe(z.object({ folderId: z.string().uuid().optional() })))
    query: { folderId?: string },
    @Req() req: FastifyRequest,
  ) {
    const parts: Array<{ filename: string; mimetype: string; buffer: Buffer }> = [];
    for await (const part of req.files()) {
      const buffer = await part.toBuffer();
      if (part.file.truncated) {
        throw new PayloadTooLargeException(`文件 "${part.filename}" 超过大小上限(${Math.round(UPLOAD_SIZE_LIMIT / 1024 / 1024)}MB)`);
      }
      parts.push({ filename: part.filename, mimetype: part.mimetype, buffer });
    }
    return this.assets.upload(user, id, parts, query.folderId);
  }

  @Delete(":id/assets/:assetId")
  deleteAsset(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.deleteAsset(user, id, assetId);
  }

  @Get(":id/assets/:assetId")
  get(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.get(user, id, assetId);
  }

  /** 按拍查产物(分镜弹层恢复):GET /beat-assets?shotId=&beatId= */
  @Get(":id/beat-assets")
  listByBeat(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(new ZodValidationPipe(z.object({ shotId: z.string().min(1).max(64), beatId: z.string().min(1).max(64) })))
    query: { shotId: string; beatId: string },
  ) {
    return this.assets.listByBeat(user, id, query.shotId, query.beatId);
  }

  /** 首帧墙(整改计划 1.2) */
  @Get(":id/frame-wall")
  frameWall(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ) {
    return this.assets.frameWall(user, id);
  }

  /** 批量受理首帧/视频(ADR-054) */
  @Post(":id/assets/batch")
  generateBatch(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(AssetBatchSchema)) input: AssetBatchInput,
  ) {
    return this.assets.generateBatch(user, id, input);
  }

  /** 图组部分采纳:放弃失败槽位,只采纳成功的(整改计划 2.1) */
  @HttpCode(200)
  @Post(":id/assets/:assetId/adopt-partial")
  adoptPartial(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.adoptPartial(user, id, assetId);
  }

  @HttpCode(200)
  @Post(":id/assets/:assetId/adopt")
  adopt(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
    @Body(new ZodValidationPipe(z.object({ variant: z.string().min(1).max(32).optional() }).optional())) input?: { variant?: string },
  ) {
    return this.assets.adopt(user, id, assetId, input?.variant);
  }

  @HttpCode(200)
  @Post(":id/assets/:assetId/retry")
  retry(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.retry(user, id, assetId);
  }
}

/** 任务队列(跨项目):/api/creator/tasks——本用户视角的 agent 任务全量 */
@Controller("creator/tasks")
export class AssetTasksController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) })))
    query: { limit: number },
  ) {
    return this.assets.listTasks(user, query.limit);
  }
}
