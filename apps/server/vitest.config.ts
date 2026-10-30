import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

export default defineConfig({
  // vitest 的 esbuild 不发 design:paramtypes,NestJS 构造注入会拿到 undefined;
  // unplugin-swc 按 tsconfig(含 emitDecoratorMetadata)转译补齐
  plugins: [swc.vite()],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    exclude: ['test/**/*.e2e.test.ts', 'test/**/*.integration.test.ts'],
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
