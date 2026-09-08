import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import { z } from "zod";
import type { WorksDetail, WorksListItem } from "@actiwave/api";
import type { PlayBundle } from "@actiwave/runtime-core";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { WorksService } from "./works.service";

/**
 * 消费域 · 作品发现与播放(/api/works*;ADR-028)。
 * 全部 @Public 匿名可访:offline 一律 404、unlisted 直链可玩、private 一律 404。
 * 发布/下线端点在 ProjectsController(creator/projects 域,归属校验同域)。
 */
@Public()
@Controller("works")
export class WorksController {
  constructor(private readonly works: WorksService) {}

  /** 公开列表(SSR 首页;不透明游标分页) */
  @Get()
  list(
    @Query(
      new ZodValidationPipe(
        z.object({
          cursor: z.string().max(64).optional(),
          limit: z.coerce.number().int().min(1).max(50).default(12),
        }),
      ),
    )
    query: { cursor?: string; limit: number },
  ): Promise<{ items: WorksListItem[]; nextCursor: string | null }> {
    return this.works.listWorks(query);
  }

  /** 作品详情 */
  @Get(":id")
  detail(@Param("id", new ZodValidationPipe(z.uuid())) id: string): Promise<WorksDetail> {
    return this.works.workDetail(id);
  }

  /** 播放数据(发布快照,不可变;long cache 友好) */
  @Get(":id/versions/:version/bundle")
  @Header("Cache-Control", "public, max-age=300")
  bundle(
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("version") version: string,
  ): Promise<PlayBundle> {
    return this.works.workBundle(id, version);
  }
}
