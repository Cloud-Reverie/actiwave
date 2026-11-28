/**
 * 不写请求日志的路由:健康检查(容器 30s 一探会刷屏)与游玩埋点(ADR-062 承诺不记 IP,请求日志带来源地址;P-97)。
 * nestjs-pino 的中间件挂在全局前缀下,middie 会把 req.url 的前缀剥掉(/api/health → /health),
 * 完整路径在 originalUrl,所以先看它。
 */
const QUIET = [/^\/api\/health(\/deep)?(\?|$)/, /^\/api\/works\/[^/?]+\/events(\?|$)/];

export function isQuietRequest(req: { url?: string; originalUrl?: string }): boolean {
  const url = req.originalUrl ?? req.url ?? "";
  return QUIET.some((re) => re.test(url));
}
