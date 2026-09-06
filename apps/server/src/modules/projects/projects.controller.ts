import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  GraphLayoutSchema,
  GraphSaveSchema,
  PaginationQuerySchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  ShotCreateSchema,
  ShotUpdateSchema,
  type GraphHistoryItem,
  type GraphLayout,
  type GraphSaveInput,
  type PaginationQuery,
  type ProjectCreateInput,
  type ProjectDetail,
  type ProjectGraph,
  type ProjectSummary,
  type ProjectUpdateInput,
  type ShotCreateInput,
  type ShotSummary,
  type ShotUpdateInput,
  type VariableUsage,
} from "@actiwave/api";
import { z } from "zod";

const restoreSchema = z.object({ baseVersion: z.number().int().min(0) });
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { ProjectsService } from "./projects.service";

/**
 * 创作端 · 我的作品(/api/creator/projects*)。
 * 授权:全局 CasbinGuard 按路径规则判定(creator 层,迁移 0006);
 * 资源归属(owner)在 service 层校验——非作者一律 404。
 */
@Controller("creator/projects")
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(PaginationQuerySchema)) query: PaginationQuery,
  ): Promise<{ items: ProjectSummary[]; total: number; page: number; pageSize: number }> {
    return this.projects.list(user, query);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ProjectCreateSchema)) input: ProjectCreateInput,
  ): Promise<ProjectDetail> {
    return this.projects.create(user, input);
  }

  @Get(":id")
  get(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<ProjectDetail> {
    return this.projects.get(user, id);
  }

  /** 变量引用计数(多段路径;Nest 精确段优先,与 :id 不冲突) */
  @Get(":id/variables/usage")
  variableUsage(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ usage: VariableUsage }> {
    return this.projects.variableUsage(user, id);
  }

  /** 分支图画布数据(放在 :id/graph;Nest 路由精确段优先,与 :id 不冲突) */
  @Get(":id/graph")
  getGraph(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<ProjectGraph> {
    return this.projects.getGraph(user, id);
  }

  /** 整图快照保存(ADR-016;版本过期 409) */
  @Put(":id/graph")
  saveGraph(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GraphSaveSchema)) input: GraphSaveInput,
  ): Promise<ProjectGraph> {
    return this.projects.saveGraph(user, id, input);
  }

  /** 画布布局保存(视图态;需先于 :id/graph 声明以免被其吞掉多段路径) */
  @Put(":id/graph/layout")
  saveLayout(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GraphLayoutSchema)) layout: GraphLayout,
  ): Promise<{ ok: boolean }> {
    return this.projects.saveLayout(user, id, layout);
  }

  /** 分支图历史版本列表(画布右键「历史版本」) */
  @Get(":id/graph/history")
  getHistory(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ items: GraphHistoryItem[] }> {
    return this.projects.getHistory(user, id);
  }

  /** 恢复历史版本(乐观锁沿用 baseVersion;旧当前态入 restore 源历史) */
  @Put(":id/graph/history/:historyId/restore")
  restoreGraph(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("historyId", new ZodValidationPipe(z.uuid())) historyId: string,
    @Body(new ZodValidationPipe(restoreSchema)) body: { baseVersion: number },
  ): Promise<ProjectGraph> {
    return this.projects.restoreGraph(user, id, historyId, body.baseVersion);
  }

  /** 编辑分镜(画布双击分镜卡;标题/导演意图) */
  @Patch(":id/shots/:shotId")
  updateShot(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("shotId") shotId: string,
    @Body(new ZodValidationPipe(ShotUpdateSchema)) input: ShotUpdateInput,
  ): Promise<ShotSummary> {
    return this.projects.updateShot(user, id, shotId, input);
  }

  /** 快速创建分镜(画布添加分镜节点;服务端补占位 beats/场景) */
  @Post(":id/shots")
  createShot(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(ShotCreateSchema)) input: ShotCreateInput,
  ): Promise<ShotSummary> {
    return this.projects.createShot(user, id, input);
  }

  @Patch(":id")
  update(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(ProjectUpdateSchema)) patch: ProjectUpdateInput,
  ): Promise<ProjectDetail> {
    return this.projects.update(user, id, patch);
  }

  @Delete(":id")
  async remove(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<void> {
    await this.projects.remove(user, id);
  }
}
