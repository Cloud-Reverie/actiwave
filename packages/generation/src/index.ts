/**
 * 生成适配器(ADR-019 / docs/agents.md §3):任务型产物生成统一接口。
 * 与 LLM(令牌型)分离:产物是文件,调用方负责下载转存 storage、登记 assets。
 * MVP:MiniMaxImageGenerator(image-01,同步返回临时签名 URL)+ Mock(测 CI)。
 */

export interface GenerateImageRequest {
  prompt: string;
  width?: number;
  height?: number;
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

export class MiniMaxImageGenerator implements ImageGenerator {
  readonly name = "minimax-image";
  private base: string;
  constructor(private cfg: MiniMaxImageConfig) {
    this.base = (cfg.baseUrl ?? "https://api.minimax.chat/v1").replace(/\/$/, "");
  }

  async generate(req: GenerateImageRequest) {
    const timeoutMs = this.cfg.timeoutMs ?? 300_000;
    let res: Response;
    try {
      res = await fetch(`${this.base}/image_generation`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.cfg.model ?? "image-01",
          prompt: req.prompt,
          width: req.width ?? 1024,
          height: req.height ?? 1024,
        }),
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
