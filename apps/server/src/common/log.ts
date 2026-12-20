/**
 * 共享日志(ADR-041):pino JSON 单例 + 请求上下文(reqId)贯穿。
 * - Nest 侧请求日志由 nestjs-pino 负责(同格式,见 app.setup/main);
 * - 业务代码(含非 DI 的 infra/工具)用本模块 `log.*`,自动附带当前请求 reqId,
 *   与请求日志行同一 grep 键串起全链路(wizard SSE 三段 skill 是主要受益方);
 * - ALS 上下文由 app.setup 注册的中间件建立(next 包在 run 内,后续全部挂起链路可读)。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import pino from "pino";
import { env } from "../config";

/** 请求上下文:reqId 串日志;aiRoute = platform 是网页的「改用平台模型」(这次文字调用不走创作者本机,ADR-092) */
export const requestContext = new AsyncLocalStorage<{ reqId: string; aiRoute?: "platform" }>();

/** 非 Nest 管辖代码共用的 pino 实例(与 nestjs-pino 同 base 配置,输出可混排) */
export const logger = pino({
  level: env.LOG_LEVEL,
  // 小秘书 worker 进程把它设成 actiwave-assistant(worker-env.ts)
  base: { service: process.env.LOG_SERVICE ?? "actiwave-server" },
});

/** 当前请求 reqId(无请求上下文返回 null:启动期/后台任务/测试) */
export function currentReqId(): string | null {
  return requestContext.getStore()?.reqId ?? null;
}

type Level = "debug" | "info" | "warn" | "error";

function emit(level: Level, msg: string, extra?: Record<string, unknown>): void {
  const reqId = requestContext.getStore()?.reqId;
  logger[level]({ ...(reqId ? { reqId } : {}), ...(extra ?? {}) }, msg);
}

/** 业务日志入口:替代裸 console.*,自动带 reqId */
export const log = {
  debug: (msg: string, extra?: Record<string, unknown>) => emit("debug", msg, extra),
  info: (msg: string, extra?: Record<string, unknown>) => emit("info", msg, extra),
  warn: (msg: string, extra?: Record<string, unknown>) => emit("warn", msg, extra),
  error: (msg: string, extra?: Record<string, unknown>) => emit("error", msg, extra),
};
