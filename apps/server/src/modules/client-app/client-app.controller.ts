import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AccountDeleteSchema,
  AdminReportHandleSchema,
  AdminReportListQuerySchema,
  CloudSavePutSchema,
  CloudSaveSlotQuerySchema,
  WorkReportSchema,
  type AccountDeleteInput,
  type AdminReport,
  type AdminReportHandleInput,
  type BlockedUser,
  type CloudSave,
  type CloudSavePutInput,
  type CloudSaveSlot,
  type CloudSavePutResult,
  type WorkReportInput,
} from "@actiwave/api";
import { Public } from "../../common/decorators/public.decorator";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { ClientAppService } from "./client-app.service";

const Uuid = new ZodValidationPipe(z.uuid());

/** 登录用户自助:云存档、屏蔽、账号删除(ADR-049;casbin user 角色规则见迁移 0029) */
@Controller("users/me")
export class ClientAppMeController {
  constructor(private readonly app: ClientAppService) {}

  @Get("saves/:projectId")
  async getSave(
    @CurrentUser() user: AuthUser,
    @Param("projectId", Uuid) projectId: string,
    @Query(new ZodValidationPipe(CloudSaveSlotQuerySchema)) query: { slot: CloudSaveSlot },
  ): Promise<{ save: CloudSave | null }> {
    return { save: await this.app.getSave(user, projectId, query.slot) };
  }

  @Put("saves/:projectId")
  putSave(
    @CurrentUser() user: AuthUser,
    @Param("projectId", Uuid) projectId: string,
    @Body(new ZodValidationPipe(CloudSavePutSchema)) input: CloudSavePutInput,
    @Query(new ZodValidationPipe(CloudSaveSlotQuerySchema)) query: { slot: CloudSaveSlot },
  ): Promise<CloudSavePutResult> {
    return this.app.putSave(user, projectId, input, query.slot);
  }

  @Delete("saves/:projectId")
  @HttpCode(204)
  deleteSave(
    @CurrentUser() user: AuthUser,
    @Param("projectId", Uuid) projectId: string,
    @Query(new ZodValidationPipe(CloudSaveSlotQuerySchema)) query: { slot: CloudSaveSlot },
  ): Promise<void> {
    return this.app.deleteSave(user, projectId, query.slot);
  }

  @Get("blocks")
  async blocks(@CurrentUser() user: AuthUser): Promise<{ items: BlockedUser[] }> {
    return { items: await this.app.listBlocks(user) };
  }

  @Put("blocks/:userId")
  @HttpCode(204)
  block(@CurrentUser() user: AuthUser, @Param("userId", Uuid) userId: string): Promise<void> {
    return this.app.addBlock(user, userId);
  }

  @Delete("blocks/:userId")
  @HttpCode(204)
  unblock(@CurrentUser() user: AuthUser, @Param("userId", Uuid) userId: string): Promise<void> {
    return this.app.removeBlock(user, userId);
  }

  /** DELETE /api/users/me:路由规则沿用 user 角色的 /api/users/me 全方法放行 */
  @Delete()
  @HttpCode(204)
  deleteAccount(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(AccountDeleteSchema)) input: AccountDeleteInput): Promise<void> {
    return this.app.deleteAccount(user, input.password);
  }
}

/** 举报(游客可用) */
@Controller("works")
export class ClientAppWorksController {
  constructor(private readonly app: ClientAppService) {}

  @Public()
  @Post(":id/report")
  @HttpCode(204)
  report(
    @Param("id", Uuid) id: string,
    @Body(new ZodValidationPipe(WorkReportSchema)) input: WorkReportInput,
    @Req() req: FastifyRequest & { user?: AuthUser },
  ): Promise<void> {
    return this.app.report(id, input, { userId: req.user?.id ?? null, ip: clientIp(req) });
  }
}

/** 管理端:举报处理与解除下架(admin 角色 * 规则覆盖) */
@Controller("admin")
export class ClientAppAdminController {
  constructor(private readonly app: ClientAppService) {}

  @Get("reports")
  async reports(@Query(new ZodValidationPipe(AdminReportListQuerySchema)) query: { status?: AdminReport["status"] }): Promise<{ items: AdminReport[] }> {
    return { items: await this.app.listReports(query.status) };
  }

  @Post("reports/:id/handle")
  @HttpCode(200)
  handle(
    @CurrentUser() admin: AuthUser,
    @Param("id", Uuid) id: string,
    @Body(new ZodValidationPipe(AdminReportHandleSchema)) input: AdminReportHandleInput,
  ): Promise<AdminReport> {
    return this.app.handleReport(admin, id, input);
  }

  @Post("projects/:id/release-takedown")
  @HttpCode(204)
  release(@Param("id", Uuid) id: string): Promise<void> {
    return this.app.releaseTakedown(id);
  }
}

/** 客户端 IP:优先 Cloudflare 头,其次 X-Forwarded-For 首段(仅用于限频摘要,不落明文) */
function clientIp(req: FastifyRequest): string {
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf) return cf;
  const xff = req.headers["x-forwarded-for"];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  return first || req.ip;
}
