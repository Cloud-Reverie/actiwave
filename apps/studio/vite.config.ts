import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // 生产由 nginx 挂在 /studio/ 路径下(vite build 默认 mode=production)
  base: mode === "production" ? "/studio/" : "/",
  server: {
    port: 5173,
  },
}));
