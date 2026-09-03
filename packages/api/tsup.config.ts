import { defineConfig } from "tsup";

// 两个入口:index = 浏览器全量(契约+client+hooks);contract = 纯 zod(server/Node 也可安全引用)
export default defineConfig({
  entry: {
    index: "src/index.ts",
    "contract/index": "src/contract/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
});
