/**
 * LLM 控制器:admin 管理面(/api/admin/ai/* 渠道、模型、技能、用量与对账、套餐与额度池、保险丝)+ 创作端 skill 执行(/api/creator/projects/:id/ai/:skill)
 * 和我的额度(/api/creator/credits)。
 * 授权:全局 CasbinGuard(admin 有 `*` 通配;creator 域规则迁移已覆盖 /api/creator/projects/*)。
 * skill 执行用 SSE 流式(Fastify 原生 reply),文本增量已滤推理段;结束在账本结算。
 */
import { Body, Controller, Delete, Get, HttpException, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import {
  AiChannelCreateSchema,
  AiChannelUpdateSchema,
  AiModelCopySchema,
  AiModelCreateSchema,
  AiModelUpdateSchema,
  AiSkillUpdateSchema,
  ChannelMonthInputSchema,
  CompensationInputSchema,
  FuseInputSchema,
  GiftInputSchema,
  GiftPreviewInputSchema,
  ImageModelsQuerySchema,
  InitiatorSchema,
  NewUserInputSchema,
  PickOrderInputSchema,
  PlanDetailQuerySchema,
  PlanInputSchema,
  PlanSaveSchema,
  PoolTypeInputSchema,
  PriceSettingsSchema,
  UserPlanInputSchema,
  UserPlanPreviewInputSchema,
  type CompensationInput,
  type FuseInput,
  type GiftInput,
  type ImageModelsQuery,
  type Initiator,
  type NewUserInput,
  type PickOrderInput,
  type PlanInput,
  type PlanSave,
  type PoolTypeInput,
  type PriceSettings,
  type UserPlanInput,
  type UserPlanPreviewInput,
  MonthSchema,
  LedgerQuerySchema,
  MyUsageQuerySchema,
  ReconcileInputSchema,
  UsageReportQuerySchema,
  type ChannelMonthInput,
  type ReconcileInput,
  type AiChannelCreateInput,
  type AiChannelUpdateInput,
  type AiModelCopyInput,
  type AiModelCreateInput,
  type AiModelUpdateInput,
  type AiSkillUpdateInput,
} from "@actiwave/api";
import { streamOrChat, type StreamEvent } from "@actiwave/llm";
import { CodexLinkFallbackQuerySchema } from "@actiwave/api";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService, isLocal, type ChatCandidate } from "./llm.service";
import { AiConfigService } from "./ai-config.service";
import { QuotaService } from "./quota.service";
import { UsageService } from "./usage.service";
import { CreditsService } from "./credits.service";
import { SKILLS } from "./skills";
import { generationSlots, GenerationStream } from "../../common/generation-stream";

const SkillRunSchema = z.object({
  input: z.record(z.string(), z.unknown()).default({}),
});

/** 渠道、模型与技能(ADR-082、ADR-083):后台「渠道」「模型」「技能」页 */
@Controller("admin/ai")
export class AiAdminController {
  constructor(
    private readonly ai: AiConfigService,
    private readonly llm: LlmService,
  ) {}

  @Get("skills")
  listSkills() {
    return this.llm.listSkills();
  }

  @Patch("skills/:skill")
  updateSkill(@Param("skill", new ZodValidationPipe(z.string().min(1).max(100))) skill: string, @Body(new ZodValidationPipe(AiSkillUpdateSchema)) input: AiSkillUpdateInput) {
    return this.llm.updateSkill(skill, input);
  }

  @Get("channels")
  listChannels() {
    return this.ai.listChannels();
  }

  @Post("channels")
  createChannel(@Body(new ZodValidationPipe(AiChannelCreateSchema)) input: AiChannelCreateInput) {
    return this.ai.createChannel(input);
  }

  @Patch("channels/:id")
  updateChannel(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(AiChannelUpdateSchema)) input: AiChannelUpdateInput) {
    return this.ai.updateChannel(id, input);
  }

  @Post("channels/:id/test")
  @HttpCode(200)
  testChannel(@Param("id", new ZodValidationPipe(z.uuid())) id: string) {
    return this.ai.testChannel(id);
  }

  @Delete("channels/:id")
  deleteChannel(@Param("id", new ZodValidationPipe(z.uuid())) id: string) {
    return this.ai.deleteChannel(id);
  }

  @Get("models")
  listModels() {
    return this.ai.listModels();
  }

  @Post("models")
  createModel(@Body(new ZodValidationPipe(AiModelCreateSchema)) input: AiModelCreateInput) {
    return this.ai.createModel(input);
  }

  @Patch("models/:key")
  updateModel(@CurrentUser() user: AuthUser, @Param("key", new ZodValidationPipe(z.string().min(1).max(64))) key: string,
    @Body(new ZodValidationPipe(AiModelUpdateSchema)) input: AiModelUpdateInput) {
    return this.ai.updateModel(key, input, user.id);
  }

  @Get("models/:key/prices")
  modelPrices(@Param("key", new ZodValidationPipe(z.string().min(1).max(64))) key: string) {
    return this.ai.modelPrices(key);
  }

  @Post("models/:key/copy")
  copyModel(@Param("key", new ZodValidationPipe(z.string().min(1).max(64))) key: string, @Body(new ZodValidationPipe(AiModelCopySchema)) input: AiModelCopyInput) {
    return this.ai.copyModel(key, input);
  }

  @Delete("models/:key")
  deleteModel(@Param("key", new ZodValidationPipe(z.string().min(1).max(64))) key: string) {
    return this.ai.deleteModel(key);
  }
}

@Controller("creator/projects")
export class LlmSkillController {
  constructor(
    private readonly llm: LlmService,
    private readonly quota: QuotaService,
  ) {}

  /** skill 列表(创作端展示"AI 助手能做什么") */
  @Get(":id/ai")
  listSkills() {
    return { items: Object.values(SKILLS).map((s) => ({ key: s.key, summary: s.summary })) };
  }

  /** 执行 skill:SSE 流式返回(滤推理段后的正文增量),结束落 usage 流水 */
  @Post(":id/ai/:skill")
  @HttpCode(200)
  async run(
    @CurrentUser() user: AuthUser,
    @Param("id", new ZodValidationPipe(z.uuid())) projectId: string,
    @Param("skill") skill: string,
    @Body(new ZodValidationPipe(SkillRunSchema)) body: { input: Record<string, unknown> },
    @Res() res: FastifyReply,
  ) {
    const def = SKILLS[skill];
    if (!def) {
      res.code(404).send({ message: `未知 skill "${skill}"` });
      return;
    }
    const stream = new GenerationStream(res);
    const fail = (err: unknown) => {
      stream.finish();
      if (stream.signal.aborted) return;
      if (err instanceof HttpException) {
        const body = err.getResponse();
        res.code(err.getStatus()).send(typeof body === "object" ? body : { message: body });
      } else res.code(500).send({ message: err instanceof Error ? err.message : "生成失败" });
    };
    // 归属校验 + 注入作品上下文(叙事根/画风,skill variables 按需消费)
    let project: Awaited<ReturnType<LlmService["ownedProjectContext"]>>, candidates: ChatCandidate[], settings: Awaited<ReturnType<LlmService["skillSettings"]>>;
    try {
      project = await this.llm.ownedProjectContext(user, projectId);
      [candidates, settings] = await Promise.all([this.llm.chatCandidates(skill, { userId: user.id, projectId }), this.llm.skillSettings(skill)]);
    } catch (err) {
      fail(err);
      return;
    }
    // 并发上限(ADR-041):拿不到槽位排队 30s,超时在 SSE 响应头发出前返回 429;走创作者本机的不占名额(ADR-092)
    let release: () => void;
    try {
      release = isLocal(candidates[0]!) ? () => undefined : await generationSlots.acquire(stream.signal);
    } catch (err) {
      stream.finish();
      if (!stream.signal.aborted) res.code(429).send({ message: err instanceof Error ? err.message : "生成并发已达上限" });
      return;
    }
    try {
      const input = { ...body.input, projectId, synopsis: project.synopsis ?? undefined, stylePrompt: project.stylePrompt ?? undefined };
      if (stream.signal.aborted) return;
      try {
        // 渠道确定没收下请求(第一个事件之前就失败)时换下一个模型(ADR-083);一旦开始出字就不换
        const { events, first } = await this.llm.withCandidates(skill, candidates, stream.signal, async (c) => {
          const { req } = this.llm.chatRequest(skill, c, settings, input, stream.signal);
          const operationId = await this.quota.beginChat(c, req, { userId: user.id, projectId, skill });
          const provider = this.quota.meteredProvider(c, { userId: user.id, projectId, skill }, operationId);
          // streamOrChat(ADR-031):模型不支持流式时自动降级为 chat 单 delta 流,消费无感
          const events = streamOrChat(provider, req)[Symbol.asyncIterator]();
          return { events, first: await events.next() };
        });
        stream.open();
        const write = (ev: StreamEvent) => {
          if (ev.type === "delta") stream.write({ type: "delta", text: ev.text });
          else stream.write({ type: "done", usage: ev.usage });
        };
        try {
          if (!first.done) write(first.value);
          for (let next = await events.next(); !next.done; next = await events.next()) write(next.value);
        } finally {
          await events.return?.();
        }
      } catch (err) {
        if (!res.raw.headersSent) {
          const body = err instanceof HttpException ? err.getResponse() : null;
          res.code(err instanceof HttpException ? err.getStatus() : 500).send(body && typeof body === "object" ? body : { message: err instanceof Error ? err.message : '生成失败' });
        } else stream.write({ type: "error", message: err instanceof Error ? err.message : "生成失败" });
      }
    } finally {
      stream.finish();
      release();
    }
  }
}

/** 生成区可选的视频模型(ADR-078) */
@Controller('creator/video-models')
export class CreatorVideoModelsController {
  constructor(private readonly llm: LlmService) {}
  @Get()
  list() { return this.llm.listVideoModels(); }
}

/** 可选的出图模型:AI 图片节点的,或某类设定条目的(?type=character) */
@Controller('creator/image-models')
export class CreatorImageModelsController {
  constructor(private readonly llm: LlmService) {}
  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(ImageModelsQuerySchema)) query: ImageModelsQuery) { return this.llm.listImageModels(user.id, query.type); }
}

/** 写提示词可选的文本模型(分镜改版第 2B 期);有「自带模型」的创作者多一项「我的 Codex（本机）」(ADR-092) */
@Controller('creator/text-models')
export class CreatorTextModelsController {
  constructor(private readonly llm: LlmService) {}
  @Get()
  list(@CurrentUser() user: AuthUser) { return this.llm.listTextModels(user.id); }
}

/** 「我的 Codex」失败时可以改用的平台模型(ADR-092;路径和自带模型的其余接口放在一起) */
@Controller('creator/codex-link')
export class CodexFallbackController {
  constructor(private readonly llm: LlmService) {}
  @Get('fallback')
  fallback(@Query(new ZodValidationPipe(CodexLinkFallbackQuerySchema)) q: z.infer<typeof CodexLinkFallbackQuerySchema>) { return this.llm.platformFallback(q.skill); }
}

/** 用量与对账(ADR-084):后台「用量与对账」各页签 */
@Controller("admin/ai/usage")
export class UsageAdminController {
  constructor(private readonly usage: UsageService) {}
  @Get("overview")
  overview() { return this.usage.overview(); }
  @Get("report")
  report(@Query(new ZodValidationPipe(UsageReportQuerySchema)) q: z.infer<typeof UsageReportQuerySchema>) { return this.usage.report(q); }
  @Get("ledger")
  ledger(@Query(new ZodValidationPipe(LedgerQuerySchema)) q: z.infer<typeof LedgerQuerySchema>) { return this.usage.ledger(q); }
  @Get("ledger/:id")
  detail(@Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.usage.detail(id); }
  @Get("pending")
  pending() { return this.usage.pending(); }
  @Post("pending/:callId")
  @HttpCode(200)
  reconcile(@CurrentUser() user: AuthUser, @Param("callId", new ZodValidationPipe(z.uuid())) callId: string,
    @Body(new ZodValidationPipe(ReconcileInputSchema)) body: ReconcileInput) {
    return this.usage.reconcile(callId, user.id, body);
  }
  @Get("bills")
  bills(@Query(new ZodValidationPipe(z.object({ month: MonthSchema }))) q: { month: string }) { return this.usage.bills(q.month); }
  @Put("bills/:channelId/:month")
  setMonth(@CurrentUser() user: AuthUser, @Param("channelId", new ZodValidationPipe(z.uuid())) channelId: string,
    @Param("month", new ZodValidationPipe(MonthSchema)) month: string,
    @Body(new ZodValidationPipe(ChannelMonthInputSchema)) body: ChannelMonthInput) {
    return this.usage.setMonth(channelId, month, user.id, body);
  }
  @Get("bills/models/:key")
  modelBill(@Param("key", new ZodValidationPipe(z.string().min(1).max(64))) key: string,
    @Query(new ZodValidationPipe(z.object({ month: MonthSchema }))) q: { month: string }) { return this.usage.modelBill(key, q.month); }
  @Post("bills/refresh")
  @HttpCode(200)
  refreshBills() { return this.usage.refreshBills(); }
}

/** 创作端:我的用量明细、作品的 AI 花费(ADR-084) */
@Controller("creator")
export class CreatorUsageController {
  constructor(private readonly usage: UsageService) {}
  @Get("usage")
  mine(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(MyUsageQuerySchema)) q: z.infer<typeof MyUsageQuerySchema>) { return this.usage.myUsage(user.id, q); }
  @Get("projects/:id/ai-spend")
  workSpend(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Query(new ZodValidationPipe(z.object({ days: z.coerce.number().int().min(0).max(3650).default(0) }))) q: { days: number }) {
    return this.usage.workSpend(user.id, id, q.days);
  }
}

/** 套餐与额度池、赠送与补偿、用户的套餐、新用户配置、售价设置、平台保险丝(ADR-085) */
@Controller("admin/ai")
export class CreditsAdminController {
  constructor(private readonly credits: CreditsService) {}
  @Get("plans")
  plans() { return this.credits.plans(); }
  @Post("plans")
  createPlan(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PlanSaveSchema)) body: PlanSave) { return this.credits.createPlan(body, user.id); }
  @Get("plans/:id")
  plan(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @Query(new ZodValidationPipe(PlanDetailQuerySchema)) q: z.infer<typeof PlanDetailQuerySchema>) { return this.credits.plan(id, q); }
  @Post("plans/:id/preview")
  @HttpCode(200)
  previewPlan(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(PlanInputSchema)) body: PlanInput) { return this.credits.previewPlan(id, body); }
  @Put("plans/:id")
  savePlan(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(PlanSaveSchema)) body: PlanSave) {
    return this.credits.savePlan(id, body, user.id);
  }
  @Post("plans/:id/archive")
  @HttpCode(200)
  archivePlan(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.credits.archivePlan(id, user.id); }
  @Post("plans/:id/restore")
  @HttpCode(200)
  restorePlan(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.credits.restorePlan(id, user.id); }

  @Get("pool-types")
  poolTypes() { return this.credits.poolTypes(); }
  @Post("pool-types")
  createPoolType(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PoolTypeInputSchema)) body: PoolTypeInput) { return this.credits.createPoolType(body, user.id); }
  @Patch("pool-types/:id")
  updatePoolType(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(PoolTypeInputSchema)) body: PoolTypeInput) {
    return this.credits.updatePoolType(id, body, user.id);
  }
  @Post("pool-types/:id/archive")
  @HttpCode(200)
  archivePoolType(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.credits.archivePoolType(id, user.id); }
  @Post("pool-types/:id/restore")
  @HttpCode(200)
  restorePoolType(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.credits.restorePoolType(id, user.id); }
  @Put("pick-orders/:initiator")
  setPickOrder(@CurrentUser() user: AuthUser, @Param("initiator", new ZodValidationPipe(InitiatorSchema)) initiator: Initiator,
    @Body(new ZodValidationPipe(PickOrderInputSchema)) body: PickOrderInput) {
    return this.credits.setPickOrder(initiator, body.poolTypeIds, user.id);
  }

  @Get("gifts")
  gifts() { return this.credits.gifts(); }
  @Post("gifts/preview")
  @HttpCode(200)
  previewGift(@Body(new ZodValidationPipe(GiftPreviewInputSchema)) body: Omit<GiftInput, "reason">) { return this.credits.previewGift(body); }
  @Post("gifts")
  sendGift(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(GiftInputSchema)) body: GiftInput) { return this.credits.sendGift(body, user.id); }
  @Post("gifts/:changeId/revoke")
  @HttpCode(200)
  revokeGift(@CurrentUser() user: AuthUser, @Param("changeId", new ZodValidationPipe(z.uuid())) changeId: string,
    @Body(new ZodValidationPipe(z.object({ reason: z.string().trim().min(2, "请填写原因").max(500) }))) body: { reason: string }) {
    return this.credits.revokeGift(changeId, body.reason, user.id);
  }

  @Get("users/:id/credits")
  userCredits(@Param("id", new ZodValidationPipe(z.uuid())) id: string) { return this.credits.userCredits(id); }
  @Post("users/:id/compensation")
  @HttpCode(200)
  compensate(@CurrentUser() user: AuthUser, @Param("id", new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(CompensationInputSchema)) body: CompensationInput) {
    return this.credits.compensate(id, body, user.id);
  }
  @Post("user-plans/preview")
  @HttpCode(200)
  previewUserPlan(@Body(new ZodValidationPipe(UserPlanPreviewInputSchema)) body: UserPlanPreviewInput) { return this.credits.previewUserPlan(body); }
  @Put("user-plans")
  setUserPlan(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(UserPlanInputSchema)) body: UserPlanInput) { return this.credits.setUserPlan(body, user.id); }

  @Get("new-user")
  newUser() { return this.credits.newUser(); }
  @Put("new-user")
  setNewUser(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NewUserInputSchema)) body: NewUserInput) { return this.credits.setNewUser(body, user.id); }
  @Get("price-settings")
  priceSettings() { return this.credits.priceSettings(); }
  @Put("price-settings")
  setPriceSettings(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PriceSettingsSchema)) body: PriceSettings) {
    return this.credits.setPriceSettings(body, user.id);
  }
  @Get("fuse")
  fuse() { return this.credits.fuse(); }
  @Put("fuse")
  setFuse(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(FuseInputSchema)) body: FuseInput) { return this.credits.setFuse(body, user.id); }
}

/** 创作端:我的点数(顶栏胶囊、「我的额度」、生成前选额度池) */
@Controller("creator/credits")
export class CreatorCreditsController {
  constructor(private readonly credits: CreditsService) {}
  @Get()
  mine(@CurrentUser() user: AuthUser) { return this.credits.myCredits(user.id); }
}
