/**
 * 语音合成(ADR-058):按对白行在创作阶段预生成,同步形态(秒级请求内返回音频字节)。
 * 音色 id 在内容模型里带供应商前缀(`minimax:<voice_id>`),适配器只收去掉前缀的 voice_id。
 */
export interface SynthesizeSpeechRequest {
  text: string;
  /** 渠道自己的 voice_id(已去掉 `minimax:` 前缀) */
  voiceId: string;
  /** 语速,0.5~2,缺省 1 */
  speed?: number;
  signal?: AbortSignal;
}

export interface SynthesizedSpeech {
  /** mp3 字节 */
  audio: Uint8Array;
  /** 时长(毫秒):播放器按它推进自动播放 */
  durationMs: number;
  /** 渠道计费字符数(按它结算;渠道没给时按文本长度) */
  characters: number;
}

export interface SpeechGenerator {
  readonly name: string;
  synthesize(req: SynthesizeSpeechRequest): Promise<SynthesizedSpeech>;
}

// 音色 id 的解析与可选音色表在内容层(@actiwave/dsl),Web 端也要用;这里转出,适配器侧照旧从本包取
export { MINIMAX_VOICES, parseVoiceRef } from "@actiwave/dsl";
