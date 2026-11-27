import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig = (phase: string): NextConfig => ({
  // 开发服务用独立目录:否则开发中途跑 pnpm build(next build)会改写开发服务正在用的 .next,
  // 页面脚本 404、模块找不到(P-97)
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
  // 容器化运行:next build 产出自包含的 .next/standalone
  output: "standalone",
  async rewrites() {
    // 开发态 API 同源化:页面请求 /api/* 由 Next 代理到本地 server,
    // 与生产(nginx 同域反代)路径完全一致,client 无环境分支
    return process.env.NODE_ENV === "development"
      ? [
          {
            source: "/api/:path*",
            destination: "http://localhost:3001/api/:path*",
          },
        ]
      : [];
  },
});

export default nextConfig;
