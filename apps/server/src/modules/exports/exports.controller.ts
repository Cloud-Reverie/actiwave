import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { ExportCreateSchema, type ExportCreateInput, type ExportJob } from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { ExportsService } from "./exports.service";

/**
 * 导出域(ADR-034 构建域):POST 入队秒回,GET 列表轮询。
 * 路径挂在 creator/projects/:id 下——casbin '/api/creator/projects/*' 通配覆盖,零策略迁移;
 * 归属校验在 service(非作者 404 不泄露)。
 */
@Controller("creator/projects/:id/exports")
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  /** 发起导出(入队 builder worker;409=已有进行中任务,400=未发布) */
  @Post()
  @HttpCode(201)
  create(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(ExportCreateSchema)) body: ExportCreateInput,
  ): Promise<ExportJob> {
    return this.exports.create(user, id, {
      version: body.version,
      target: body.target ?? "macos-app",
    });
  }

  /** 导出任务列表(新→旧;轮询 items[0] 到终态) */
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ items: ExportJob[] }> {
    return this.exports.list(user, id);
  }
}
