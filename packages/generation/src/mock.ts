/** Mock 生成器(CI/本地无真实渠道):字段宽松接受,能力声明全开(降级引擎对它不触发) */
import type { GenerateImageRequest, ImageCapabilities, ImageGenerator } from "./image";
import type { SpeechGenerator, SynthesizeSpeechRequest, SynthesizedSpeech } from "./speech";
import type { VideoCapabilities, VideoGenerator, VideoSubmitRequest, VideoTaskStatus } from "./video";

export interface MockImageOptions {
  /** 固定 URL(测试)或缺省生成 SVG data URL */
  url?: string;
  delayMs?: number;
}

export class MockImageGenerator implements ImageGenerator {
  readonly name = "mock-image";
  constructor(private opts: MockImageOptions = {}) {}
  capabilities(): ImageCapabilities {
    return { subjectRefs: 99, maxPromptChars: 100_000 };
  }
  async generate(req: GenerateImageRequest) {
    if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
    const url =
      this.opts.url ??
      `data:image/svg+xml;base64,${Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#e2e8f0"/><text x="256" y="260" text-anchor="middle" font-size="24" fill="#475569">mock</text><text x="256" y="292" text-anchor="middle" font-size="16" fill="#94a3b8">${req.prompt.slice(0, 18).replace(/[<>&"]/g, "")}</text></svg>`,
      ).toString("base64")}`;
    return { images: [{ url }] };
  }
}

export interface MockVideoOptions {
  /** 固定产物 URL(测试可换自定 data URL);缺省最小 mp4 data URL(worker 可直接 fetch 转存) */
  url?: string;
  /** submit 后到 query 返回 succeeded 的模拟等待 */
  delayMs?: number;
}

export class MockVideoGenerator implements VideoGenerator {
  readonly name = "mock-video";
  private submittedAt = new Map<string, number>();
  constructor(private opts: MockVideoOptions = {}) {}
  capabilities(): VideoCapabilities {
    return { firstFrame: true, textOnly: true, lastFrame: true, subjectRefs: 99, refsExcludeFrames: false, durations: [], resolutions: [], audio: true, maxPromptChars: 100_000 };
  }
  async submit(req: VideoSubmitRequest) {
    const taskId = `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.submittedAt.set(taskId, Date.now());
    return { taskId };
  }
  async query(taskId: string): Promise<VideoTaskStatus> {
    const at = this.submittedAt.get(taskId);
    if (at && Date.now() - at < (this.opts.delayMs ?? 0)) return { status: "processing" };
    // 最小 mp4 头(data URL):worker 的下载转存路径能对它完整走通
    return {
      status: "succeeded",
      videoUrl: this.opts.url ?? "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wMDE=",
    };
  }
}

/** 最小合法 mp3 帧(MPEG-1 Layer III,128kbps,44.1kHz 静音帧):转存与文件头校验都能走通 */
const SILENT_MP3_FRAME = Uint8Array.from([0xff, 0xfb, 0x90, 0x64, ...new Array(413).fill(0)]);

export class MockSpeechGenerator implements SpeechGenerator {
  readonly name = "mock-speech";
  constructor(private opts: { delayMs?: number } = {}) {}
  async synthesize(req: SynthesizeSpeechRequest): Promise<SynthesizedSpeech> {
    if (this.opts.delayMs) await new Promise((r) => setTimeout(r, this.opts.delayMs));
    const characters = [...req.text].length;
    // 时长按每字 250ms 估,足够驱动播放器的自动推进测试
    return { audio: SILENT_MP3_FRAME, durationMs: characters * 250, characters };
  }
}
