/**
 * AICloud(京东云模型网关 aicloud-api.jdocloud.com)视频适配器(ADR-078)。
 * 同一网关、同一把 key,不同模型的协议形状不同,按模型名分派:
 * - Seedance(doubao-seedance-*):POST /v3/bytedance-cn/metered/contents/generations/tasks 返回顶层 id;
 *   GET 同路径 /{id};状态 queued/running/succeeded/failed/cancelled;产物 content.video_url;用量 usage.completion_tokens。
 * - MiniMax H3(MiniMax-H3,区分大小写):POST /v3/minimax/video_generation 返回 data.task_id;
 *   GET /v1/async/task-result?task_id=;状态 TASK_STATUS_*;产物 data.videos[0].video_url。
 * 共同点:请求体是 content 数组(text / image_url 带 role);素材只收公网 https 直链(不收 data:);
 * HTTP 200 但 code 非 0 或带 error 也是失败;产物地址可能是根相对路径,要补网关域名;签名 URL 原样使用。
 * 两个模型都不支持回调,创建请求不按 Idempotency-Key 去重(worker 已保证不自动重复提交)。
 */
import { friendlyAbort, withTimeout, ChannelHttpError } from "./http";
import type { GenerateImageRequest, ImageCapabilities, ImageGenerator } from "./image";
import { NO_FRAME_RATIO, VideoSubmitRejectedError, type VideoCapabilities, type VideoGenerator, type VideoSubmitRequest, type VideoTaskStatus } from "./video";

export interface AICloudVideoConfig {
  apiKey: string;
  /** 网关根地址,如 https://aicloud-api.jdocloud.com(误填了 /v1、/v3 后缀也能用) */
  baseUrl?: string;
  model?: string;
  /** 提交/查询都是秒级接口 */
  timeoutMs?: number;
}

type Family = "seedance" | "h3";

export function aicloudVideoFamily(model: string | undefined): Family | null {
  const m = (model ?? "").toLowerCase();
  if (m.includes("seedance")) return "seedance";
  if (/^minimax-h3\b/.test(m)) return "h3";
  return null;
}

const FIXED_RATIOS = ["16:9", "9:16", "4:3", "1:1", "3:4", "21:9"];

/**
 * 能力表(依据 AICloud 调用手册,2026-12):未知模型名返回 null,由工厂拒绝,不猜协议。
 * 两个模型都按能只用提示词生成声明;这一项和用量、画面比例由真实渠道核对脚本在上线前实测(scripts/check-video-channels.mjs)。
 */
export function aicloudVideoCapabilities(model: string | undefined): VideoCapabilities | null {
  const family = aicloudVideoFamily(model);
  if (family === "seedance") {
    return {
      firstFrame: true, textOnly: true, lastFrame: true, subjectRefs: 30, refsExcludeFrames: true,
      durations: [], durationRange: { min: 4, max: 30 },
      resolutions: ["480p", "720p", "1080p"], defaultResolution: "720p",
      ratios: FIXED_RATIOS, framesForceAdaptiveRatio: true,
      audio: true, maxPromptChars: 2000, imageInput: "publicUrl",
    };
  }
  if (family === "h3") {
    return {
      firstFrame: true, textOnly: true, lastFrame: true, subjectRefs: 9, refsExcludeFrames: true,
      durations: [], durationRange: { min: 4, max: 15 },
      resolutions: ["768P", "2K"], defaultResolution: "768P",
      ratios: FIXED_RATIOS, framesForceAdaptiveRatio: false,
      // 出片一直带声音(2026-12-28 实测说出了提示词里的台词),网关不收 generate_audio,关不掉
      audio: true, maxPromptChars: 7000, imageInput: "publicUrl",
    };
  }
  return null;
}

/** 网关根(去掉误填的 /v1、/v3 后缀与末尾斜杠) */
function gatewayRoot(baseUrl: string | undefined): string {
  return (baseUrl ?? "https://aicloud-api.jdocloud.com").replace(/\/+$/, "").replace(/\/v[13]$/, "");
}

/** 渠道拒绝(确定未受理)的 HTTP 状态:请求错、鉴权、额度、权限、限流 */
const REJECTED_STATUS = new Set([400, 401, 402, 403, 404, 413, 422, 429]);

function errText(body: unknown): string {
  if (!body || typeof body !== "object") return String(body ?? "");
  const b = body as { error?: unknown; code?: unknown; message?: unknown };
  if (b.error && typeof b.error === "object") {
    const e = b.error as { code?: unknown; message?: unknown };
    return [e.code, e.message].filter(Boolean).join(": ");
  }
  return [b.code, b.message, typeof b.error === "string" ? b.error : ""].filter((x) => x !== undefined && x !== "").join(": ");
}

/** HTTP 200 里的业务失败:code 非 0 或带 error */
function businessError(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { error?: unknown; code?: unknown };
  if (b.error) return errText(body);
  if (typeof b.code === "number" && b.code !== 0) return errText(body);
  if (typeof b.code === "string" && b.code !== "0" && b.code !== "") return errText(body);
  return null;
}

export class AICloudVideoGenerator implements VideoGenerator {
  readonly name = "aicloud-video";
  private root: string;
  private family: Family;
  private model: string;
  constructor(private cfg: AICloudVideoConfig) {
    this.root = gatewayRoot(cfg.baseUrl);
    const family = aicloudVideoFamily(cfg.model);
    if (!family || !cfg.model) throw new Error(`AICloud 视频模型 "${cfg.model ?? ""}" 尚未适配(目前支持 Seedance 2.5、MiniMax-H3)`);
    this.family = family;
    this.model = cfg.model;
  }

  capabilities(): VideoCapabilities {
    return aicloudVideoCapabilities(this.model)!;
  }

  private async call(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<{ status: number; data: unknown }> {
    const timeoutMs = this.cfg.timeoutMs ?? 30_000;
    let res: Response;
    try {
      res = await fetch(`${this.root}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: withTimeout(signal, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    const text = await res.text();
    let data: unknown = text;
    try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 错误页原样带出 */ }
    return { status: res.status, data };
  }

  /** content 数组:提示词 + 首尾帧或参考图(都带 role) */
  private content(req: VideoSubmitRequest) {
    const items: Array<Record<string, unknown>> = [{ type: "text", text: req.prompt }];
    const image = (url: string, role: string) => ({ type: "image_url", image_url: { url }, role });
    if (req.firstFrameImage) items.push(image(req.firstFrameImage, "first_frame"));
    if (req.firstFrameImage && req.lastFrameImage) items.push(image(req.lastFrameImage, "last_frame"));
    if (!req.firstFrameImage) for (const ref of req.refImages ?? []) items.push(image(ref, "reference_image"));
    for (const url of [req.firstFrameImage, req.lastFrameImage, ...(req.refImages ?? [])]) {
      if (url && !url.startsWith("https://")) throw new VideoSubmitRejectedError("AICloud 只收公网 https 图片链接,不收 data URL 或内网地址");
    }
    return items;
  }

  async submit(req: VideoSubmitRequest): Promise<{ taskId: string }> {
    const framed = Boolean(req.firstFrameImage);
    const caps = this.capabilities();
    const resolution = req.resolution ?? caps.defaultResolution;
    // 首帧模式 Seedance 只能 adaptive;没有首帧时没有画面可跟随,缺省明确按 16:9(ADR-030 修订,降级引擎已写好)
    const ratio = framed ? (this.family === "seedance" ? "adaptive" : req.ratio ?? "adaptive") : req.ratio ?? NO_FRAME_RATIO;
    const body: Record<string, unknown> = { model: this.model, content: this.content(req), resolution, ratio };
    if (req.durationSec) body.duration = req.durationSec;
    let path: string;
    if (this.family === "seedance") {
      path = "/v3/bytedance-cn/metered/contents/generations/tasks";
      body.generate_audio = Boolean(req.generateAudio);
      body.watermark = false;
    } else {
      path = "/v3/minimax/video_generation";
      body.aigc_watermark = false;
    }
    const { status, data } = await this.call("POST", path, body, req.signal);
    const label = this.family === "seedance" ? "Seedance" : "H3";
    if (status >= 400) {
      const msg = `AICloud ${label} ${status}: ${errText(data).slice(0, 300)}`;
      if (REJECTED_STATUS.has(status)) throw new VideoSubmitRejectedError(msg, status);
      throw new ChannelHttpError(msg, status);
    }
    const biz = businessError(data);
    if (biz) throw new VideoSubmitRejectedError(`AICloud ${label}: ${biz.slice(0, 300)}`, status);
    const d = data as { id?: string; data?: { task_id?: string } } | null;
    const taskId = this.family === "seedance" ? d?.id : d?.data?.task_id;
    if (!taskId) throw new Error(`AICloud ${label} 未返回任务 ID`);
    return { taskId };
  }

  /** 产物地址:根相对路径补网关域名;绝对地址原样(签名参数不动) */
  private absolute(url: string): string {
    if (url.startsWith("/")) return `${this.root}${url}`;
    return url;
  }

  async query(taskId: string): Promise<VideoTaskStatus> {
    return this.family === "seedance" ? this.querySeedance(taskId) : this.queryH3(taskId);
  }

  private async querySeedance(taskId: string): Promise<VideoTaskStatus> {
    const { status, data } = await this.call("GET", `/v3/bytedance-cn/metered/contents/generations/tasks/${encodeURIComponent(taskId)}`);
    if (status >= 400) throw new ChannelHttpError(`AICloud Seedance query ${status}: ${errText(data).slice(0, 300)}`, status);
    const d = (data ?? {}) as {
      status?: string; content?: { video_url?: string }; error?: { code?: string; message?: string } | null;
      usage?: { completion_tokens?: number; total_tokens?: number }; code?: number | string;
    };
    const s = d.status;
    if (s === "queued" || s === "running") return { status: "processing" };
    if (s === "succeeded") {
      const url = d.content?.video_url;
      if (!url) return { status: "failed", error: "AICloud Seedance 任务成功但未返回视频地址" };
      return { status: "succeeded", videoUrl: this.absolute(url), usage: usageOf(d.usage) };
    }
    if (s === "failed" || s === "cancelled") {
      return { status: "failed", error: `AICloud Seedance 任务${s === "cancelled" ? "已取消" : "失败"}${d.error ? `(${errText({ error: d.error })})` : ""}` };
    }
    const biz = businessError(d);
    if (biz) return { status: "failed", error: `AICloud Seedance 查询失败: ${biz.slice(0, 300)}` };
    return { status: "processing" };
  }

  private async queryH3(taskId: string): Promise<VideoTaskStatus> {
    const { status, data } = await this.call("GET", `/v1/async/task-result?task_id=${encodeURIComponent(taskId)}`);
    if (status >= 400) throw new ChannelHttpError(`AICloud H3 query ${status}: ${errText(data).slice(0, 300)}`, status);
    const d = (data ?? {}) as {
      code?: number; message?: string;
      data?: { task?: { status?: string; reason?: string }; videos?: Array<{ video_url?: string }>; usage?: { completion_tokens?: number; total_tokens?: number } } | null;
    };
    if (d.code === 41001) return { status: "failed", error: "AICloud H3 产物已过期(超过 24 小时),请核对渠道" };
    // 50302 查询暂时不可用、40401 资产暂不可用:继续等,不判失败
    if (d.code === 50302 || d.code === 40401) return { status: "processing" };
    if (typeof d.code === "number" && d.code !== 0) return { status: "failed", error: `AICloud H3 查询失败: ${errText(d).slice(0, 300)}` };
    const task = d.data?.task;
    switch (task?.status) {
      case "TASK_STATUS_SUCCEED": {
        const url = d.data?.videos?.[0]?.video_url;
        // 平台转存完成前媒体数组为空:继续轮询
        if (!url) return { status: "processing" };
        return { status: "succeeded", videoUrl: this.absolute(url), usage: usageOf(d.data?.usage) };
      }
      case "TASK_STATUS_FAILED":
        return { status: "failed", error: `AICloud H3 任务失败${task.reason ? `(${task.reason})` : ""}` };
      default:
        return { status: "processing" };
    }
  }
}

function usageOf(u: { completion_tokens?: number; total_tokens?: number } | undefined): VideoTaskStatus["usage"] {
  if (!u) return undefined;
  const out: NonNullable<VideoTaskStatus["usage"]> = {};
  if (typeof u.completion_tokens === "number") out.completionTokens = u.completion_tokens;
  if (typeof u.total_tokens === "number") out.totalTokens = u.total_tokens;
  return Object.keys(out).length ? out : undefined;
}

// ---------- 出图:MiniMax-H3-Image(OpenAI 兼容 images 接口) ----------

export interface AICloudImageConfig {
  apiKey: string;
  /** 网关根地址(误填了 /v1、/v3 后缀也能用);请求发到 {根}/v1/images/generations 或 /edits */
  baseUrl?: string;
  model?: string;
  /** 同步出图,手册建议最长等 660 秒 */
  timeoutMs?: number;
}

/**
 * 出图能力表(依据《MiniMax-H3-Image 图片生成与编辑 API 调用手册》,2026-12):只认 MiniMax-H3-Image,其余返回 null。
 * 参考图走 /edits,最多 16 张、收 data URL;我们的请求只带一张人物参考(定妆照)。
 * 提示词手册上限 32000 字,这里按站内统一的 2000 字(写提示词的 AI 也按它控制长度)。
 */
export function aicloudImageCapabilities(model: string | undefined): ImageCapabilities | null {
  if (!/^minimax-h3-image\b/i.test(model ?? "")) return null;
  return { subjectRefs: 1, maxPromptChars: 2000 };
}

/** H3 的尺寸规则:宽高比 1:3 到 3:1,宽乘高至少 655,360;太小就按比例放大(取 8 的倍数) */
export function h3ImageSize(width = 1024, height = 1024): string {
  const ratio = Math.min(3, Math.max(1 / 3, width / height));
  let w = width;
  let h = Math.round(width / ratio);
  const min = 655_360;
  if (w * h < min) {
    const k = Math.sqrt(min / (w * h));
    w = Math.ceil((w * k) / 8) * 8;
    h = Math.ceil((h * k) / 8) * 8;
  }
  return `${w}x${h}`;
}

export class AICloudImageGenerator implements ImageGenerator {
  readonly name = "aicloud-image";
  private root: string;
  private model: string;
  constructor(private cfg: AICloudImageConfig) {
    this.root = gatewayRoot(cfg.baseUrl);
    if (!cfg.model || !aicloudImageCapabilities(cfg.model)) throw new Error(`AICloud 出图模型 "${cfg.model ?? ""}" 尚未适配(目前支持 MiniMax-H3-Image)`);
    this.model = cfg.model;
  }

  capabilities(): ImageCapabilities {
    return aicloudImageCapabilities(this.model)!;
  }

  async generate(req: GenerateImageRequest) {
    const timeoutMs = this.cfg.timeoutMs ?? 660_000;
    const ref = req.subjectRefDataUrl;
    // 有人物参考走编辑接口:<Picture 1> 指第一张参考图
    const body: Record<string, unknown> = {
      model: this.model,
      prompt: ref ? `以 <Picture 1> 中的人物为主体参考,保持长相和服装一致。${req.prompt}` : req.prompt,
      size: h3ImageSize(req.width, req.height),
      output_format: "jpeg",
    };
    if (ref) body.images = [{ image_url: ref }];
    const path = ref ? "/v1/images/edits" : "/v1/images/generations";
    let res: Response;
    try {
      res = await fetch(`${this.root}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: withTimeout(req.signal, timeoutMs),
      });
    } catch (err) {
      throw friendlyAbort(err, timeoutMs);
    }
    const text = await res.text();
    let data: unknown = text;
    try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 错误页原样带出 */ }
    if (!res.ok) throw new ChannelHttpError(`AICloud H3 出图 ${res.status}: ${errText(data).slice(0, 300)}`, res.status);
    const biz = businessError(data);
    if (biz) throw new Error(`AICloud H3 出图: ${biz.slice(0, 300)}`);
    const first = (data as { data?: Array<{ url?: string; error?: unknown }> } | null)?.data?.[0];
    if (first?.error) throw new Error(`AICloud H3 出图失败: ${errText({ error: first.error }).slice(0, 300)}`);
    if (!first?.url) return { images: [] };
    return { images: [{ url: first.url.startsWith("/") ? `${this.root}${first.url}` : first.url }] };
  }
}
