import { Body, Controller, Get, Header, HttpCode, HttpException, Param, Post, Query, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { PlayEventBatchSchema, RemixInputSchema, WorksListQuerySchema, type PlayEventBatch, type WorksListQuery } from "@actiwave/api";
import type { WorkManifest, WorksBundleEnvelope, WorksDetail, WorksListItem, WorksRemixResponse } from "@actiwave/api";
import { Public } from "../../common/decorators/public.decorator";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { clientIp } from "../../common/client-ip";
import { PLAY_EVENTS_MAX_BYTES, PlayEventsService } from "./play-events.service";
import { WorksService } from "./works.service";

/**
 * 消费域 · 作品发现与播放(/api/works*;ADR-028)。
 * GET 全部 @Public 匿名可访:offline 一律 404、unlisted 直链可玩、private 一律 404。
 * POST /:id/remix(「我要改编」)需登录+创作者(casbin 0017 规则 works/* POST)。
 * 发布/下线端点在 ProjectsController(creator/projects 域,归属校验同域)。
 */
@Controller("works")
export class WorksController {
  constructor(
    private readonly works: WorksService,
    private readonly playEvents: PlayEventsService,
  ) {}

  /** 公开列表(SSR 首页;不透明游标分页) */
  @Public()
  @Get()
  list(
    @Query(
      new ZodValidationPipe(WorksListQuerySchema),
    )
    query: WorksListQuery,
  ): Promise<{ items: WorksListItem[]; nextCursor: string | null }> {
    return this.works.listWorks(query);
  }

  /** 作品详情 */
  @Public()
  @Get(":id")
  detail(@Param("id", new ZodValidationPipe(z.uuid())) id: string): Promise<WorksDetail> {
    return this.works.workDetail(id);
  }

  /** 播放数据(发布快照,不可变;long cache 友好) */
  @Public()
  @Get(":id/versions/:version/bundle")
  @Header("Cache-Control", "public, max-age=300")
  bundle(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("version") version: string,
  ): Promise<WorksBundleEnvelope> {
    return this.works.workBundle(id, version);
  }

  /** 作品包文件清单(移动端下载校验;ADR-049,含权益协议预留位) */
  @Public()
  @Get(":id/versions/:version/manifest")
  @Header("Cache-Control", "public, max-age=300")
  manifest(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("version") version: string,
  ): Promise<WorkManifest> {
    return this.works.workManifest(id, version);
  }

  /**
   * 游玩埋点上报(ADR-062):匿名;先查体积与限频再校验内容;不属于已发布作品的事件静默丢弃。
   * 请求日志里不记这条路由(app.module autoLogging),来源 IP 只在内存里做限频摘要。
   */
  @Public()
  @Post(":id/events")
  @HttpCode(204)
  async reportPlayEvents(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @Req() req: FastifyRequest, @Body() body: unknown): Promise<void> {
    const length = Number(req.headers["content-length"] ?? 0);
    if (length > PLAY_EVENTS_MAX_BYTES) throw new HttpException("请求体过大", 413);
    if (!this.playEvents.allow(clientIp(req))) throw new HttpException("上报过于频繁", 429);
    const batch = new ZodValidationPipe(PlayEventBatchSchema).transform(body) as PlayEventBatch;
    await this.playEvents.ingest(id, batch);
  }

  /** 我要改编:复制公开作品到调用者作品库(创作者;casbin works/* POST) */
  @Post(":id/remix")
  @HttpCode(201)
  remix(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(RemixInputSchema)) input: { sourceVersion: number }): Promise<WorksRemixResponse> {
    return this.works.remix(id, user, input.sourceVersion);
  }
}
