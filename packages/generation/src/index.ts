/**
 * 生成适配器(ADR-019;现状见 docs/architecture/generation.md):任务型产物生成统一接口。
 * 与 LLM(令牌型)分离:产物是文件,调用方负责下载转存 storage、登记 assets。
 * 标准能力声明与降级引擎:视频(ADR-030)与图片(ADR-031)同构——
 * 适配器按模型名声明 capabilities(),调用方生成前过 degrade*Request()
 * 做参数级适配/语义级失败。
 * 实现:MiniMax(image-01 + /v1/video_generation 系)+ Mock(CI/本地)。
 */
import type { MiniMaxImageConfig, MiniMaxSpeechConfig, MiniMaxVideoConfig } from "./minimax";
import { MiniMaxImageGenerator, MiniMaxSpeechGenerator, MiniMaxVideoGenerator } from "./minimax";
import { MockImageGenerator, MockSpeechGenerator, MockVideoGenerator } from "./mock";
import type { SpeechGenerator } from "./speech";
import type { ImageGenerator } from "./image";
import type { VideoGenerator } from "./video";

export type { Degradation } from "./degrade";
export * from "./image";
export * from "./video";
export * from "./speech";
export { MockImageGenerator, MockSpeechGenerator, MockVideoGenerator } from "./mock";
export type { MockImageOptions, MockVideoOptions } from "./mock";
export { MiniMaxImageGenerator, MiniMaxSpeechGenerator, MiniMaxVideoGenerator } from "./minimax";
export type { MiniMaxImageConfig, MiniMaxSpeechConfig, MiniMaxVideoConfig } from "./minimax";

/**
 * provider type → 生成器工厂(ADR-030/031,消灭消费方内联三元)。
 * 未知类型显式抛错——否则真实渠道配错 type 会静默拿 mock 产物,账单对不上。
 * 接新渠道:适配器实现接口(含 capabilities())+ 这里加 case + admin 下拉加 type。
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

export function createImageGenerator(providerType: string, cfg?: MiniMaxImageConfig): ImageGenerator {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax 图片生成器需要配置(apiKey)");
      return new MiniMaxImageGenerator(cfg);
    case "mock":
      return new MockImageGenerator();
    default:
      throw new Error(`未知图片渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/mock)`);
  }
}

export function createSpeechGenerator(providerType: string, cfg?: MiniMaxSpeechConfig): SpeechGenerator {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax 语音生成器需要配置(apiKey)");
      return new MiniMaxSpeechGenerator(cfg);
    case "mock":
      return new MockSpeechGenerator();
    default:
      throw new Error(`未知语音渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/mock)`);
  }
}
