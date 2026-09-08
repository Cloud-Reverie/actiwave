/**
 * 生成适配器(ADR-019 / docs/agents.md §3):任务型产物生成统一接口。
 * 与 LLM(令牌型)分离:产物是文件,调用方负责下载转存 storage、登记 assets。
 * MVP:MiniMaxImageGenerator(image-01,同步返回临时签名 URL)+ Mock(测 CI)。
 */

export interface GenerateImageRequest {
  prompt: string;
  width?: number;
  height?: number;
  /** 人物主体参考图(data URL;定妆照)→ MiniMax subject_reference,跨分镜锁人脸/人身(ADR-029) */
  subjectRefDataUrl?: string;
  signal?: AbortSignal;
}

export interface GeneratedImage {
  /** 厂商 URL(临时签名,会过期)——调用方拿到后立即下载转存 */
  url: string;
}

export interface ImageGenerator {
  readonly name: string;
  generate(req: GenerateImageRequest): Promise<{ images: GeneratedImage[] }>;
}

export interface MockImageOptions {
  /** 固定 URL(测试)或缺省生成 SVG data URL */
  url?: string;
  delayMs?: number;
}

export class MockImageGenerator implements ImageGenerator {
  readonly name = "mock-image";
  constructor(private opts: MockImageOptions = {}) {}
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

export interface MiniMaxImageConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** 单次生成请求超时(生产实测单张 1~2.5 分钟,默认 5 分钟;超时抛错由调用方按槽位标注失败) */
  timeoutMs?: number;
}

/** 组合调用方 signal 与超时:任一触发即中断(慢/挂死请求不能无限占着任务) */
function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timer = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

/** 中断类错误转可读消息(DOMException 裸 message 对用户不可读) */
function friendlyAbort(err: unknown, ms: number): Error {
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return new Error(`生成请求超时(${Math.round(ms / 1000)}s),请重试`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

// ---------- 视频生成(ADR-027):分钟级异步任务,与图片的同步形态分开 ----------

export interface VideoSubmitRequest {
  /** 运动/时间轴提示词(Beat.videoprompt.motionPrompt);MiniMax 上限 2000 字符,server 入口已限 */
  prompt: string;
  /** 首帧图 Data URL(base64;渠道要求公网 URL 或 dataURL,<20MB,短边>300px,宽高比 2:5~5:2) */
  firstFrameDataUrl?: string;
  /** 尾帧(预留:MiniMax 官方 I2V 暂只收首帧,字段先立住给后续渠道/模型用) */
  lastFrameDataUrl?: string;
  /** 参考图(预留:H3 全能参考多图) */
  refDataUrls?: string[];
  durationSec?: number;
  signal?: AbortSignal;
}

export interface VideoTaskStatus {
  status: "processing" | "succeeded" | "failed";
  /** 成功时的产物 URL(临时签名,约 9h 过期)——调用方拿到后立即下载转存 */
  videoUrl?: string;
  error?: string;
}

/** 两段式:submit 只负责建渠道任务(秒级),query 由调用方轮询 */
export interface VideoGenerator {
  readonly name: string;
  submit(req: VideoSubmitRequest): Promise<{ taskId: string }>;
  query(taskId: string): Promise<VideoTaskStatus>;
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
      videoUrl: this.opts.url ?? "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=",
    };
  }
}

export interface MiniMaxVideoConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** 提交/查询/取下载地址都是秒级接口,30s 足够 */
  timeoutMs?: number;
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

  async submit(req: VideoSubmitRequest) {
    const timeoutMs = this.cfg.timeoutMs ?? 30_000;
    const body: Record<string, unknown> = {
      model: this.cfg.model ?? "MiniMax-Hailuo-2.3",
      prompt: req.prompt,
    };
    if (req.firstFrameDataUrl) body.first_frame_image = req.firstFrameDataUrl;
    if (req.durationSec) body.duration = req.durationSec;
    // 主体参考(ADR-029,S2V-01 锁人脸):注意视频接口字段是 image 数组,与图片接口的 image_file 不同
    if (req.refDataUrls?.length) {
      body.subject_reference = req.refDataUrls.map((u) => ({ type: "character", image: [u] }));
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
    if (!res.ok) throw new Error(`MiniMax video ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
    if (!res.ok) throw new Error(`MiniMax video query ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
    if (!fileRes.ok) throw new Error(`MiniMax files/retrieve ${fileRes.status}: ${(await fileRes.text()).slice(0, 300)}`);
    const fileData = (await fileRes.json()) as { file?: { download_url?: string }; base_resp?: { status_code: number; status_msg: string } };
    const videoUrl = fileData.file?.download_url;
    if (!videoUrl) {
      const msg = fileData.base_resp?.status_msg ?? "未返回 download_url";
      return { status: "failed", error: `MiniMax 取下载地址失败: ${msg}` };
    }
    return { status: "succeeded", videoUrl };
  }
}

export class MiniMaxImageGenerator implements ImageGenerator {
  readonly name = "minimax-image";
  private base: string;
  constructor(private cfg: MiniMaxImageConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.chat/v1").replace(/\/$/, "");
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
    if (!res.ok) throw new Error(`MiniMax image ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
