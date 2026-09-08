/** 适配器内部共用:超时组合与中断错误转可读消息(不进公共出口) */

/** 组合调用方 signal 与超时:任一触发即中断(慢/挂死请求不能无限占着任务) */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timer = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

/** 中断类错误转可读消息(DOMException 裸 message 对用户不可读) */
export function friendlyAbort(err: unknown, ms: number): Error {
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return new Error(`生成请求超时(${Math.round(ms / 1000)}s),请重试`);
  }
  return err instanceof Error ? err : new Error(String(err));
}
