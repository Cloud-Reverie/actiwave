import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

export default defineConfig({
  // vitest 的 esbuild 不发 design:paramtypes,NestJS 构造注入会拿到 undefined;
  // unplugin-swc 按 tsconfig(含 emitDecoratorMetadata)转译补齐
  plugins: [swc.vite()],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    // e2e 共享一个 Postgres 测试库,文件级并行会互相踩,先串行
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
    setupFiles: ["test/setup.ts"],
  },
});
