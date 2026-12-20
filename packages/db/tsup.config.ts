import { defineConfig } from "tsup";

export default defineConfig((options) => ({
  entry: ["src/index.ts", "src/enums.ts", "src/client.ts", "src/jobs.ts", "src/budget.ts", "src/files.ts", "src/telemetry.ts", "src/content-gate.ts", "src/price.ts", "src/ai.ts", "src/skills.ts", "src/credits.ts", "src/features.ts", "src/codex-link.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: !options.watch /* 开发 watch 不清空 dist:下游包启动时还要读它的类型(P-95) */,
  sourcemap: true,
}));
