/**
 * 小秘书接口(ADR-086):/api/creator/assistant/* 创作者自己的对话与运行,/api/admin/assistant/settings 后台设置。
 * 发起一轮立即返回运行记录;过程从 runs/:id/events 的事件流里看,断线带 after 重连补发。
 */
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { z } from "zod";
import {
  AssistantApplySchema, AssistantUndoSchema, type AssistantApplyResult, type AssistantChangeset, type AssistantUndoResult,
  AssistantEventsQuerySchema, AssistantPrefsPatchSchema, AssistantRunCreateSchema, AssistantSettingsPatchSchema,
  AssistantThreadCreateSchema, AssistantThreadListQuerySchema, AssistantThreadPatchSchema,
  type AssistantAdminSettings, type AssistantRun, type AssistantStatus, type AssistantThread, type AssistantThreadDetail,
} from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { GenerationStream } from "../../common/generation-stream";
import { AssistantService } from "./assistant.service";
import { ChangesetService } from "./changesets";

const IdPipe = new ZodValidationPipe(z.uuid());

@Controller("creator/assistant")
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly changesets: ChangesetService,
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

  @Get("threads")
  threads(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(AssistantThreadListQuerySchema)) query: z.output<typeof AssistantThreadListQuerySchema>,
  ): Promise<{ items: AssistantThread[] }> {
    return this.assistant.listThreads(user, query.projectId);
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
  constructor(private readonly assistant: AssistantService) {}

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
