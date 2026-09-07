/**
 * 资产模块(ADR-019):发起生成(建 pending 记录 + 入队,秒回 assetId)→ 状态查询 → 采纳转正。
 * 生成执行在 apps/agent(队列消费);本模块只管鉴权/校验/入队/读状态。
 * 采纳时若 provenance 带 target(实体卡+槽位),把 AssetRef 回填实体卡 visual.slots(ADR-021)。
 */
import { Injectable, NotFoundException, ServiceUnavailableException, BadRequestException } from "@nestjs/common";
import { Controller, Get, Param, Post, Body, Res, Query } from "@nestjs/common";
import { z } from "zod";
import { eq, and, desc, inArray } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import { cAssets, cCodexEntities, cProjects } from "@actiwave/db";
import { EntityCard, VISUAL_SLOT_TEMPLATES } from "@actiwave/dsl";
import { assetGenerateJob } from "@actiwave/queue";
import { db } from "../../infra/db/client";
import { queue } from "../../infra/queue";
import { storage } from "../../infra/storage";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { IMAGESET_SKILL_OF_TYPE, SKILLS, renderTemplate } from "../llm/skills";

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

const EXT_CONTENT_TYPE: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
};

@Injectable()
export class AssetsService {
  constructor(private readonly llm: LlmService) {}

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
            prompt: renderTemplate(userTemplate, { ...vars, compositionHint: hintOf.get(slot)! }),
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
      console.error(`[assets] imageset 入队失败 asset=${assetId}:`, err instanceof Error ? err.message : err);
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: "任务入队失败,请稍后重试" }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      throw new ServiceUnavailableException("生成服务暂时不可用,请稍后重试");
    }
    return { id: assetId, slots };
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
    },
  ): Promise<{ id: string; status: string }> {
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
      console.error(`[assets] 入队失败 asset=${assetId}:`, err instanceof Error ? err.message : err);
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
   */
  async retry(user: AuthUser, projectId: string, assetId: string): Promise<{ ok: boolean }> {
    const row = (
      await db
        .select({ id: cAssets.id, status: cAssets.status })
        .from(cAssets)
        .innerJoin(cProjects, eq(cAssets.projectId, cProjects.id))
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId), eq(cProjects.ownerId, user.id)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    if (row.status !== "failed") throw new BadRequestException("仅失败的任务可重试");
    await db.update(cAssets).set({ status: "pending", meta: null, updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const jobId = await queue.send(assetGenerateJob, { assetId });
      if (!jobId) throw new Error("queue.send returned null(队列未声明?)");
    } catch (err) {
      console.error(`[assets] 重试入队失败 asset=${assetId}:`, err instanceof Error ? err.message : err);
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

  async get(projectId: string, assetId: string) {
    const row = (
      await db
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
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

  /**
   * 任务队列(创作端 /create/tasks):本用户的 agent 生成任务全量视图。
   * c_assets 单源(项目删除会级联删资产,故 projectTitle 必命中);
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
    return {
      tasks: rows.map((row) => {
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
          // 组任务槽位集合在 items 里(单槽任务也可从中取);旧单张读顶层 slot
          slot: items.length === 1 ? items[0]!.slot : (str(p.slot) ?? null),
          prompt: str(p.prompt) ?? (items.length > 0 ? (items[0]?.prompt ?? null) : null),
          skill: str(p.skill),
          model: str(p.model),
          // 组任务各槽位尺寸不一,不展示单一尺寸
          width: items.length > 0 ? null : num(p.width),
          height: items.length > 0 ? null : num(p.height),
          url: this.assetUrl(row),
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
      }),
    };
  }

  /** 采纳:tmp → 正式 key(脱离生命周期过期);组图整组转正+逐槽位回填,旧单张回填单槽(ADR-021/022) */
  async adopt(projectId: string, assetId: string): Promise<{ ok: true; url: string }> {
    const row = (
      await db
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
        .limit(1)
    )[0];
    if (!row) throw new NotFoundException("资产不存在(或不属于你)");
    if (row.status !== "ready" || !row.storageKey) throw new NotFoundException("资产尚未生成完成");
    const items = this.itemsOf(row.provenance);
    const finalKey = row.storageKey.replace("/tmp/", "/assets/");
    if (items.length > 0) {
      // 组图:逐文件转正,storageKey 保持目录前缀语义
      for (const it of items) {
        if (it.ext) await storage.move(`${row.storageKey}/${it.slot}.${it.ext}`, `${finalKey}/${it.slot}.${it.ext}`);
      }
      await db.update(cAssets).set({ storageKey: finalKey, updatedAt: new Date() }).where(eq(cAssets.id, assetId));
      await this.backfillVisualSlots(projectId, row.provenance, assetId, items.map((it) => it.slot));
      const first = items.find((it) => it.ext);
      return { ok: true, url: first ? (this.itemUrl(finalKey, first) ?? "") : "" };
    }
    await storage.move(row.storageKey, finalKey);
    await db.update(cAssets).set({ storageKey: finalKey, updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    await this.backfillVisualSlots(projectId, row.provenance, assetId, strSlotsOf(row.provenance));
    return { ok: true, url: storage.publicUrl(finalKey) };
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
    },
  ) {
    return this.assets.generate(user, id, input);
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

  @Get(":id/assets/:assetId")
  get(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.get(id, assetId);
  }

  @Post(":id/assets/:assetId/adopt")
  adopt(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("assetId", new ZodValidationPipe(z.uuid())) assetId: string,
  ) {
    return this.assets.adopt(id, assetId);
  }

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
