import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { RemixInputSchema, WorksListQuerySchema, type WorksListQuery } from "@actiwave/api";
import type { WorkManifest, WorksBundleEnvelope, WorksDetail, WorksListItem, WorksRemixResponse } from "@actiwave/api";
import { Public } from "../../common/decorators/public.decorator";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { WorksService } from "./works.service";

/**
 * 消费域 · 作品发现与播放(/api/works*;ADR-028)。
 * GET 全部 @Public 匿名可访:offline 一律 404、unlisted 直链可玩、private 一律 404。
 * POST /:id/remix(「我要改编」)需登录+创作者(casbin 0017 规则 works/* POST)。
 * 发布/下线端点在 ProjectsController(creator/projects 域,归属校验同域)。
 */
@Controller("works")
export class WorksController {
  constructor(private readonly works: WorksService) {}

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

  /** 我要改编:复制公开作品到调用者作品库(创作者;casbin works/* POST) */
  @Post(":id/remix")
  @HttpCode(201)
  remix(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(RemixInputSchema)) input: { sourceVersion: number }): Promise<WorksRemixResponse> {
    return this.works.remix(id, user, input.sourceVersion);
  }
}
