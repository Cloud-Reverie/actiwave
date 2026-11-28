/**
 * 图鉴、结局与章节结算文字的 AI 起草(ADR-063 C4、C7,ADR-064 E3):/api/creator/projects/:id/ai/{codex-entry,codex-labels,ending-hint,echoes,recap}。
 * 静态路径优先于 LlmSkillController 的 ai/:skill(find-my-way 静态段优先)。
 */
import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { CodexEntryDraftRequestSchema, CodexLabelsDraftRequestSchema, EchoesDraftRequestSchema, EndingHintDraftRequestSchema, RecapDraftRequestSchema } from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { DraftsService } from "./drafts.service";

@Controller("creator/projects/:id/ai")
export class DraftsController {
  constructor(private readonly drafts: DraftsService) {}

  @Post("codex-entry")
  @HttpCode(200)
  codexEntry(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(CodexEntryDraftRequestSchema)) input: z.output<typeof CodexEntryDraftRequestSchema>,
  ) {
    return this.drafts.codexEntry(user, projectId, input);
  }

  @Post("codex-labels")
  @HttpCode(200)
  codexLabels(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(CodexLabelsDraftRequestSchema)) input: z.output<typeof CodexLabelsDraftRequestSchema>,
  ) {
    return this.drafts.codexLabels(user, projectId, input);
  }

  @Post("ending-hint")
  @HttpCode(200)
  endingHint(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(EndingHintDraftRequestSchema)) input: z.output<typeof EndingHintDraftRequestSchema>,
  ) {
    return this.drafts.endingHint(user, projectId, input);
  }

  @Post("echoes")
  @HttpCode(200)
  echoes(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(EchoesDraftRequestSchema)) input: z.output<typeof EchoesDraftRequestSchema>,
  ) {
    return this.drafts.echoes(user, projectId, input);
  }

  @Post("recap")
  @HttpCode(200)
  recap(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Body(new ZodValidationPipe(RecapDraftRequestSchema)) input: z.output<typeof RecapDraftRequestSchema>,
  ) {
    return this.drafts.recap(user, projectId, input);
  }
}
