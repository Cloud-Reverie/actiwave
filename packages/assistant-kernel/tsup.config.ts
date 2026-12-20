import { defineConfig } from "tsup";

/**
 * Pi 和它用到的 openai SDK 都打进产物(noExternal),生产镜像只装这个包的产物、不装 Pi。
 * 其他供应商的 SDK(Anthropic、Google、AWS、Mistral 等)Pi 只在调用对应接口时才动态加载,小秘书用不到,
 * 标成外部依赖不打包;真被调用会报找不到模块,不会悄悄走到别的供应商。
 */
const UNUSED_VENDOR_SDKS = [
  "@google/genai",
  "@aws-sdk/client-bedrock-runtime",
  "@smithy/node-http-handler",
  "@mistralai/mistralai",
  "google-auth-library",
  "@anthropic-ai/sdk",
];

export default defineConfig((options) => ({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: !options.watch,
  sourcemap: true,
  platform: "node",
  target: "node22",
  noExternal: [/^@earendil-works\//, /^openai(\/|$)/],
  external: UNUSED_VENDOR_SDKS,
  // 动态加载的模块也打进同一个文件,不拆块
  splitting: false,
  // Pi 在 package.json 里声明了 sideEffects 白名单;esbuild 据此会漏掉打包后模块的初始化调用
  // (createModels 时 ModelsImpl 还没定义),所以忽略这类标注,按都有副作用处理
  esbuildOptions(o) {
    o.ignoreAnnotations = true;
  },
}));
