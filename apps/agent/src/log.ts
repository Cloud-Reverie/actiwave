/**
 * agent 日志(ADR-041):pino JSON 单例,job 日志统一带 jobId/assetId 便于追踪。
 * 级别 env LOG_LEVEL(默认 info)。
 */
import pino from "pino";

const level = (process.env.LOG_LEVEL as pino.Level) ?? "info";

export const logger = pino({ level, base: { service: "actiwave-agent" } });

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
