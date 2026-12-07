import type { FastifyRequest } from "fastify";

/**
 * 客户端 IP(只用于限频摘要,不落明文)。
 * server 只监听 127.0.0.1,请求必经宿主 nginx;nginx 先用 realip 模块只对 Cloudflare 网段采信
 * CF-Connecting-IP,再把结果写进 X-Real-IP(覆盖客户端自带的同名头)。所以这里只认 X-Real-IP:
 * 客户端自己带的 CF-Connecting-IP / X-Forwarded-For 首段都可以伪造,不能用来限频。
 * 没有 nginx 的本地开发回落到 socket 对端地址。
 */
export function clientIp(req: Pick<FastifyRequest, "headers" | "ip">): string {
  const real = req.headers["x-real-ip"];
  const value = (Array.isArray(real) ? real[0] : real)?.trim();
  return value || req.ip;
}
