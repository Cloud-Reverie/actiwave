/**
 * 全局异常过滤器(ADR-041):
 * - HttpException 保持原 status 与响应体(含 zod 管道的 {message, issues});
 * - Fastify 原生错误(如 multipart 超限 413、body 解析 400)按其 statusCode 透传消息;
 * - 未知异常统一 500 {message:"服务器开小差了"},完整堆栈只进日志不外泄;
 * - 5xx error 级留痕(reqId + path + stack),是排障与将来告警的数据源。
 */
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { currentReqId } from "../log";

type FastifyLikeError = { statusCode?: unknown; message?: unknown };

/** 从任意异常上取 HTTP 状态码(Fastify 系带 statusCode,Nest 系走 HttpException) */
function statusOf(exception: unknown): number | null {
  if (exception instanceof HttpException) return exception.getStatus();
  const e = exception as FastifyLikeError;
  if (typeof e?.statusCode === "number" && e.statusCode >= 400 && e.statusCode <= 599) {
    return e.statusCode;
  }
  return null;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<FastifyReply>();
    const req = host.switchToHttp().getRequest<{ method?: string; url?: string }>();
    const where = `${req.method ?? ""} ${req.url ?? ""}`;

    const status = statusOf(exception);
    if (status !== null) {
      const payload =
        exception instanceof HttpException
          ? // 构造函数传对象时 getResponse() 即响应体;传字符串时包成 {message}
            (() => {
              const body = exception.getResponse();
              return typeof body === "string" ? { message: body } : (body as Record<string, unknown>);
            })()
          : { message: (exception as FastifyLikeError).message ?? "请求失败" };
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `HTTP ${status} ${where} reqId=${currentReqId() ?? "-"} ${String((exception as FastifyLikeError).message)}`,
        );
      }
      // 错误响应恒为 JSON:路由可能已设过其他 content-type(如 docs 页 text/html),
      // 不重置会让 Fastify 按 text/html 序列化对象失败转 500
      void res
        .status(status)
        .header("content-type", "application/json; charset=utf-8")
        .send(payload);
      return;
    }

    const err = exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(
      `未处理异常 ${where} reqId=${currentReqId() ?? "-"}: ${err.message}\n${err.stack ?? ""}`,
    );
    void res
      .status(500)
      .header("content-type", "application/json; charset=utf-8")
      .send({ message: "服务器开小差了,请稍后再试" });
  }
}
