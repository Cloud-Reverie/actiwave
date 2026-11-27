import { defineConfig } from "tsup";

// 三个入口:
//   contract/index = 纯 zod(server 的 Node 运行时也安全,包默认导出)
//   client         = fetch 封装(无 react)
//   react          = hooks + 上述全部(浏览器侧完整入口)
export default defineConfig((options) => ({
  entry: {
    "contract/index": "src/contract/index.ts",
    client: "src/client.ts",
    react: "src/react.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: !options.watch /* 开发 watch 不清空 dist:下游包启动时还要读它的类型(P-95) */,
  sourcemap: true,
}));
