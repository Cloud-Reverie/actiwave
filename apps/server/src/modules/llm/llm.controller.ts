/**
 * LLM 控制器:admin 管理面(/api/admin/llm/*)+ 创作端 skill 执行(/api/creator/projects/:id/ai/:skill)。
 * 授权:全局 CasbinGuard(admin 有 `*` 通配;creator 域规则迁移已覆盖 /api/creator/projects/*)。
 * skill 执行用 SSE 流式(Fastify 原生 reply),文本增量已滤推理段;结束写 usage 流水。
 */
import { Body, Controller, Delete, Get, HttpException, HttpCode, Param, Patch, Post, Put, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { BudgetControlInputSchema, BudgetLimitInputSchema, BudgetReconcileSchema, LLM_PROVIDER_TYPES, LlmModelCreatorSchema, ModelPricingSchema, type LlmModelCreatorInput } from "@actiwave/api";
import { streamOrChat } from "@actiwave/llm";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { SKILLS, buildMessages } from "./skills";
import { generationSlots, GenerationStream } from "../../common/generation-stream";

const ProviderCreateSchema = z.object({
  name: z.string().min(1).max(50),
  type: z.enum(LLM_PROVIDER_TYPES),
  baseUrl: z.string().min(1),
  apiKey: z.string().min(1).max(200),
});

const ModelCreateSchema = z.object({
  providerId: z.string().uuid(),
  model: z.string().min(1).max(100),
  modality: z.enum(["chat", "image", "audio", "video", "embedding"]).default("chat"),
});

const RouteSetSchema = z.object({
  skill: z.string().min(1).max(100),
  modelId: z.string().uuid(),
  maxTokens: z.number().int().min(16).max(32000).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const SkillRunSchema = z.object({
  input: z.record(z.string(), z.unknown()).default({}),
});

const SkillSetSchema = z.object({
  systemBackground: z.string().max(20000).nullable().optional(),
  systemOutput: z.string().max(20000).nullable().optional(),
  systemForbidden: z.string().max(20000).nullable().optional(),
  jsonFieldDescs: z.record(z.string(), z.string().max(20000)).nullable().optional(),
  examplePos: z.string().max(20000).nullable().optional(),
  exampleNeg: z.string().max(20000).nullable().optional(),
  userTemplate: z.string().max(20000).nullable().optional(),
  format: z.enum(["text", "json"]).nullable().optional(),
  maxTokens: z.number().int().min(16).max(32000).nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
});

@Controller("admin/llm")
export class LlmAdminController {
  constructor(
    private readonly llm: LlmService,
    private readonly quota: QuotaService,
  ) {}

  @Get("providers")
  listProviders() {
    return this.llm.listProviders();
  }

  @Post("providers")
  createProvider(@Body(new ZodValidationPipe(ProviderCreateSchema)) input: { name: string; type: string; baseUrl: string; apiKey: string }) {
    return this.llm.createProvider(input);
  }

  @Patch("providers/:id")
  toggleProvider(@Param("id", new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(z.object({ enabled: z.boolean() }))) body: { enabled: boolean }) {
    return this.llm.toggleProvider(id, body.enabled);
  }

  @Delete("providers/:id")
  deleteProvider(@Param("id", new ZodValidationPipe(z.uuid())) id: string) {
    return this.llm.deleteProvider(id);
  }

  @Get("models")
  listModels() {
    return this.llm.listModels();
  }

  @Post("models")
  registerModel(@Body(new ZodValidationPipe(ModelCreateSchema)) input: { providerId: string; model: string; modality: "chat" | "image" | "audio" | "video" | "embedding" }) {
    return this.llm.registerModel(input);
  }

  @Get("routes")
  listRoutes() {
    return this.llm.listRoutes();
  }

  @Put("routes")
  setRoute(@Body(new ZodValidationPipe(RouteSetSchema)) input: { skill: string; modelId: string; maxTokens?: number; temperature?: number }) {
    return this.llm.setRoute(input);
  }

  @Get("usage")
  listUsage() {
    return this.llm.listUsage();
  }

  /** 配额面板(ADR-041):启用窗口 + 平台窗口当前消耗 */
  @Get("budgets")
  async budgets() {
    return this.quota.snapshot();
  }

  @Put("budgets")
  setBudget(@Body(new ZodValidationPipe(BudgetLimitInputSchema)) body: z.infer<typeof BudgetLimitInputSchema>) {
    return this.quota.setLimit(body);
  }

  @Get('reconciliation')
  reconciliation() { return this.quota.unresolved(); }
  @Post('reconciliation/:operationId')
  @HttpCode(200)
  reconcile(@CurrentUser() user: AuthUser, @Param('operationId', new ZodValidationPipe(z.uuid())) operationId: string,
    @Body(new ZodValidationPipe(BudgetReconcileSchema)) body: z.infer<typeof BudgetReconcileSchema>) {
    return this.quota.reconcile({ ...body, operationId, actorId: user.id });
  }
  @Put('budget-control')
  budgetControl(@Body(new ZodValidationPipe(BudgetControlInputSchema)) body: z.infer<typeof BudgetControlInputSchema>) { return this.quota.control(body); }
  @Patch('models/:id/creator')
  modelCreator(@Param('id', new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(LlmModelCreatorSchema)) body: LlmModelCreatorInput) {
    return this.llm.setModelCreator(id, body);
  }
  @Patch('models/:id/pricing')
  modelPricing(@Param('id', new ZodValidationPipe(z.uuid())) id: string, @Body(new ZodValidationPipe(ModelPricingSchema)) body: z.infer<typeof ModelPricingSchema>) {
    return this.llm.setPricing(id, body);
  }

  @Get("skills")
  listSkills() {
    return this.llm.listSkills();
  }

  @Put("skills/:skill")
  setSkill(
    @Param("skill", new ZodValidationPipe(z.string().min(1).max(100))) skill: string,
    @Body(new ZodValidationPipe(SkillSetSchema)) input: {
      systemBackground?: string | null;
      systemOutput?: string | null;
      systemForbidden?: string | null;
      jsonFieldDescs?: Record<string, string> | null;
      examplePos?: string | null;
      exampleNeg?: string | null;
      userTemplate?: string | null;
      format?: string | null;
      maxTokens?: number | null;
      temperature?: number | null;
    },
  ) {
    return this.llm.setSkillOverride({ skill, ...input });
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
    // 并发上限(ADR-041):拿不到槽位排队 30s,超时在 SSE 响应头发出前返回 429
    const stream = new GenerationStream(res);
    let release: () => void;
    try {
      release = await generationSlots.acquire(stream.signal);
    } catch (err) {
      stream.finish();
      if (!stream.signal.aborted) res.code(429).send({ message: err instanceof Error ? err.message : "生成并发已达上限" });
      return;
    }
    try {
      // 归属校验 + 注入作品上下文(叙事根/画风,skill variables 按需消费)
      const project = await this.llm.ownedProjectContext(user, projectId);
      const [resolved, override] = await Promise.all([this.llm.resolve(skill), this.llm.getSkillOverride(skill)]);
      const messages = buildMessages(def, override, { ...body.input, projectId, synopsis: project.synopsis ?? undefined, stylePrompt: project.stylePrompt ?? undefined });
      if (stream.signal.aborted) return;
      try {
        // 参数三级优先(ADR-032):skill 覆盖 > 路由 > 代码默认
        const req = this.llm.fitRequest(resolved.provider, resolved.model, skill, {
          model: resolved.model,
          signal: stream.signal,
          messages,
          maxTokens: override?.maxTokens ?? resolved.maxTokens ?? def.maxTokens,
          temperature:
            override?.temperature != null ? override.temperature / 100 : resolved.temperature ?? def.temperature,
        });
        const operationId = await this.quota.beginChat(resolved, req, { userId: user.id, projectId, skill });
        const provider = this.quota.meteredProvider(resolved, { userId: user.id, projectId, skill }, operationId);
        stream.open();
        // streamOrChat(ADR-031):模型不支持流式时自动降级为 chat 单 delta 流,消费无感
        for await (const ev of streamOrChat(provider, req)) {
          if (ev.type === "delta") {
            stream.write({ type: "delta", text: ev.text });
          } else {
            stream.write({ type: "done", usage: ev.usage });

          }
        }
      } catch (err) {
        if (!res.raw.headersSent) res.code(err instanceof HttpException ? err.getStatus() : 500).send({ message: err instanceof Error ? err.message : '生成失败' });
        else stream.write({ type: "error", message: err instanceof Error ? err.message : "生成失败" });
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

/** AI 图片节点可选的出图模型 */
@Controller('creator/image-models')
export class CreatorImageModelsController {
  constructor(private readonly llm: LlmService) {}
  @Get()
  list() { return this.llm.listImageModels(); }
}

/** 写提示词可选的文本模型(分镜改版第 2B 期) */
@Controller('creator/text-models')
export class CreatorTextModelsController {
  constructor(private readonly llm: LlmService) {}
  @Get()
  list() { return this.llm.listTextModels(); }
}

@Controller('creator/tasks')
export class CreatorQuotaController {
  constructor(private readonly quota: QuotaService) {}
  @Get('quota')
  quotaSnapshot(@CurrentUser() user: AuthUser) { return this.quota.snapshot(user.id); }
}
