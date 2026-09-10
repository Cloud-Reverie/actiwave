import { defineConfig } from "tsup";

// 纯 worker 进程:只产 ESM(node dist/index.js),无 CJS/dts 消费方
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  clean: true,
  sourcemap: true,
});
