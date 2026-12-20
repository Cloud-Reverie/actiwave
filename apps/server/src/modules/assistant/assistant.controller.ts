/**
 * 小秘书接口(ADR-086):/api/creator/assistant/* 创作者自己的对话与运行,/api/admin/assistant/settings 后台设置,
 * /api/admin/assistant/runs 后台审计(ADR-090)。
 * 发起一轮立即返回运行记录;过程从 runs/:id/events 的事件流里看,断线带 after 重连补发。
 */
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { z } from "zod";
import {
  AssistantActionConfirmSchema, AssistantApplySchema, AssistantAuditQuerySchema, AssistantUndoSchema, type AssistantAuditPage, type AssistantAuditRunDetail, type AssistantApplyResult, type AssistantChangeset, type AssistantUndoResult,
  AssistantEventsQuerySchema, AssistantPrefsPatchSchema, AssistantRunCreateSchema, AssistantSettingsPatchSchema,
  AssistantThreadCreateSchema, AssistantThreadListQuerySchema, AssistantThreadPatchSchema,
  AssistantChangeListQuerySchema, AssistantMemoPutSchema, AssistantPersonaSaveSchema, AssistantUsageQuerySchema, CustomPersonaInputSchema,
  type AssistantChangeList, type AssistantCustomPersona, type AssistantMemoView, type AssistantPersonaPreview, type AssistantPersonas, type AssistantThreadList, type AssistantUsageView,
  type AssistantActionState, type AssistantAdminSettings, type AssistantRun, type AssistantStatus, type AssistantThread, type AssistantThreadDetail,
} from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { GenerationStream } from "../../common/generation-stream";
import { AssistantService } from "./assistant.service";
import { AssistantAudit } from "./audit";
import { ChangesetService } from "./changesets";
import { AssistantHomeService } from "./home";
import { AssistantPersonasService } from "./personas";

const IdPipe = new ZodValidationPipe(z.uuid());
/** 工具调用的 id 由模型的接口给,形状不固定:只限长度和字符 */
const CallIdPipe = new ZodValidationPipe(z.string().min(1).max(200).regex(/^[\w.:|-]+$/));

@Controller("creator/assistant")
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly changesets: ChangesetService,
    private readonly home: AssistantHomeService,
    private readonly personas: AssistantPersonasService,
  ) {}

  @Get("status")
  status(@CurrentUser() user: AuthUser): Promise<AssistantStatus> {
    return this.assistant.status(user);
  }

  @Patch("prefs")
  prefs(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(AssistantPrefsPatchSchema)) body: z.output<typeof AssistantPrefsPatchSchema>,
  ): Promise<AssistantStatus> {
    return this.assistant.patchPrefs(user, body);
  }

  // ---------- 人设(小秘书区) ----------

  @Get("personas")
  personaList(@CurrentUser() user: AuthUser): Promise<AssistantPersonas> {
    return this.personas.list(user);
  }

  @Post("personas/preview")
  @HttpCode(200)
  async personaPreview(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CustomPersonaInputSchema)) body: z.output<typeof CustomPersonaInputSchema>,
  ): Promise<AssistantPersonaPreview> {
    const status = await this.assistant.status(user);
    return this.personas.preview(user, body, status.enabled);
  }

  @Post("personas")
  personaCreate(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(AssistantPersonaSaveSchema)) body: z.output<typeof AssistantPersonaSaveSchema>,
  ): Promise<AssistantCustomPersona> {
    return this.personas.create(user, body);
  }

  @Patch("personas/:id")
  personaUpdate(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Body(new ZodValidationPipe(AssistantPersonaSaveSchema)) body: z.output<typeof AssistantPersonaSaveSchema>,
  ): Promise<AssistantCustomPersona> {
    return this.personas.update(user, id, body);
  }

  @Delete("personas/:id")
  personaDelete(@CurrentUser() user: AuthUser, @Param("id", IdPipe) id: string): Promise<{ ok: boolean }> {
    return this.personas.remove(user, id);
  }

  // ---------- 小秘书区的列表 ----------

  @Get("threads")
  threads(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(AssistantThreadListQuerySchema)) query: z.output<typeof AssistantThreadListQuerySchema>,
  ): Promise<AssistantThreadList> {
    return this.home.threads(user, query);
  }

  @Get("changesets")
  changeList(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(AssistantChangeListQuerySchema)) query: z.output<typeof AssistantChangeListQuerySchema>,
  ): Promise<AssistantChangeList> {
    return this.home.changes(user, query);
  }

  @Get("memos")
  memos(@CurrentUser() user: AuthUser): Promise<{ items: AssistantMemoView[] }> {
    return this.home.memos(user);
  }

  @Get("memos/:projectId")
  memo(@CurrentUser() user: AuthUser, @Param("projectId", IdPipe) projectId: string): Promise<AssistantMemoView> {
    return this.home.memo(user, projectId);
  }

  @Put("memos/:projectId")
  putMemo(
    @CurrentUser() user: AuthUser,
    @Param("projectId", IdPipe) projectId: string,
    @Body(new ZodValidationPipe(AssistantMemoPutSchema)) body: z.output<typeof AssistantMemoPutSchema>,
  ): Promise<AssistantMemoView> {
    return this.home.putMemo(user, projectId, body.memo);
  }

  @Get("usage")
  usage(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(AssistantUsageQuerySchema)) query: z.output<typeof AssistantUsageQuerySchema>,
  ): Promise<AssistantUsageView> {
    return this.home.usage(user, query);
  }

  @Post("threads")
  createThread(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(AssistantThreadCreateSchema)) body: z.output<typeof AssistantThreadCreateSchema>,
  ): Promise<AssistantThread> {
    return this.assistant.createThread(user, body.projectId);
  }

  @Get("threads/:id")
  thread(@CurrentUser() user: AuthUser, @Param("id", IdPipe) id: string): Promise<AssistantThreadDetail> {
    return this.assistant.thread(user, id);
  }

  @Patch("threads/:id")
  patchThread(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Body(new ZodValidationPipe(AssistantThreadPatchSchema)) body: z.output<typeof AssistantThreadPatchSchema>,
  ): Promise<AssistantThread> {
    return this.assistant.patchThread(user, id, body);
  }

  @Post("threads/:id/runs")
  createRun(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Body(new ZodValidationPipe(AssistantRunCreateSchema)) body: z.output<typeof AssistantRunCreateSchema>,
  ): Promise<AssistantRun> {
    return this.assistant.createRun(user, id, body);
  }

  @Get("runs/:id")
  run(@CurrentUser() user: AuthUser, @Param("id", IdPipe) id: string): Promise<AssistantRun> {
    return this.assistant.run(user, id);
  }

  /** SSE:先确认这一轮属于当前用户(不属于时正常返回 404),再切到事件流 */
  @Get("runs/:id/events")
  async events(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Query(new ZodValidationPipe(AssistantEventsQuerySchema)) query: z.output<typeof AssistantEventsQuerySchema>,
    @Res() res: FastifyReply,
  ): Promise<void> {
    await this.assistant.ownedRun(user, id);
    const stream = new GenerationStream(res);
    if (stream.signal.aborted) return;
    stream.open();
    try {
      await this.assistant.streamEvents(user, id, query.after ?? 0, (event) => stream.write(event), stream.signal);
    } finally {
      stream.finish();
    }
  }

  @Post("runs/:id/cancel")
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param("id", IdPipe) id: string): Promise<AssistantRun> {
    return this.assistant.cancel(user, id);
  }

  /** 确认一张确认卡(ADR-088):新开一轮去执行,返回这一轮;媒体生成卡带上用户选的回答(ADR-089) */
  @Post("threads/:id/actions/:callId/confirm")
  confirmAction(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Param("callId", CallIdPipe) callId: string,
    @Body(new ZodValidationPipe(AssistantActionConfirmSchema.optional())) body: z.output<typeof AssistantActionConfirmSchema> | undefined,
  ): Promise<AssistantRun> {
    return this.assistant.confirmAction(user, id, callId, body ?? {});
  }

  /** 取消一张确认卡(不执行) */
  @Post("threads/:id/actions/:callId/decline")
  @HttpCode(200)
  declineAction(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Param("callId", CallIdPipe) callId: string,
  ): Promise<AssistantActionState> {
    return this.assistant.declineAction(user, id, callId);
  }

  /** 应用一批改动(ADR-087):有冲突或被拒绝的项时 applied=false、一项都不写,除非 skipConflicts */
  @Post("changesets/:id/apply")
  @HttpCode(200)
  apply(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Body(new ZodValidationPipe(AssistantApplySchema)) body: z.output<typeof AssistantApplySchema>,
  ): Promise<AssistantApplyResult> {
    return this.changesets.apply(user, id, body);
  }

  @Post("changesets/:id/discard")
  @HttpCode(200)
  discard(@CurrentUser() user: AuthUser, @Param("id", IdPipe) id: string): Promise<AssistantChangeset> {
    return this.changesets.discard(user, id);
  }

  @Post("changesets/:id/undo")
  @HttpCode(200)
  undo(
    @CurrentUser() user: AuthUser,
    @Param("id", IdPipe) id: string,
    @Body(new ZodValidationPipe(AssistantUndoSchema)) body: z.output<typeof AssistantUndoSchema>,
  ): Promise<AssistantUndoResult> {
    return this.changesets.undo(user, id, body.decisions ?? {});
  }
}

@Controller("admin/assistant")
export class AssistantAdminController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly audit: AssistantAudit,
  ) {}

  @Get("runs")
  runs(@Query(new ZodValidationPipe(AssistantAuditQuerySchema)) q: z.output<typeof AssistantAuditQuerySchema>): Promise<AssistantAuditPage> {
    return this.audit.list(q);
  }

  @Get("runs/:id")
  run(@Param("id", IdPipe) id: string): Promise<AssistantAuditRunDetail> {
    return this.audit.detail(id);
  }

  @Get("settings")
  settings(): Promise<AssistantAdminSettings> {
    return this.assistant.adminSettings();
  }

  @Patch("settings")
  patchSettings(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(AssistantSettingsPatchSchema)) body: z.output<typeof AssistantSettingsPatchSchema>,
  ): Promise<AssistantAdminSettings> {
    return this.assistant.patchSettings(user, body);
  }
}
