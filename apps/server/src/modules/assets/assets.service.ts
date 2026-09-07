/**
 * 资产模块(ADR-019 MVP#2):生成立绘/场景图 → storage(tmp 前缀)→ 状态查询 → 采纳转正。
 * MVP 执行形态:进程内后台任务(fire-and-forget),agent+队列(任务链)上线后切换 enqueue;
 * 接口形状(POST 发起/GET 状态/POST 采纳)不变。
 */
import { Injectable, NotFoundException } from "@nestjs/common";
import { Controller, Get, Param, Post, Body, Res, Header } from "@nestjs/common";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import { cAssets } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "../llm/llm.service";
import { LocalDiskStorage, type StorageAdapter } from "@actiwave/storage";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";

/** dev 存储:server 本地目录(容器部署挂 volume);S3/MinIO 适配器接入时只换这里 */
const storage: StorageAdapter = new LocalDiskStorage(process.env.STORAGE_DIR ?? join(process.cwd(), "var", "storage"));

const GenerateAssetSchema = z.object({
  kind: z.literal("image"),
  prompt: z.string().min(1).max(2000),
  /** 生成 skill(路由键),缺省实体卡立绘 */
  skill: z.string().max(100).default("image.entity"),
  width: z.number().int().min(256).max(2048).optional(),
  height: z.number().int().min(256).max(2048).optional(),
});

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

  /** 发起生成:建 pending 记录,后台执行,秒回 assetId(接口形状与队列版一致) */
  async generate(
    user: AuthUser,
    projectId: string,
    input: { kind: "image"; prompt: string; skill: string; width?: number; height?: number },
  ): Promise<{ id: string; status: string }> {
    const [row] = await db
      .insert(cAssets)
      .values({
        projectId,
        kind: input.kind,
        status: "pending",
        provenance: { prompt: input.prompt, skill: input.skill },
        createdBy: user.id,
      })
      .returning();
    const assetId = row!.id;
    // 后台执行(MVP 进程内;agent 队列上线后此处改 enqueue)
    void this.runGeneration(projectId, assetId, input).catch(() => undefined);
    return { id: assetId, status: "pending" };
  }

  private async runGeneration(
    projectId: string,
    assetId: string,
    input: { prompt: string; skill: string; width?: number; height?: number },
  ): Promise<void> {
    await db.update(cAssets).set({ status: "generating", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const { generator, model } = await this.llm.resolveImageGenerator(input.skill);
      const { images } = await generator.generate({ prompt: input.prompt, width: input.width, height: input.height });
      if (images.length === 0) throw new Error("生成服务未返回图片");
      // 厂商 URL 是临时签名(spike 已证会过期):立即下载转存 tmp 前缀
      const res = await fetch(images[0]!.url);
      if (!res.ok) throw new Error(`产物下载失败 ${res.status}`);
      const body = new Uint8Array(await res.arrayBuffer());
      const ext = res.headers.get("content-type")?.includes("png") ? "png" : "jpg";
      const key = `${projectId}/tmp/${assetId}.${ext}`;
      await storage.put(key, body);
      await db
        .update(cAssets)
        .set({
          status: "ready",
          storageKey: key,
          provenance: { prompt: input.prompt, skill: input.skill, model },
          updatedAt: new Date(),
        })
        .where(eq(cAssets.id, assetId));
    } catch (err) {
      await db
        .update(cAssets)
        .set({
          status: "failed",
          provenance: { prompt: input.prompt, skill: input.skill },
          meta: { error: err instanceof Error ? err.message : "生成失败" },
          updatedAt: new Date(),
        })
        .where(eq(cAssets.id, assetId));
    }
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
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      url: row.status === "ready" && row.storageKey ? storage.publicUrl(row.storageKey) : null,
      provenance: row.provenance,
      meta: row.meta,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** 采纳:tmp → 正式 key(脱离生命周期过期;正式 URL 才可挂进 DSL visual.slot) */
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
    const finalKey = row.storageKey.replace("/tmp/", "/assets/");
    await storage.move(row.storageKey, finalKey);
    await db.update(cAssets).set({ storageKey: finalKey, updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    return { ok: true, url: storage.publicUrl(finalKey) };
  }
}

@Controller("creator/projects")
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post(":id/assets/generate")
  generate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GenerateAssetSchema)) input: { kind: "image"; prompt: string; skill: string; width?: number; height?: number },
  ) {
    return this.assets.generate(user, id, input);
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
