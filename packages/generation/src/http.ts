/** 适配器内部共用:超时组合与中断错误转可读消息(不进公共出口) */

/** 组合调用方 signal 与超时:任一触发即中断(慢/挂死请求不能无限占着任务) */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timer = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

/** 中断类错误转可读消息(DOMException 裸 message 对用户不可读) */
export function friendlyAbort(err: unknown, ms: number): Error {
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
    // 保留超时的 name 和原错误:渠道健康把超时算作渠道的毛病(ADR-082),调用方自己取消的不算
    return Object.assign(new Error(`生成请求超时(${Math.round(ms / 1000)}s),请重试`, { cause: err }), err.name === "TimeoutError" ? { name: "TimeoutError" } : {});
  }
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * 渠道回了非 2xx(ADR-082):带上 HTTP 状态码,渠道健康按它判断(429、5xx 算渠道的毛病,其余 4xx 算请求的问题)。
 */
export class ChannelHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ChannelHttpError";
  }
}
