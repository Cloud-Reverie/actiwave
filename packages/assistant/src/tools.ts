/**
 * 能力注册表的公共部分(方案「能力体系」):工具的名称、说明、参数模式、分级。
 * 参数模式用 zod 写,z.toJSONSchema 生成给模型看的 JSON Schema;内核按它校验,处理函数里再用同一份 zod 校验一次。
 * 处理函数在 server 的小秘书模块里(要读库、调领域服务);读类工具的逻辑是纯函数,放在 ./read-tools。
 */
import { z } from "zod";

/**
 * 分级:read 读,直接执行、可并行;stage 暂存,只进暂存区、顺序执行;
 * confirm 需确认(花钱的动作);interactive 交互(提问、备忘)
 */
export type ToolTier = "read" | "stage" | "confirm" | "interactive";

export interface ToolSpec<I = unknown> {
  name: string;
  /** 给人看的名字(进度条目) */
  label: string;
  /** 写给模型的说明:何时用、何时不用、参数含义、返回什么 */
  description: string;
  tier: ToolTier;
  input: z.ZodType<I>;
}

/** 工具执行的结果:给模型的文本、给人看的一行摘要、给界面的细节 */
export interface ToolOutput {
  text: string;
  summary: string;
  details?: unknown;
  isError?: boolean;
}

/** 工具出错:作为出错的工具结果还给模型,附上可以照着改的提示 */
export class ToolInputError extends Error {}

export function toolError(message: string): ToolOutput {
  return { text: message, summary: message, isError: true };
}

/** zod → 给模型看的 JSON Schema(去掉 $schema 头,工具定义更短也更稳定) */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-7", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  const { $schema: _drop, ...rest } = json;
  return rest;
}

/** 参数再校验一次;不合格时给出能照着改的错误 */
export function parseInput<I>(spec: ToolSpec<I>, args: unknown): I {
  const parsed = spec.input.safeParse(args ?? {});
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "参数"}:${i.message}`).join(";");
  throw new ToolInputError(`参数不对(${first})。请按工具说明里的参数重新调用。`);
}
