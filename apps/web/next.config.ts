import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
};

export default nextConfig;
