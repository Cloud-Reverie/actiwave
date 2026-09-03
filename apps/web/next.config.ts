import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 容器化运行:next build 产出自包含的 .next/standalone
  output: "standalone",
};

export default nextConfig;
