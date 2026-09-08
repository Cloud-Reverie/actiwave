/**
 * 图片生成:同步形态(分钟级请求内返回临时 URL),与视频的两段式分开。
 * 能力声明+降级与视频侧同构(ADR-031):轴只列有真实互操作意义的——
 * 尺寸/宽高比边界暂无可信渠道数据,不发明数字(后置,见 ADR)。
 */
import type { Degradation } from "./degrade";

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

/** 图片模型能力声明(ADR-031) */
export interface ImageCapabilities {
  /** 人物主体参考上限,0=不支持(image-01=1;定妆照锁人脸的互操作关键轴) */
  subjectRefs: number;
  /** 提示词字符上限(server 契约已限 2000;渠道各自再截) */
  maxPromptChars: number;
}

export interface ImageGenerator {
  readonly name: string;
  /** 当前配置模型的能力声明(worker 降级依据) */
  capabilities(): ImageCapabilities;
  generate(req: GenerateImageRequest): Promise<{ images: GeneratedImage[] }>;
}

export interface DegradeImageResult {
  /** 适配能力后的请求(fatal 时原样返回) */
  request: GenerateImageRequest;
  degradations: Degradation[];
  /** 语义级能力缺失:静默丢定妆照参考=烧钱产废片,宁可失败得明明白白 */
  fatal?: string;
}

/**
 * 图片降级引擎(纯函数,与视频侧 degradeVideoRequest 同构):
 * 语义级→fatal:模型不支持人物参考图;参数级→自动改写+记录:提示词截断。
 */
export function degradeImageRequest(
  req: GenerateImageRequest,
  caps: ImageCapabilities,
  opts?: { model?: string },
): DegradeImageResult {
  const degradations: Degradation[] = [];
  const out = { ...req };
  if (out.subjectRefDataUrl && caps.subjectRefs === 0) {
    return {
      request: req,
      degradations,
      fatal: `模型${opts?.model ? ` ${opts.model}` : ""} 不支持人物参考图(需 image-01 类模型;admin /admin/llm 调整路由或去掉人物参考)`,
    };
  }
  if (out.prompt.length > caps.maxPromptChars) {
    degradations.push({ field: "prompt", from: `${out.prompt.length} 字`, to: `截断至 ${caps.maxPromptChars} 字` });
    out.prompt = out.prompt.slice(0, caps.maxPromptChars);
  }
  return { request: out, degradations };
}
