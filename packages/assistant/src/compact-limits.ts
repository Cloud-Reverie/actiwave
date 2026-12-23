/**
 * 上下文长度和压缩阈值的规则(ADR-093):后台「模型」页的校验和提示、服务端算实际用的值共用,所以单独一个文件,经 contract 入口进契约。
 * 单位都是 token。两项都按模型填,可以留空:上下文长度留空用平台认得的值,压缩阈值留空按上下文长度自动算。
 */

/** 不知道模型的上下文长度时按这个算(保守) */
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const CONTEXT_WINDOW_MIN = 4_000;
export const CONTEXT_WINDOW_MAX = 10_000_000;

/** 再低就没有意义:系统提示、工具定义和作品概况就有两万多 */
export const COMPACT_THRESHOLD_MIN = 40_000;
/** 自动算的阈值不超过这么多:每一步都要把整个对话重新发一遍,窗口再大也不该由着它涨 */
const AUTO_THRESHOLD_CAP = 150_000;
const AUTO_THRESHOLD_SHARE = 0.6;
/** 手填的阈值最多占上下文长度的几成:剩下的要装得下压缩之前的那一步和它的回答 */
const MAX_THRESHOLD_SHARE = 0.8;

/** 没填阈值时用的值:上下文长度的六成,最多 15 万 */
export function autoCompactThreshold(contextWindow: number): number {
  return Math.min(AUTO_THRESHOLD_CAP, Math.floor(contextWindow * AUTO_THRESHOLD_SHARE));
}

/** 手填的阈值合不合适;合适返回 null */
export function compactThresholdProblem(threshold: number, contextWindow: number): string | null {
  const max = Math.floor(contextWindow * MAX_THRESHOLD_SHARE);
  if (threshold < COMPACT_THRESHOLD_MIN) return `压缩阈值不能低于 ${COMPACT_THRESHOLD_MIN}`;
  if (threshold > max) return `压缩阈值不能超过上下文长度的八成（${max}）`;
  return null;
}
