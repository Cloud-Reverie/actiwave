import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // 生产由 nginx 挂在 /studio/ 路径下(vite build 默认 mode=production)
  base: mode === "production" ? "/studio/" : "/",
  server: {
    port: 5173,
    // 开发态 API 同源化:前端始终请求同源 /api,由 vite 代理到 server,
    // 与生产(nginx 同域反代)路径完全一致,client 无需环境分支
    proxy: {
      "/api": "http://localhost:3001",
    },
  },
}));
