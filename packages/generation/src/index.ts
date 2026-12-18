/**
 * 生成适配器(ADR-019;现状见 docs/architecture/generation.md):任务型产物生成统一接口。
 * 与 LLM(令牌型)分离:产物是文件,调用方负责下载转存 storage、登记 assets。
 * 标准能力声明与降级引擎:视频(ADR-030)与图片(ADR-031)同构——
 * 适配器按模型名声明 capabilities(),调用方生成前过 degrade*Request()
 * 做参数级适配/语义级失败。
 * 实现:MiniMax(image-01 + /v1/video_generation 系)+ AICloud(Seedance 2.5、MiniMax H3 视频,ADR-078;MiniMax-H3-Image 出图)+ Mock(CI/本地)。
 */
import type { AICloudImageConfig, AICloudVideoConfig } from "./aicloud";
import { AICloudImageGenerator, AICloudVideoGenerator, aicloudImageCapabilities, aicloudVideoCapabilities } from "./aicloud";
import type { MiniMaxImageConfig, MiniMaxSpeechConfig, MiniMaxVideoConfig } from "./minimax";
import { MiniMaxImageGenerator, MiniMaxSpeechGenerator, MiniMaxVideoGenerator, minimaxImageCapabilities, minimaxVideoCapabilities } from "./minimax";
import { MockImageGenerator, MockSpeechGenerator, MockVideoGenerator } from "./mock";
import type { SpeechGenerator } from "./speech";
import type { ImageCapabilities, ImageGenerator } from "./image";
import type { VideoCapabilities, VideoGenerator } from "./video";

export type { Degradation } from "./degrade";
export * from "./image";
export * from "./video";
export * from "./speech";
export { ChannelHttpError } from "./http";
export { MockImageGenerator, MockSpeechGenerator, MockVideoGenerator } from "./mock";
export type { MockImageOptions, MockVideoOptions } from "./mock";
export { MiniMaxImageGenerator, MiniMaxSpeechGenerator, MiniMaxVideoGenerator } from "./minimax";
export { AICloudImageGenerator, AICloudVideoGenerator, aicloudImageCapabilities, aicloudVideoCapabilities, aicloudVideoFamily, h3ImageSize } from "./aicloud";
export type { AICloudImageConfig, AICloudVideoConfig } from "./aicloud";
export type { MiniMaxImageConfig, MiniMaxSpeechConfig, MiniMaxVideoConfig } from "./minimax";

/**
 * provider type → 生成器工厂(ADR-030/031,消灭消费方内联三元)。
 * 未知类型显式抛错——否则真实渠道配错 type 会静默拿 mock 产物,账单对不上。
 * 接新渠道:适配器实现接口(含 capabilities())+ 这里加 case + admin 下拉加 type。
 */
export function createVideoGenerator(providerType: string, cfg?: MiniMaxVideoConfig | AICloudVideoConfig): VideoGenerator {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax 视频生成器需要配置(apiKey)");
      return new MiniMaxVideoGenerator(cfg);
    case "aicloud":
      if (!cfg) throw new Error("aicloud 视频生成器需要配置(apiKey)");
      return new AICloudVideoGenerator(cfg);
    case "mock":
      return new MockVideoGenerator();
    default:
      throw new Error(`未知视频渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/aicloud/mock)`);
  }
}

/**
 * 不建连接、只看能力表(创作端选模型、管理端配价时用):渠道类型 + 模型名 → 能力声明。
 * 认不出的组合返回 null(这个模型不能在创作端选,也不会被 worker 用错协议)。
 */
export function videoCapabilitiesOf(providerType: string, model: string): VideoCapabilities | null {
  switch (providerType) {
    case "minimax":
      return minimaxVideoCapabilities(model);
    case "aicloud":
      return aicloudVideoCapabilities(model);
    case "mock":
      return new MockVideoGenerator().capabilities();
    default:
      return null;
  }
}

/** 给创作者看的模型名:认识的模型给简称,其余原样 */
export function videoModelLabel(model: string): string {
  const m = model.toLowerCase();
  const seedance = /seedance-(\d+)-(\d+)/.exec(m);
  if (seedance) return `Seedance ${seedance[1]}.${seedance[2]}`;
  if (/^minimax-h3\b/.test(m)) return "MiniMax H3";
  const hailuo = /hailuo-?(\d+(?:\.\d+)?)/.exec(m);
  if (hailuo) return `Hailuo ${hailuo[1]}`;
  if (/s2v-01/.test(m)) return "S2V-01";
  return model;
}

/** 不建连接、只看能力表(受理出图时判断带不带人物参考、创作端列可选的出图模型用):认不出的组合返回 null */
export function imageCapabilitiesOf(providerType: string, model: string): ImageCapabilities | null {
  switch (providerType) {
    case "minimax":
      return minimaxImageCapabilities();
    case "aicloud":
      return aicloudImageCapabilities(model);
    case "mock":
      return new MockImageGenerator().capabilities();
    default:
      return null;
  }
}

export function createImageGenerator(providerType: string, cfg?: MiniMaxImageConfig | AICloudImageConfig): ImageGenerator {
  switch (providerType) {
    case "minimax":
      if (!cfg) throw new Error("minimax 图片生成器需要配置(apiKey)");
      return new MiniMaxImageGenerator(cfg);
    case "aicloud":
      if (!cfg) throw new Error("aicloud 图片生成器需要配置(apiKey)");
      return new AICloudImageGenerator(cfg);
    case "mock":
      return new MockImageGenerator();
    default:
      throw new Error(`未知图片渠道类型 "${providerType}"(admin /admin/llm 渠道 type 目前支持 minimax/aicloud/mock)`);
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

const strField = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/**
 * 换模型时用(ADR-083):这个模型能不能原样接下这次生成请求,不降级、不丢东西。只看能力表,认不出的模型不能接。
 * input 是执行记录里的请求(时长、分辨率、比例、音频、首尾帧、参考图、提示词)。
 * 例:要带声音或超过 15 秒的视频跳过 H3;带人物参考的图片跳过不收参考图的模型。
 */
export function supportsRequest(kind: "image" | "video" | "audio", providerType: string, model: string, input: Record<string, unknown>): boolean {
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  if (kind === "audio") return providerType === "minimax" || providerType === "mock";
  if (kind === "image") {
    const caps = imageCapabilitiesOf(providerType, model);
    if (!caps) return false;
    if (strField(input.referenceAssetId) && caps.subjectRefs === 0) return false;
    return prompt.length <= caps.maxPromptChars;
  }
  const caps = videoCapabilitiesOf(providerType, model);
  if (!caps) return false;
  const first = Boolean(strField(input.firstFrameAssetId)), last = Boolean(strField(input.lastFrameAssetId));
  const refs = Array.isArray(input.refAssets) ? input.refAssets.length : strField(input.subjectRefAssetId) ? 1 : 0;
  if (first && !caps.firstFrame) return false;
  if (last && !caps.lastFrame) return false;
  if (refs > caps.subjectRefs) return false;
  if (refs > 0 && (first || last) && caps.refsExcludeFrames) return false;
  if (!first && !last && refs === 0 && !caps.textOnly) return false;
  if (input.generateAudio === true && !caps.audio) return false;
  if (prompt.length > caps.maxPromptChars) return false;
  const sec = input.durationSec;
  if (typeof sec === "number") {
    const ok = caps.durations.length > 0 ? caps.durations.includes(sec) : caps.durationRange ? sec >= caps.durationRange.min && sec <= caps.durationRange.max : true;
    if (!ok) return false;
  }
  const resolution = strField(input.resolution);
  if (resolution && caps.resolutions.length > 0 && !caps.resolutions.some((r) => r.toLowerCase() === resolution.toLowerCase())) return false;
  const ratio = strField(input.ratio);
  if (ratio && ratio !== "adaptive" && caps.ratios && !caps.ratios.includes(ratio)) return false;
  return true;
}
