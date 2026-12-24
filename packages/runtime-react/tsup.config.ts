import { defineConfig } from "tsup";

export default defineConfig((options) => ({
  entry: { index: "src/index.ts", "scroll/index": "src/scroll/index.ts", strings: "src/strings.ts", "route-map": "src/route-map.ts" },
  format: ["esm", "cjs"],
  dts: true,
  clean: !options.watch /* 开发 watch 不清空 dist:下游包启动时还要读它的类型(P-95) */,
  sourcemap: true,
  external: ["react"],
}));
