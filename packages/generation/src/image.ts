/** 图片生成:同步形态(分钟级请求内返回临时 URL),与视频的两段式分开 */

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
