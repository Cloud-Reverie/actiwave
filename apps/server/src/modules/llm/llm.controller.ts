/**
 * LLM 控制器:admin 管理面(/api/admin/llm/*)+ 创作端 skill 执行(/api/creator/projects/:id/ai/:skill)。
 * 授权:全局 CasbinGuard(admin 有 `*` 通配;creator 域规则迁移已覆盖 /api/creator/projects/*)。
 * skill 执行用 SSE 流式(Fastify 原生 reply),文本增量已滤推理段;结束写 usage 流水。
 */
import { Body, Controller, Delete, Get, HttpException, Param, Patch, Post, Put, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { streamOrChat } from "@actiwave/llm";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { LlmService } from "./llm.service";
import { QuotaService } from "./quota.service";
import { SKILLS, buildMessages } from "./skills";
import { Semaphore } from "../../common/semaphore";

/** SSE 生成并发上限(ADR-041):LLM 并发取决于前端触发量,进程内限流兜底 */
const sseSlots = new Semaphore(4, 30_000);

const ProviderCreateSchema = z.object({
  name: z.string().min(1).max(50),
  type: z.enum(["minimax", "mock"]),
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
    return { items: await this.quota.snapshot() };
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
    // 成本闸门(ADR-041):超限直接 403/503(不是 SSE 错误事件,前端按普通失败处理)
    try {
      await this.quota.assertAllowed(user.id);
    } catch (err) {
      res.code(err instanceof HttpException ? err.getStatus() : 500).send({
        message: err instanceof Error ? err.message : "额度检查失败",
      });
      return;
    }
    // 并发上限(ADR-041):拿不到槽位排队 30s,超时拒绝(仍走 SSE error 事件语义)
    let release: () => void;
    try {
      release = await sseSlots.acquire();
    } catch (err) {
      res.code(429).send({ message: err instanceof Error ? err.message : "生成并发已达上限" });
      return;
    }
    try {
    // 归属校验 + 注入作品上下文(叙事根/画风,skill variables 按需消费)
    const project = await this.llm.ownedProjectContext(user, projectId);
    const [resolved, override] = await Promise.all([this.llm.resolve(skill), this.llm.getSkillOverride(skill)]);
    const messages = buildMessages(def, override, { ...body.input, projectId, synopsis: project.synopsis ?? undefined, stylePrompt: project.stylePrompt ?? undefined });
    res.raw.setHeader("content-type", "text/event-stream");
    res.raw.setHeader("cache-control", "no-cache");
    res.raw.setHeader("connection", "keep-alive");
    res.raw.flushHeaders?.();
    try {
      // 参数三级优先(ADR-032):skill 覆盖 > 路由 > 代码默认
      const req = this.llm.fitRequest(resolved.provider, resolved.model, skill, {
        model: resolved.model,
        messages,
        maxTokens: override?.maxTokens ?? resolved.maxTokens ?? def.maxTokens,
        temperature:
          override?.temperature != null ? override.temperature / 100 : resolved.temperature ?? def.temperature,
      });
      // streamOrChat(ADR-031):模型不支持流式时自动降级为 chat 单 delta 流,消费无感
      for await (const ev of streamOrChat(resolved.provider, req)) {
        if (ev.type === "delta") {
          res.raw.write(`data: ${JSON.stringify({ type: "delta", text: ev.text })}\n\n`);
        } else {
          res.raw.write(`data: ${JSON.stringify({ type: "done", usage: ev.usage })}\n\n`);
          if (ev.usage) {
            void this.llm.recordUsage({
              userId: user.id,
              projectId,
              skill,
              model: resolved.model,
              promptTokens: ev.usage.promptTokens,
              completionTokens: ev.usage.completionTokens,
            });
          }
        }
      }
    } catch (err) {
      res.raw.write(`data: ${JSON.stringify({ type: "error", message: err instanceof Error ? err.message : "生成失败" })}\n\n`);
    }
    res.raw.end();
    } finally {
      release();
    }
  }
}
