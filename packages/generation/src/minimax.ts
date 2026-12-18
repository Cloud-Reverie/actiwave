/** MiniMax 适配器:image-01(同步)+ /v1/video_generation 系(两段式);视频能力按模型名细分(ADR-030) */
import { friendlyAbort, withTimeout, ChannelHttpError } from "./http";
import type { GenerateImageRequest, ImageCapabilities, ImageGenerator } from "./image";
import type { VideoCapabilities, VideoGenerator, VideoSubmitRequest, VideoTaskStatus } from "./video";
import type { SpeechGenerator, SynthesizeSpeechRequest, SynthesizedSpeech } from "./speech";

export interface MiniMaxImageConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** 单次生成请求超时(生产实测单张 1~2.5 分钟,默认 5 分钟;超时抛错由调用方按槽位标注失败) */
  timeoutMs?: number;
}

export interface MiniMaxVideoConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** 提交/查询/取下载地址都是秒级接口,30s 足够 */
  timeoutMs?: number;
}

/**
 * MiniMax 视频模型能力表(ADR-030,依据官方 /v1/video_generation 文档):
 * - S2V-01:仅人物主体参考(单主体单图),仅 6s/720p,不收首帧;
 * - Hailuo-02:首帧+尾帧,无主体参考;
 * - 其余(Hailuo-2.3 及后续同形态模型,含缺省):仅首帧,6/10s。
 * - 除 S2V-01 外都能只用提示词生成(文生视频)。
 * 未知模型名按最保守的默认表(与 Hailuo-2.3 同)——宁可多降级,不虚报能力。
 */
export function minimaxVideoCapabilities(model: string | undefined): VideoCapabilities {
  const m = (model ?? "MiniMax-Hailuo-2.3").toLowerCase();
  if (/s2v/.test(m)) {
    return { firstFrame: false, textOnly: false, lastFrame: false, subjectRefs: 1, refsExcludeFrames: false, durations: [6], resolutions: ["720p"], audio: false, maxPromptChars: 2000 };
  }
  const frames: Omit<VideoCapabilities, "lastFrame"> = {
    firstFrame: true,
    // 海螺 2.3 / 02 都有文生视频(不传 first_frame_image);上线前由核对脚本实测(ADR-078)
    textOnly: true,
    subjectRefs: 0,
    refsExcludeFrames: false,
    durations: [6, 10],
    resolutions: ["768p", "1080p"],
    audio: false,
    maxPromptChars: 2000,
  };
  if (/hailuo-?02/.test(m)) return { ...frames, lastFrame: true };
  return { ...frames, lastFrame: false };
}

/** 渠道状态串归一(Preparing/Queueing/Processing → processing;Success/Fail 直映) */
function normalizeVideoStatus(s: string): VideoTaskStatus["status"] {
  if (s === "Success") return "succeeded";
  if (s === "Fail") return "failed";
  return "processing";
}

export class MiniMaxVideoGenerator implements VideoGenerator {
  readonly name = "minimax-video";
  private base: string;
  constructor(private cfg: MiniMaxVideoConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.cn/v1").replace(/\/$/, "");
  }

  capabilities(): VideoCapabilities {
    return minimaxVideoCapabilities(this.cfg.model);
  }

  async submit(req: VideoSubmitRequest) {
    const timeoutMs = this.cfg.timeoutMs ?? 30_000;
    const body: Record<string, unknown> = {
      model: this.cfg.model ?? "MiniMax-Hailuo-2.3",
      prompt: req.prompt,
    };
    if (req.firstFrameImage) body.first_frame_image = req.firstFrameImage;
    if (req.durationSec) body.duration = req.durationSec;
    // 分辨率档:渠道写法是大写 P(768P/1080P);不传=渠道默认
    if (req.resolution) body.resolution = req.resolution.toUpperCase();
    // 主体参考(ADR-029,S2V-01 锁人脸):注意视频接口字段是 image 数组,与图片接口的 image_file 不同
    if (req.refImages?.length) {
      body.subject_reference = req.refImages.map((u) => ({ type: "character", image: [u] }));
    }
    let res: Response;
    try {
      res = await fetch(`${this.base}/video_generation`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: withTimeout(req.signal, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    if (!res.ok) throw new ChannelHttpError(`MiniMax video ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as {
      task_id?: string;
      base_resp?: { status_code: number; status_msg: string };
    };
    if (data.base_resp && data.base_resp.status_code !== 0) {
      throw new Error(`MiniMax video ${data.base_resp.status_code}: ${data.base_resp.status_msg}`);
    }
    if (!data.task_id) throw new Error("MiniMax video 未返回 task_id");
    return { taskId: data.task_id };
  }

  async query(taskId: string): Promise<VideoTaskStatus> {
    const timeoutMs = this.cfg.timeoutMs ?? 30_000;
    const headers = { Authorization: `Bearer ${this.cfg.apiKey}` };
    let res: Response;
    try {
      res = await fetch(`${this.base}/query/video_generation?task_id=${encodeURIComponent(taskId)}`, {
        headers,
        signal: withTimeout(undefined, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    if (!res.ok) throw new ChannelHttpError(`MiniMax video query ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as {
      status?: string;
      file_id?: string;
      base_resp?: { status_code: number; status_msg: string };
    };
    if (data.base_resp && data.base_resp.status_code !== 0) {
      return { status: "failed", error: `MiniMax ${data.base_resp.status_code}: ${data.base_resp.status_msg}` };
    }
    const status = normalizeVideoStatus(data.status ?? "");
    if (status === "failed") return { status, error: `MiniMax 任务失败(${data.status ?? "Fail"})` };
    if (status === "processing") return { status };
    // succeeded:file_id → 下载地址(files/retrieve;签名约 9h 过期,调用方须立即转存)
    if (!data.file_id) return { status: "failed", error: "MiniMax 任务成功但未返回 file_id" };
    let fileRes: Response;
    try {
      fileRes = await fetch(`${this.base}/files/retrieve?file_id=${encodeURIComponent(data.file_id)}`, {
        headers,
        signal: withTimeout(undefined, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    if (!fileRes.ok) throw new ChannelHttpError(`MiniMax files/retrieve ${fileRes.status}: ${(await fileRes.text()).slice(0, 300)}`, fileRes.status);
    const fileData = (await fileRes.json()) as { file?: { download_url?: string }; base_resp?: { status_code: number; status_msg: string } };
    const videoUrl = fileData.file?.download_url;
    if (!videoUrl) {
      const msg = fileData.base_resp?.status_msg ?? "未返回 download_url";
      return { status: "failed", error: `MiniMax 取下载地址失败: ${msg}` };
    }
    return { status: "succeeded", videoUrl };
  }
}

/** image-01 家族:单人物参考;未知模型名同表(按模型名细分预留,原则同视频侧) */
export function minimaxImageCapabilities(): ImageCapabilities {
  return { subjectRefs: 1, maxPromptChars: 2000 };
}

export class MiniMaxImageGenerator implements ImageGenerator {
  readonly name = "minimax-image";
  private base: string;
  constructor(private cfg: MiniMaxImageConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.chat/v1").replace(/\/$/, "");
  }

  capabilities(): ImageCapabilities {
    return minimaxImageCapabilities();
  }

  async generate(req: GenerateImageRequest) {
    const timeoutMs = this.cfg.timeoutMs ?? 300_000;
    const body: Record<string, unknown> = {
      model: this.cfg.model ?? "image-01",
      prompt: req.prompt,
      width: req.width ?? 1024,
      height: req.height ?? 1024,
    };
    // 人物主体参考(ADR-029):image_file 收公网 URL 或 base64 data URI
    if (req.subjectRefDataUrl) {
      body.subject_reference = [{ type: "character", image_file: req.subjectRefDataUrl }];
    }
    let res: Response;
    try {
      res = await fetch(`${this.base}/image_generation`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: withTimeout(req.signal, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    if (!res.ok) throw new ChannelHttpError(`MiniMax image ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as {
      data?: { image_urls?: string[] };
      base_resp?: { status_code: number; status_msg: string };
    };
    if (data.base_resp && data.base_resp.status_code !== 0) {
      throw new Error(`MiniMax image ${data.base_resp.status_code}: ${data.base_resp.status_msg}`);
    }
    return { images: (data.data?.image_urls ?? []).map((url) => ({ url })) };
  }
}

export interface MiniMaxSpeechConfig {
  apiKey: string;
  baseUrl?: string;
  /** speech-02-hd / speech-2.6-hd 等;缺省 speech-02-hd */
  model?: string;
  /** 单句合成是秒级接口,60s 足够 */
  timeoutMs?: number;
}

/** MiniMax 同步语音合成 POST /v1/t2a_v2(非流式,hex 返回 mp3;ADR-058) */
export class MiniMaxSpeechGenerator implements SpeechGenerator {
  readonly name = "minimax-speech";
  private base: string;
  constructor(private cfg: MiniMaxSpeechConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.cn/v1").replace(/\/$/, "");
  }

  async synthesize(req: SynthesizeSpeechRequest): Promise<SynthesizedSpeech> {
    const timeoutMs = this.cfg.timeoutMs ?? 60_000;
    const body = {
      model: this.cfg.model ?? "speech-02-hd",
      text: req.text,
      stream: false,
      voice_setting: { voice_id: req.voiceId, speed: req.speed ?? 1, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
      output_format: "hex",
      language_boost: "auto",
    };
    let res: Response;
    try {
      res = await fetch(`${this.base}/t2a_v2`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: withTimeout(req.signal, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    if (!res.ok) throw new ChannelHttpError(`MiniMax speech ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as {
      data?: { audio?: string; status?: number } | null;
      extra_info?: { audio_length?: number; usage_characters?: number };
      base_resp?: { status_code: number; status_msg: string };
    };
    if (data.base_resp && data.base_resp.status_code !== 0) {
      throw new Error(`MiniMax speech ${data.base_resp.status_code}: ${data.base_resp.status_msg}`);
    }
    const hex = data.data?.audio;
    if (!hex) throw new Error("MiniMax speech 未返回音频");
    return {
      audio: Uint8Array.from(Buffer.from(hex, "hex")),
      durationMs: Math.max(0, Math.round(data.extra_info?.audio_length ?? 0)),
      characters: data.extra_info?.usage_characters ?? [...req.text].length,
    };
  }
}
