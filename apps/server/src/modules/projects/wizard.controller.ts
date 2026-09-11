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
import { WizardService, type WizardGenerateEvent } from "./wizard.service";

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
    res.raw.setHeader("content-type", "text/event-stream");
    res.raw.setHeader("cache-control", "no-cache");
    res.raw.setHeader("connection", "keep-alive");
    res.raw.flushHeaders?.();
    const write = (ev: WizardGenerateEvent): void => {
      res.raw.write(`data: ${JSON.stringify(ev)}\n\n`);
    };
    const heartbeat = setInterval(() => write({ type: "ping" }), 15_000);
    try {
      await this.wizard.generate(user, input, write);
    } catch (err) {
      write({ type: "error", message: err instanceof Error ? err.message : "生成失败,请重试" });
    } finally {
      clearInterval(heartbeat);
      res.raw.end();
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
