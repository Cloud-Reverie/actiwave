/**
 * 生成适配器(ADR-019 / docs/agents.md §3):任务型产物生成统一接口。
 * 与 LLM(令牌型)分离:产物是文件,调用方负责下载转存 storage、登记 assets。
 * 视频侧含标准能力声明与降级引擎(ADR-030):适配器按模型名声明 capabilities(),
 * 调用方 submit 前过 degradeVideoRequest() 做参数级适配/语义级失败。
 * 实现:MiniMax(image-01 + /v1/video_generation 系)+ Mock(CI/本地)。
 */
import type { MiniMaxVideoConfig } from "./minimax";
import { MiniMaxVideoGenerator } from "./minimax";
import { MockVideoGenerator } from "./mock";
import type { VideoGenerator } from "./video";

export * from "./image";
export * from "./video";
export { MockImageGenerator, MockVideoGenerator } from "./mock";
export type { MockImageOptions, MockVideoOptions } from "./mock";
export { MiniMaxImageGenerator, MiniMaxVideoGenerator } from "./minimax";
export type { MiniMaxImageConfig, MiniMaxVideoConfig } from "./minimax";

/**
 * provider type → 视频生成器(ADR-030 工厂,消灭消费方内联三元)。
 * 未知类型显式抛错——否则真实渠道配错 type 会静默拿 mock 产物,账单对不上。
 * 接新渠道:适配器实现 VideoGenerator(含 capabilities())+ 这里加 case + admin 下拉加 type。
 */
export function createVideoGenerator(providerType: string, cfg?: MiniMaxVideoConfig): VideoGenerator {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax 视频生成器需要配置(apiKey)");
      return new MiniMaxVideoGenerator(cfg);
    case "mock":
      return new MockVideoGenerator();
    default:
      throw new Error(`未知视频渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/mock)`);
  }
}
