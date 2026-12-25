import {
  Body,
  HttpCode,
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
  ScriptExportQuerySchema, ScriptImportSchema, ScriptOverwriteSchema,
  type ScriptImportInput, type ScriptImportResult, type ScriptOverwriteInput,
  BaseRevisionSchema, CastSaveSchema, type CastSaveInput,
  GraphLayoutSchema,
  GraphSaveSchema,
  RouteSaveSchema,
  type RouteSaveInput,
  type RouteSaved,
  ProjectListQuerySchema,
  type ProjectListQuery, type ProjectOverview, WorkProgressMarkSchema, type WorkProgress, type WorkProgressMark,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  PublishInputSchema,
  SelectionSaveSchema,
  ShotCreateSchema,
  MAX_SHOT_OPS_PER_BATCH,
  type ShotOpsInput,
  type ShotOpsResult,
  type RestorePointList,
  type RestorePointDetail,
  type ShotRestoreResult,
  StorylineCreateSchema,
  StorylineUpdateSchema,
  type ProjectSelection,
  type PublishInput,
  type StorylineCreateInput,
  type StorylineUpdateInput,
  type StorylinesView,
  type StorylineSummary,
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
  type ShotDetail,
  type VariableUsage,
  type CodexAppearances,
  CodexEntityCreateSchema,
  CodexEntityUpdateSchema,
  CodexSlotSetSchema,
  type CodexEntityCreateInput,
  type CodexEntityInfo,
  type CodexEntityUpdateInput,
  type CodexSlotSetInput,
} from "@actiwave/api";
import { z } from "zod";
import { ShotOp } from "@actiwave/canvas-model";
import { EntityId } from "@actiwave/dsl";

/** 分镜保存的请求体:每个操作按 canvas-model 的 ShotOp 严格校验(契约里只描述外形) */
const shotOpsBody = z.object({ batchId: z.uuid(), ops: z.array(ShotOp).min(1).max(MAX_SHOT_OPS_PER_BATCH) }).strict();

const restoreSchema = z.object({ baseVersion: z.number().int().min(0) });
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import type { ThemeArt } from "@actiwave/api";
import type { PlayBundle } from "@actiwave/runtime-core";
import { ProjectsService } from "./projects.service";
import { ProgressService } from "./progress.service";
import { ScriptService } from "./script.service";

/**
 * 创作端 · 我的作品(/api/creator/projects*)。
 * 授权:全局 CasbinGuard 按路径规则判定(creator 层,迁移 0006);
 * 资源归属(owner)在 service 层校验——非作者一律 404。
 */
@Controller("creator/projects")
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly scripts: ScriptService,
    private readonly progress: ProgressService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(ProjectListQuerySchema)) query: ProjectListQuery,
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

  /** 导入剧本新建作品(整改计划 3.2,ADR-059):整体校验,失败 400 带逐条位置 */
  @HttpCode(201)
  @Post("import")
  importScript(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ScriptImportSchema)) input: ScriptImportInput,
  ): Promise<ScriptImportResult> {
    return this.scripts.importNew(user, input.script);
  }

  /** 导出剧本:缺省草稿,?version= 导出已发布版本 */
  @Get(":id/script")
  exportScript(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(new ZodValidationPipe(ScriptExportQuerySchema)) query: { version?: number },
  ): Promise<unknown> {
    return this.scripts.export(user, id, query.version);
  }

  /** 导入剧本覆盖草稿(baseRevision 乐观锁) */
  @Put(":id/script")
  overwriteScript(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(ScriptOverwriteSchema)) input: ScriptOverwriteInput,
  ): Promise<ScriptImportResult> {
    return this.scripts.overwrite(user, id, input.script, input.baseRevision);
  }

  @Get(":id")
  get(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<ProjectDetail> {
    return this.projects.get(user, id);
  }

  @Get(":id/overview")
  overview(@CurrentUser() user:AuthUser, @Param("id",new ZodValidationPipe(z.uuid())) id:string):Promise<ProjectOverview> {
    return this.projects.overview(user,id);
  }

  /** 作品做到哪儿了(ADR-094) */
  @Get(":id/progress")
  workProgress(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string): Promise<WorkProgress> {
    return this.progress.get(user, id);
  }

  /** 跳过一步,或记下刚从头试玩过草稿 */
  @HttpCode(200)
  @Post(":id/progress")
  markProgress(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(WorkProgressMarkSchema)) input: WorkProgressMark,
  ): Promise<WorkProgress> {
    return this.progress.mark(user, id, input);
  }

  /** 设定集实体卡列表(设定集画布) */
  @Get(":id/codex")
  codexList(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ entities: CodexEntityInfo[] }> {
    return this.projects.codexList(user, id);
  }

  /** 设定集关系数据(出场 / 常同场;多段路径,与 :id/codex/:slug 的 PATCH 不冲突) */
  @Get(":id/codex/appearances")
  codexAppearances(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<CodexAppearances> {
    return this.projects.codexAppearances(user, id);
  }

  /** 新建实体卡 */
  @Post(":id/codex")
  codexCreate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(CodexEntityCreateSchema)) input: CodexEntityCreateInput,
  ): Promise<CodexEntityInfo> {
    return this.projects.codexCreate(user, id, input);
  }

  /** 复制一个设定条目(图和设定都带上) */
  @Post(":id/codex/:slug/copy")
  codexCopy(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", new ZodValidationPipe(EntityId)) slug: string,
  ): Promise<CodexEntityInfo> {
    return this.projects.codexCopy(user, id, slug);
  }

  /** 删除一个设定条目;还有地方用着它时 409 */
  @Delete(":id/codex/:slug")
  codexDelete(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug", new ZodValidationPipe(EntityId)) slug: string,
  ): Promise<{ ok: true }> {
    return this.projects.codexDelete(user, id, slug);
  }

  /** 编辑实体卡(名称/profile;slug 是引用锚不可改) */
  @Patch(":id/codex/:slug")
  codexUpdate(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(CodexEntityUpdateSchema)) input: CodexEntityUpdateInput,
  ): Promise<CodexEntityInfo> {
    return this.projects.codexUpdate(user, id, slug, input);
  }

  /** 槽位图赋值(选图浮层确认后;图组文件经 AssetRef.variant 定位,ADR-025) */
  @Put(":id/codex/:slug/slots")
  codexSetSlot(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(CodexSlotSetSchema)) input: CodexSlotSetInput,
  ): Promise<CodexEntityInfo> {
    return this.projects.codexSetSlot(user, id, slug, input);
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
    @Query("storyline") storyline?: string,
  ): Promise<ProjectGraph> {
    return this.projects.getGraph(user, id, storyline || "main");
  }

  /** 整图快照保存(ADR-016;版本过期 409) */
  @Put(":id/graph")
  saveGraph(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GraphSaveSchema)) input: GraphSaveInput,
    @Query("storyline") storyline?: string,
  ): Promise<ProjectGraph> {
    return this.projects.saveGraph(user, id, storyline || "main", input);
  }

  /** 画布布局保存(视图态;需先于 :id/graph 声明以免被其吞掉多段路径) */
  @Put(":id/graph/layout")
  saveLayout(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(GraphLayoutSchema)) layout: GraphLayout,
    @Query("storyline") storyline?: string,
  ): Promise<{ ok: boolean }> {
    return this.projects.saveLayout(user, id, storyline || "main", layout);
  }

  /** 章节路线保存(ADR-097;自己的乐观锁,版本过期 409) */
  @Put(":id/graph/route")
  saveRoute(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(RouteSaveSchema)) input: RouteSaveInput,
    @Query("storyline") storyline?: string,
  ): Promise<RouteSaved> {
    return this.projects.saveRoute(user, id, storyline || "main", input);
  }

  /** 分支图历史版本列表(画布右键「历史版本」) */
  @Get(":id/graph/history")
  getHistory(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query("storyline") storyline?: string,
  ): Promise<{ items: GraphHistoryItem[] }> {
    return this.projects.getHistory(user, id, storyline || "main");
  }

  /** 恢复历史版本(乐观锁沿用 baseVersion;旧当前态入 restore 源历史) */
  @Put(":id/graph/history/:historyId/restore")
  restoreGraph(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("historyId", new ZodValidationPipe(z.uuid())) historyId: string,
    @Body(new ZodValidationPipe(restoreSchema)) body: { baseVersion: number },
    @Query("storyline") storyline?: string,
  ): Promise<ProjectGraph> {
    return this.projects.restoreGraph(user, id, historyId, body.baseVersion, storyline || "main");
  }

  /** 分镜详情(分镜画布页:剧本 + 画布板 + 实体轻表);改分镜只走下面的操作接口(ADR-080) */
  @Get(":id/shots/:slug")
  getShot(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
  ): Promise<ShotDetail> {
    return this.projects.getShot(user, id, slug);
  }

  /** 分镜保存(ADR-080):一批带旧值的操作,在最新内容上重放;回包是每个操作的结局和库里的最新内容 */
  @HttpCode(200)
  @Post(":id/shots/:slug/ops")
  shotOps(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(shotOpsBody)) input: ShotOpsInput,
  ): Promise<ShotOpsResult> {
    return this.projects.shotOps(user, id, slug, input);
  }

  /** 分镜恢复点列表(保留 30 天,新的在前) */
  @Get(":id/shots/:slug/restore-points")
  shotRestorePoints(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
  ): Promise<RestorePointList> {
    return this.projects.shotRestorePoints(user, id, slug);
  }

  /** 预览一个恢复点 */
  @Get(":id/shots/:slug/restore-points/:pointId")
  shotRestorePoint(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Param("pointId", new ZodValidationPipe(z.uuid())) pointId: string,
  ): Promise<RestorePointDetail> {
    return this.projects.shotRestorePoint(user, id, slug, pointId);
  }

  /** 恢复到这个恢复点(先给现在的内容留一个恢复点) */
  @HttpCode(200)
  @Post(":id/shots/:slug/restore-points/:pointId/restore")
  restoreShot(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Param("pointId", new ZodValidationPipe(z.uuid())) pointId: string,
  ): Promise<ShotRestoreResult> {
    return this.projects.restoreShot(user, id, slug, pointId);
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

  // ---------- 剧情流与选角卡(ADR-028) ----------

  /** 剧情流列表 + 选角卡(项目画布) */
  @Get(":id/storylines")
  storylines(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<StorylinesView> {
    return this.projects.storylinesView(user, id);
  }

  /** 新建剧情流 */
  @Post(":id/storylines")
  createStoryline(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(StorylineCreateSchema)) input: StorylineCreateInput,
  ): Promise<StorylineSummary> {
    return this.projects.createStoryline(user, id, input);
  }

  /** 修改剧情流:改名、设或清除画卷背景(ADR-063 C9) */
  @Patch(":id/storylines/:slug")
  updateStoryline(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
    @Body(new ZodValidationPipe(StorylineUpdateSchema)) input: StorylineUpdateInput,
  ): Promise<StorylineSummary> {
    return this.projects.updateStoryline(user, id, slug, input);
  }

  /** 删除剧情流(至少保留一条;选角卡绑定行自动摘除) */
  @Delete(":id/storylines/:slug")
  deleteStoryline(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Param("slug") slug: string,
  ): Promise<{ ok: boolean }> {
    return this.projects.deleteStoryline(user, id, slug);
  }

  @Post(':id/migrate-content')
  @HttpCode(200)
  migrateContent(@CurrentUser() user: AuthUser, @Param('id', new ZodValidationPipe(z.uuid())) id: string) {
    return this.projects.migrateContent(user, id);
  }

  @Post(':id/cast')
  @HttpCode(200)
  saveCast(@CurrentUser() user: AuthUser, @Param('id', new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(CastSaveSchema)) input: CastSaveInput) {
    return this.projects.saveCast(user, id, input);
  }

  /** 保存选角卡(null 清除) */
  @Put(":id/selection")
  saveSelection(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(SelectionSaveSchema)) body: { selection: ProjectSelection | null; baseRevision: number },
  ): Promise<StorylinesView> {
    return this.projects.saveSelection(user, id, body.selection, body.baseRevision);
  }

  // ---------- 试玩与发布(ADR-028) ----------

  /** 草稿试玩数据(作者;实时读库) */
  @Get(":id/playdata")
  playdata(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<PlayBundle> {
    return this.projects.playdata(user, id);
  }

  /** 作品主题自带的位图地址(创作端预览用) */
  @Get(":id/theme-art")
  themeArt(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<ThemeArt | null> {
    return this.projects.themeArt(user, id);
  }

  /** 发布(校验→版本快照→status=published) */
  @HttpCode(201)
  @Post(":id/publish")
  publish(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(PublishInputSchema)) input: PublishInput,
  ): Promise<{ version: number; publishedAt: string }> {
    return this.projects.publish(user, id, input.changelog, input.idempotencyKey);
  }

  /** 下线(status=offline;版本保留) */
  @HttpCode(200)
  @Post(":id/offline")
  offline(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ status: string }> {
    return this.projects.offline(user, id);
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
