/**
 * 创作端 AI 文字(起草、翻译)的同步调用:占一个生成并发位,跑一次结构化 skill,
 * 错误统一成创作端能直接显示的提示。预算预占由 runSkillOnce 的计量 provider 负责。
 */
import { BadGatewayException, HttpException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import type { ZodType } from "zod";
import { AnthropicRefusalError } from "@actiwave/llm";
import { log } from "../../common/log";
import type { LlmService } from "./llm.service";
import type { CallOwner } from "./quota.service";

export async function runDraftSkill<T>(
  llm: LlmService,
  skill: string,
  input: Record<string, unknown>,
  opts: { userId: string; projectId: string; schema: ZodType<T>; what?: string; signal?: AbortSignal; origin?: CallOwner["origin"]; originRef?: string; platform?: boolean },
): Promise<T> {
  const what = opts.what ?? "AI 起草";
  const release = await llm.textSlot(skill, { userId: opts.userId, origin: opts.origin, originRef: opts.originRef, platform: opts.platform }, opts.signal).catch((err: unknown) => {
    throw new HttpException(err instanceof Error ? err.message : "生成并发已达上限", 429);
  });
  try {
    const by = { ...(opts.origin ? { origin: opts.origin, originRef: opts.originRef } : {}), ...(opts.platform ? { platform: true } : {}) };
    return (await llm.runSkillOnce(skill, input, { userId: opts.userId, projectId: opts.projectId, schema: opts.schema, signal: opts.signal, ...by })).data;
  } catch (err) {
    if (err instanceof NotFoundException) throw new ServiceUnavailableException(`${what}暂未开放(管理员尚未配置模型)`);
    if (err instanceof HttpException) throw err;
    if (err instanceof AnthropicRefusalError) throw new UnprocessableEntityException("模型拒绝了这次请求,请调整内容后重试");
    log.warn(`${skill} 失败: ${err instanceof Error ? err.message : String(err)}`, { projectId: opts.projectId });
    throw new BadGatewayException(`${what}失败,请稍后重试`);
  } finally {
    release();
  }
}
