import type { FastifyRequest } from "fastify";

/** 客户端 IP:优先 Cloudflare 头,其次 X-Forwarded-For 首段(只用于限频摘要,不落明文) */
export function clientIp(req: Pick<FastifyRequest, "headers" | "ip">): string {
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf) return cf;
  const xff = req.headers["x-forwarded-for"];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  return first || req.ip;
}
