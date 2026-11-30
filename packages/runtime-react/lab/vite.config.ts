import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * 播放器试衣间（执行计划 A0）：用固定示例数据渲染 ActiwavePlayer，供截图矩阵对比。
 * 工作区依赖直接指向源码，改了 theme / runtime-core 不用先 build。
 */
const src = (pkg: string) => fileURLToPath(new URL(`../../${pkg}/src/index.ts`, import.meta.url));

/** ?video=hung 用：一个永远不回应的地址，模拟网络挂起（P-117） */
const hang: Plugin = {
  name: "lab-hang",
  configureServer(server) {
    server.middlewares.use("/__hang.mp4", () => undefined);
  },
};

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  // 纹样包位图素材（ADR-061 补充九）当静态目录，试衣间的皮肤快照指向这里
  publicDir: fileURLToPath(new URL("../../theme/assets", import.meta.url)),
  plugins: [react(), hang],
  resolve: {
    alias: {
      "@actiwave/runtime-core": src("runtime-core"),
      "@actiwave/theme": src("theme"),
      "@actiwave/story-map": src("story-map"),
      "@actiwave/dsl": src("dsl"),
    },
  },
  server: { port: 3010, strictPort: true, host: "127.0.0.1" },
});
