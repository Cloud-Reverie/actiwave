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
import { z } from "zod";
import { eq, and, desc, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { cAssetFolders, cAssets, cCodexEntities, cExportJobs, cProjects } from "@actiwave/db";
import type { AssetTask, TaskQueueItem } from "@actiwave/api";
import { EntityCard, VISUAL_SLOT_TEMPLATES } from "@actiwave/dsl";
import { assetGenerateJob, assetVideoJob } from "@actiwave/queue";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { queue } from "../../infra/queue";
import { storage } from "../../infra/storage";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { QuotaService } from "../llm/quota.service";
import { IMAGESET_SKILL_OF_TYPE, SKILLS, renderTemplate, tidyPrompt } from "../llm/skills";

type AssetRow = typeof cAssets.$inferSelect;
type FolderRow = typeof cAssetFolders.$inferSelect;

/** 上传白名单单源(MVP 仅图片;扩展音视频在此加行,契约 extraErrors 文案同步) */
const UPLOAD_RULES: Record<string, { ext: string; maxBytes: number }> = {
  "image/png": { ext: "png", maxBytes: 10 * 1024 * 1024 },
  "image/jpeg": { ext: "jpg", maxBytes: 10 * 1024 * 1024 },
  "image/webp": { ext: "webp", maxBytes: 10 * 1024 * 1024 },
  "image/gif": { ext: "gif", maxBytes: 10 * 1024 * 1024 },
};

/** AI 子树根目录名(项目顶层保留名,用户目录不可占用) */
const AI_FOLDER_NAME = "AI";
const MAX_FOLDER_DEPTH = 5;

const GenerateAssetSchema = z.object({
  kind: z.literal("image"),
  prompt: z.string().min(1).max(2000),
  /** 生成 skill(路由键),缺省实体卡立绘 */
  skill: z.string().max(100).default("image.entity"),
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
});

/** 视频生成(ADR-027):prompt 上限是渠道约束(MiniMax ≤2000),超长先压缩再生成 */
const GenerateVideoSchema = z.object({
  prompt: z.string().min(1).max(2000),
  /** I2V 模式必填;S2V 主体参考模式可省(与 subjectRefAssetId 至少其一,service 校验) */
  firstFrameAssetId: z.string().uuid().optional(),
  /** 人物主体参考资产(ADR-029:S2V-01 锁人脸) */
  subjectRefAssetId: z.string().uuid().optional(),
  skill: z.string().max(100).default("video.beat"),
  durationSec: z.union([z.literal(6), z.literal(10)]).default(6),
  shotId: z.string().min(1).max(64).optional(),
  beatId: z.string().min(1).max(64).optional(),
});

/** 槽位 → 构图尺寸(全身竖图/定场横图,其余方形) */
function imagesetSizeOf(slot: string): { width: number; height: number } {
  if (slot.startsWith("full_")) return { width: 1024, height: 1536 };
  if (slot === "establishing") return { width: 1536, height: 1024 };
  return { width: 1024, height: 1024 };
}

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

const EXT_CONTENT_TYPE: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  // 导出产物(ADR-034):Mac 应用 zip 经 /api/files 直出
  ".zip": "application/zip",
};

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
    input: { entitySlug: string; slots?: string[] },
  ): Promise<{ id: string; slots: string[] }> {
    // 成本闸门(ADR-041):入队前判额度(图/视频按次计费,超限 403/503)
    await this.quota.assertAllowed(user.id);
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

    const template = VISUAL_SLOT_TEMPLATES[card.type];
    const hintOf = new Map(template.map((t) => [t.slot, t.compositionHint]));
    const slots = input.slots?.length ? input.slots : template.map((t) => t.slot);
    for (const s of slots) {
      if (!hintOf.has(s)) throw new BadRequestException(`槽位 "${s}" 不在 ${card.type} 类型的默认槽位集内`);
    }

    // 尾部标点/空白剥掉:模板占位后自带句读,叠加会出「。。」
    const tail = (s: string) => s.replace(/[。，,.、;；!！?？\s]+$/u, "");
    const vars = {
      name: card.name,
      profile: tail(card.profile.trim().slice(0, 300)),
      visualPrompt: tail(card.visual.prompt.trim().slice(0, 500)),
      // 画风从项目继承(ADR-022:skill 不写死画风);空串由 skill variables 兜底
      stylePrompt: tail(project.stylePrompt.trim()),
    };
    const [row] = await db
      .insert(cAssets)
      .values({
        projectId,
        kind: "image",
        status: "pending",
        provenance: {
          skill: skillKey,
          entitySlug: input.entitySlug,
          items: slots.map((slot) => ({
            slot,
            // tidyPrompt:空 visualPrompt/profile 的实体卡会渲染出「。。 ,」类连续句读,污染图片 prompt
            prompt: tidyPrompt(renderTemplate(userTemplate, { ...vars, compositionHint: hintOf.get(slot)! })),
            ...imagesetSizeOf(slot),
          })),
        },
        createdBy: user.id,
      })
      .returning();
    const assetId = row!.id;
    try {
      const jobId = await queue.send(assetGenerateJob, { assetId });
      if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
    } catch (err) {
      log.error(`imageset 入队失败`, { assetId, err: err instanceof Error ? err.message : err });
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
    }
    return { id: assetId, slots };
  }

  /** 发起视频生成(ADR-027/029):首帧 I2V 或主体参考 S2V(两者至少其一),建 kind=video 任务,agent 两段式执行 */
  async generateVideo(
    user: AuthUser,

    projectId: string,
    input: { prompt: string; firstFrameAssetId?: string; subjectRefAssetId?: string; skill: string; durationSec: 6 | 10; shotId?: string; beatId?: string },
  ): Promise<{ id: string; status: string }> {
    // 成本闸门(ADR-041):入队前判额度(图/视频按次计费,超限 403/503)
    await this.quota.assertAllowed(user.id);
    await this.assertOwnedProject(user, projectId);
    if (!input.firstFrameAssetId && !input.subjectRefAssetId) {
      throw new BadRequestException("首帧与人物主体参考至少传其一");
    }
    const frame = input.firstFrameAssetId
      ? await this.assertUsableImage(projectId, input.firstFrameAssetId, "首帧资产")
      : null;
    const subjectRef = input.subjectRefAssetId
      ? await this.assertUsableImage(projectId, input.subjectRefAssetId, "人物主体参考图")
      : null;
    const [row] = await db
      .insert(cAssets)
      .values({
        projectId,
        kind: "video",
        status: "pending",
        provenance: {
          prompt: input.prompt,
          skill: input.skill,
          durationSec: input.durationSec,
          firstFrameAssetId: frame?.id,
          subjectRefAssetId: subjectRef?.id,
          shotId: input.shotId,
          beatId: input.beatId,
        },
        createdBy: user.id,
      })
      .returning();
    const assetId = row!.id;
    try {
      const jobId = await queue.send(assetVideoJob, { assetId });
      if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
    } catch (err) {
      log.error(`视频任务入队失败`, { assetId, err: err instanceof Error ? err.message : err });
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
    }
    return { id: assetId, status: "pending" };
  }

  /** 可用图资产校验(视频首帧/人物参考共用):ready 单图任务、已采纳图组(tmp 残稿不行)、上传图片 */
  private async assertUsableImage(projectId: string, assetId: string, label: string) {
    const row = (
      await db.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).limit(1)
    )[0];
    if (!row) throw new NotFoundException(`${label}不存在(或不属于你)`);
    let key: string | null = null;
    if (row.kind === "image" && row.storageKey) {
      if (row.status === "ready" && this.itemsOf(row.provenance).length === 0) key = row.storageKey;
      else if (!row.storageKey.includes("/tmp/")) key = row.storageKey;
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
    },
  ): Promise<{ id: string; status: string }> {
    // 成本闸门(ADR-041):入队前判额度(图/视频按次计费,超限 403/503)
    await this.quota.assertAllowed(user.id);
    await this.assertOwnedProject(user, projectId);
    if (input.referenceAssetId) {
      await this.assertUsableImage(projectId, input.referenceAssetId, "人物参考图");
    }
    const [row] = await db
      .insert(cAssets)
      .values({
        projectId,
        kind: input.kind,
        status: "pending",
        // agent 从 provenance 读全部生成参数(DB 单源,job 只带 assetId);
        // entitySlug/slot 是采纳时的回填目标,生成本身不消费
        provenance: {
          prompt: input.prompt,
          skill: input.skill,
          width: input.width,
          height: input.height,
          entitySlug: input.entitySlug,
          slot: input.slot,
          shotId: input.shotId,
          beatId: input.beatId,
          durationSec: input.durationSec,
          referenceAssetId: input.referenceAssetId,
        },
        createdBy: user.id,
      })
      .returning();
    const assetId = row!.id;
    try {
      // send 到未声明的队列会静默返回 null(P-32):ensure 已在启动时声明,这里判空兜底
      const jobId = await queue.send(assetGenerateJob, { assetId });
      if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
    } catch (err) {
      // 入队失败:资产直接标 failed(不悬在 pending),用户重试即可
      log.error(`入队失败`, { assetId, err: err instanceof Error ? err.message : err });
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
    }
    return { id: assetId, status: "pending" };
  }

  /**
   * 重试失败任务:置回 pending 再入队。图组任务的 provenance.items 保留着已成功槽位的 ext,
   * agent 只补缺 ext 的槽位(按槽位失败语义,ADR-022);单张任务整体重生成。
   * 视频任务(ADR-027):provenance.vendorTaskId 已在渠道侧的,重试只续传轮询(不重提交,防重复扣费);
   * 且对「generating 但轮询 job 丢失」的在途任务允许手动续传(status 保持 generating)。
   */
  async retry(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: boolean }> {
    // 成本闸门(ADR-041):入队前判额度(图/视频按次计费,超限 403/503)
    await this.quota.assertAllowed(user.id);
    const row = (
      await db
        .select({ id: cAssets.id, status: cAssets.status, kind: cAssets.kind, provenance: cAssets.provenance })
        .from(cAssets)
        .innerJoin(cProjects, eq(cAssets.projectId, cProjects.id))
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId), eq(cProjects.ownerId, user.id)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    const isVideo = row.kind === "video";
    const hasVendorTask = Boolean((row.provenance as { vendorTaskId?: string } | null)?.vendorTaskId);
    if (row.status !== "failed") {
      // 视频在途任务的轮询 job 丢失(进程被杀/agent 重启瞬间)时手动续传;其余状态不允
      if (isVideo && hasVendorTask && row.status === "generating") {
        const jobId = await queue.send(assetVideoJob, { assetId });
        if (!jobId) throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
        return { ok: true };
      }
      throw new BadRequestException("仅失败的任务可重试");
    }
    if (isVideo) {
      // 提交即失败(未建渠道任务)→ 回到 pending 走完整 submit;已建渠道任务→ 保持 generating 只续轮询
      // (置回 pending 会被 worker 重新 submit,渠道侧重复扣费)
      await db
        .update(cAssets)
        .set({ status: hasVendorTask ? "generating" : "pending", meta: null, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      try {
        const jobId = await queue.send(assetVideoJob, { assetId });
        if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
      } catch (err) {
        log.error(`视频重试入队失败`, { assetId, err: err instanceof Error ? err.message : err });
        await db
          .update(cAssets)
          .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
          .where(eq(cAssets.id, assetId));
        throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
      }
      return { ok: true };
    }
    await db.update(cAssets).set({ status: "pending", meta: null, updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const jobId = await queue.send(assetGenerateJob, { assetId });
      if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
    } catch (err) {
      log.error(`重试入队失败`, { assetId, err: err instanceof Error ? err.message : err });
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
    }
    return { ok: true };
  }

  /** 组图产物文件 key:`{storageKey(目录前缀)}/{slot}.{ext}`;旧单张任务的 storageKey 本身是完整文件 key */
  private itemsOf(provenance: unknown): { slot: string; prompt: string; width?: number; height?: number; ext?: string; error?: string }[] {
    const items = (provenance as { items?: unknown } | null)?.items;
    return Array.isArray(items)
      ? (items as { slot: string; prompt: string; width?: number; height?: number; ext?: string; error?: string }[])
      : [];
  }

  private itemUrl(storageKey: string, item: { slot: string; ext?: string }): string | null {
    return item.ext ? storage.publicUrl(`${storageKey}/${item.slot}.${item.ext}`) : null;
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
              prompt: it.prompt,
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
    return this.infoOf(row);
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
      .orderBy(desc(cAssets.createdAt))
      .limit(20);
    return { assets: rows.map((r) => this.infoOf(r.a)) };
  }

  /**
   * 任务队列(创作端 /create/tasks):统一视图 = AI 生成(c_assets) + 导出构建
   * (c_export_jobs)按 createdAt 归并。c_assets 单源(项目删除会级联删资产);
   * 项目名/实体名各一次批量查询补齐,避免逐条 N+1。
   */
  async listTasks(user: AuthUser, limit: number) {
    const rows = await db
      .select()
      .from(cAssets)
      .where(eq(cAssets.createdBy, user.id))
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
    const assetTasks: AssetTask[] = rows.map((row) => {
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
          prompt: str(p.prompt) ?? (items.length > 0 ? (items[0]?.prompt ?? null) : null),
          skill: str(p.skill),
          model: str(p.model),
          // 组任务各槽位尺寸不一,不展示单一尺寸
          width: items.length > 0 ? null : num(p.width),
          height: items.length > 0 ? null : num(p.height),
          url: this.assetUrl(row),
          // 已采纳判定:产物脱离 tmp(转正到 /assets/ 或上传直达);任务队列据此展示按钮状态
          adopted: ready && !row.storageKey!.includes("/tmp/"),
          ...(items.length > 0
            ? {
                items: items.map((it) => ({
                  slot: it.slot,
                  prompt: it.prompt,
                  // 部分失败的任务:已成功槽位可预览产物,失败槽位带原因(重试只补失败的)
                  url: ready && it.ext ? this.itemUrl(row.storageKey!, it) : null,
                  error: it.error ?? null,
                })),
              }
            : {}),
          error: str(meta.error),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        };
      });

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

  /** 采纳:tmp → 正式 key(脱离生命周期过期);组图整组转正+逐槽位回填,旧单张回填单槽(ADR-021/022)。
   *  同时物化 AI/{实体名} 系统目录并挂 folderId(ADR-025 资产库归类)。 */
  async adopt(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: true; url: string }> {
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
    // 幂等重放:已转正(不在 tmp)直接返回现址,不重复 move
    if (!row.storageKey.includes("/tmp/")) return { ok: true, url: this.assetUrl(row) ?? "" };
    const items = this.itemsOf(row.provenance);
    const finalKey = row.storageKey.replace("/tmp/", "/assets/");
    // AI 子树目录(幂等 ensure):有 entitySlug → AI/{实体},否则 AI 根
    const entitySlug = (row.provenance as { entitySlug?: string } | null)?.entitySlug ?? null;
    const folder = await this.ensureAiFolder(projectId, entitySlug);
    const entityNames = await this.entityNameMap([projectId]);
    const displayName = entitySlug ? (entityNames.get(`${projectId}/${entitySlug}`) ?? entitySlug) : null;
    if (row.kind === "video") {
      // 视频(ADR-027):单文件转正,无槽位回填;显示名按拍号,落 AI 根
      const prov = (row.provenance ?? {}) as { shotId?: string; beatId?: string };
      const label = prov.beatId ? `视频·${prov.shotId ?? "?"} 拍${String(prov.beatId).replace(/^beat[-_]?/i, "")}` : "视频";
      await storage.move(row.storageKey, finalKey);
      await db
        .update(cAssets)
        .set({ storageKey: finalKey, folderId: folder.id, displayName: label, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      return { ok: true, url: storage.publicUrl(finalKey) };
    }
    if (items.length > 0) {
      // 组图:逐文件转正,storageKey 保持目录前缀语义
      for (const it of items) {
        if (it.ext) await storage.move(`${row.storageKey}/${it.slot}.${it.ext}`, `${finalKey}/${it.slot}.${it.ext}`);
      }
      await db
        .update(cAssets)
        .set({ storageKey: finalKey, folderId: folder.id, displayName, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      await this.backfillVisualSlots(projectId, row.provenance, assetId, items.map((it) => it.slot));
      const first = items.find((it) => it.ext);
      return { ok: true, url: first ? (this.itemUrl(finalKey, first) ?? "") : "" };
    }
    await storage.move(row.storageKey, finalKey);
    await db
      .update(cAssets)
      .set({ storageKey: finalKey, folderId: folder.id, displayName, updatedAt: new Date() })
      .where(eq(cAssets.id, assetId));
    await this.backfillVisualSlots(projectId, row.provenance, assetId, strSlotsOf(row.provenance));
    return { ok: true, url: storage.publicUrl(finalKey) };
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
    return sql`${cAssets.storageKey} is not null and ${cAssets.storageKey} not like '%/tmp/%'`;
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
    return { breadcrumb, folders, files: this.expandAssetFiles(rows, ctx) };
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
    return { files: this.expandAssetFiles(rows, ctx) };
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
          `不支持的文件类型:${part.mimetype || "未知"}(白名单:PNG/JPG/WebP/GIF)`,
        );
      }
      if (part.buffer.length === 0) throw new BadRequestException(`文件 "${part.filename}" 为空`);
      if (part.buffer.length > rule.maxBytes) {
        throw new PayloadTooLargeException(
          `文件 "${part.filename}" 超过大小上限(${Math.round(rule.maxBytes / 1024 / 1024)}MB)`,
        );
      }
      const base = (part.filename.split(/[\\/]/).pop() ?? part.filename).replace(/\.[^.]+$/, "").trim();
      const displayName = base.slice(0, 120) || "未命名";
      const [row] = await db
        .insert(cAssets)
        .values({
          projectId,
          kind: "image",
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
      const [ready] = await db
        .update(cAssets)
        .set({ storageKey: key, status: "ready", updatedAt: new Date() })
        .where(eq(cAssets.id, assetId))
        .returning();
      saved.push(ready!);
    }
    return { files: this.expandAssetFiles(saved, ctx) };
  }

  /**
   * 删除上传资产(连带存储文件):AI 产物只读;被实体卡槽位/作品封面引用时 409(message 带引用清单)。
   */
  async deleteAsset(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: boolean }> {
    await this.assertOwnedProject(user, projectId);
    const row = (
      await db
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    if (row.source === "ai") throw new ForbiddenException("AI 生成资产不可删除");

    const refs: string[] = [];
    const entities = await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId));
    for (const e of entities) {
      const parsed = EntityCard.safeParse(e.doc);
      if (!parsed.success) continue;
      for (const s of parsed.data.visual.slots) {
        if (s.asset.assetId === assetId) refs.push(`实体「${e.name}」的槽位「${slotLabelOf(s.slot)}」`);
      }
    }
    const proj = (
      await db
        .select({ cover: cProjects.coverAssetId, styleRef: cProjects.styleRefAssetId })
        .from(cProjects)
        .where(eq(cProjects.id, projectId))
        .limit(1)
    )[0];
    if (proj?.cover === assetId) refs.push("作品封面");
    if (proj?.styleRef === assetId) refs.push("画风参考图");
    if (refs.length > 0) throw new ConflictException(`资产仍被引用:${refs.join(";")}`);

    const items = this.itemsOf(row.provenance).filter((it) => it.ext);
    try {
      if (row.storageKey) {
        if (items.length > 0) {
          for (const it of items) await storage.delete(`${row.storageKey}/${it.slot}.${it.ext}`);
        } else {
          await storage.delete(row.storageKey);
        }
      }
    } catch (err) {
      // 文件清理失败不阻塞行删除(孤儿文件由存储生命周期兜底);行删了引用方就已安全
      log.error(`删除文件失败`, { assetId, err: err instanceof Error ? err.message : err });
    }
    await db.delete(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)));
    return { ok: true };
  }


  /**
   * 回填实体卡视觉槽位:同 slot 覆盖旧引用(旧资产留在 assets 表,tmp 残稿走生命周期过期),
   * 其他槽位不动;坏 doc / 实体已删只跳过回填,不阻塞采纳本身。组图=一行资产挂 N 槽(AssetRef 同 assetId)。
   */
  private async backfillVisualSlots(projectId: string, provenance: unknown, assetId: string, slots: string[]): Promise<void> {
    if (slots.length === 0) return;
    const target = (provenance ?? {}) as { entitySlug?: string };
    if (!target.entitySlug) return;
    const row = (
      await db
        .select()
        .from(cCodexEntities)
        .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, target.entitySlug)))
        .limit(1)
    )[0];
    if (!row) return;
    const parsed = EntityCard.safeParse(row.doc);
    if (!parsed.success) return;
    const card = parsed.data;
    card.visual.slots = [
      ...card.visual.slots.filter((s) => !slots.includes(s.slot)),
      ...slots.map((slot) => ({ slot, asset: { assetId } })),
    ];
    await db.update(cCodexEntities).set({ doc: card, updatedAt: new Date() }).where(eq(cCodexEntities.id, row.id));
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
    } & { shotId?: string; beatId?: string; durationSec?: number; referenceAssetId?: string },
  ) {
    return this.assets.generate(user, id, input);
  }

  /** 发起视频生成(ADR-027/029):首帧 I2V 或主体参考 S2V(两者至少其一),建 kind=video 任务入队 */
  @Post(":id/assets/video")
  generateVideo(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GenerateVideoSchema)) input: {
      prompt: string;
      firstFrameAssetId?: string;
      subjectRefAssetId?: string;
      skill: string;
      durationSec: 6 | 10;
      shotId?: string;
      beatId?: string;
    },
  ) {
    return this.assets.generateVideo(user, id, input);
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
        }),
      ),
    )
    input: { entitySlug: string; slots?: string[] },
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
        throw new PayloadTooLargeException(`文件 "${part.filename}" 超过大小上限(10MB)`);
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

  @HttpCode(200)
  @Post(":id/assets/:assetId/adopt")
  adopt(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.adopt(user, id, assetId);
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

/** 静态产物文件:公开读取(key 含不可枚举 UUID;与生产 CDN 公开形态一致,@Public 免鉴权) */
@Controller("files")
export class FilesController {
  @Public()
  @Get("*")
  async serve(@Res() res: FastifyReply, @Param("*") key: string) {
    if (key.includes("..")) {
      res.code(400).send({ message: "非法路径" });
      return;
    }
    try {
      const body = await storage.get(key);
      const ext = key.slice(key.lastIndexOf("."));
      res.type(EXT_CONTENT_TYPE[ext] ?? "application/octet-stream").send(Buffer.from(body));
    } catch {
      res.code(404).send({ message: "文件不存在" });
    }
  }
}
