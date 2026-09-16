/**
 * builder 日志(ADR-041):pino JSON 单例,构建任务日志统一带 jobId/projectId。
 * 级别 env LOG_LEVEL(默认 info)。
 */
import pino from "pino";

const level = (process.env.LOG_LEVEL as pino.Level) ?? "info";

export const logger = pino({ level, base: { service: "actiwave-builder" } });

export const log = {
  debug: (msg: string, extra?: Record<string, unknown>) =>
    logger.debug(extra ?? {}, msg),
  info: (msg: string, extra?: Record<string, unknown>) =>
    logger.info(extra ?? {}, msg),
  warn: (msg: string, extra?: Record<string, unknown>) =>
    logger.warn(extra ?? {}, msg),
  error: (msg: string, extra?: Record<string, unknown>) =>
    logger.error(extra ?? {}, msg),
};
