import { Body, Controller, Post, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import {
  WizardPolishInputSchema,
  WizardGenerateInputSchema,
  WizardCreateInputSchema,
  type WizardPolishInput,
  type WizardPolishResult,
  type WizardCreateInput,
  type WizardGenerateInput,
} from "@actiwave/api";
import { CurrentUser, type AuthUser } from "../../common/decorators/current-user.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { GenerationStream } from "../../common/generation-stream";
import { LocalModelError } from "../codex-link/local-text";
import { WizardService } from "./wizard.service";

/**
 * 新建项目 AI 引导向导(ADR-038):/api/creator/projects/wizard*。
 * 路径含静态段 wizard,Fastify radix 静态段优先于 :id 参数,不会被 ProjectsController 的
 * 通配路由抢匹配。授权:全局 CasbinGuard(creator 层 /api/creator/projects/* POST 已覆盖)。
 */
@Controller("creator/projects/wizard")
export class WizardController {
  constructor(private readonly wizard: WizardService) {}

  @Post("polish")
  polish(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(WizardPolishInputSchema)) input: WizardPolishInput,
  ): Promise<WizardPolishResult> {
    return this.wizard.polish(user, input);
  }

  /** SSE:阶段事件 + 15s 心跳(两段 skill 各 30~90s,防空闲掐断,ADR-032 基建);失败不自动重试 */
  @Post("generate")
  async generate(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(WizardGenerateInputSchema)) input: WizardGenerateInput,
    @Res() res: FastifyReply,
  ): Promise<void> {
    const stream = new GenerationStream(res);
    let release: (() => void) | undefined;
    try {
      try {
        release = await this.wizard.slot(user, stream.signal);
      } catch (err) {
        if (!stream.signal.aborted) res.code(429).send({ message: err instanceof Error ? err.message : "生成并发已达上限" });
        return;
      }
      if (stream.signal.aborted) return;
      stream.open();
      try {
        await this.wizard.generate(user, input, ev => stream.write(ev), stream.signal);
      } catch (err) {
        // 「我的 Codex」失败(ADR-092)带上原因,网页给「重试」和「改用平台模型」
        const local = err instanceof LocalModelError ? { code: "local_model", reason: err.reason, skill: err.skill } : {};
        stream.write({ type: "error", message: err instanceof Error ? err.message : "生成失败,请重试", ...local });
      }
    } finally {
      stream.finish();
      release?.();
    }
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(WizardCreateInputSchema)) input: WizardCreateInput,
  ): Promise<{ id: string }> {
    return this.wizard.create(user, input);
  }
}
