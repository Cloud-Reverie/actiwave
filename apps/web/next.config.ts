import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig = (phase: string): NextConfig => ({
  // 开发服务用独立目录:否则开发中途跑 pnpm build(next build)会改写开发服务正在用的 .next,
  // 页面脚本 404、模块找不到(P-97)
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
  // 容器化运行:next build 产出自包含的 .next/standalone
  output: "standalone",
  // Next 16 开发服务默认只放行 localhost 来的热更新等开发资源;本机用 127.0.0.1 打开时也要能热更新。
  // 手机连局域网 IP 调试时,把那台电脑的 IP 临时加进来(ADR-075)
  allowedDevOrigins: ["127.0.0.1"],
  // 不让 next dev 往仓库里写 AGENTS.md(Next 16 默认会生成并改写)
  agentRules: false,
  experimental: { agentUpgrade: false },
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
