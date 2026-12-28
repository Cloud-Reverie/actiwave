/**
 * 视频生成标准层(ADR-030):能力声明 + 降级引擎。
 * 能力轴提炼自业界主流模型(Hailuo 2.3/02、S2V-01、MiniMax H3、可灵 3.0、
 * Seedance 2.0、Vidu Q3、Sora 2;选型矩阵见 docs/adr/ADR-030.md),
 * 单源是各适配器的 capabilities() 声明——新渠道接入即声明,矩阵仅作参考。
 * 降级策略:参数级差异(时长档/提示词超长/音频开关等)自动适配并记录;
 * 语义级缺失(模型不收主体参考、参考与首尾帧互斥)返回 fatal 由调用方失败——
 * 防静默丢人脸参考后烧钱产出废片。
 */
import type { Degradation } from "./degrade";

export interface VideoSubmitRequest {
  /** 视频提示词(Beat.videoprompt 的文字,缺省时现拼);上限由模型能力表的 maxPromptChars 声明,server 生成前检查 */
  prompt: string;
  /**
   * 首帧图:data URL(base64)或公网 https 直链,由 capabilities().imageInput 决定 worker 给哪种
   * (MiniMax 两种都收;AICloud 只收公网直链)。<20MB,短边>300px,宽高比 2:5~5:2
   */
  firstFrameImage?: string;
  /** 尾帧(Hailuo-02/可灵/Seedance/H3;须配首帧;不支持的模型会被降级丢弃并记录) */
  lastFrameImage?: string;
  /** 人物主体参考图(定妆照;S2V-01=1 张,H3=9、Seedance 2.5=30;不支持的模型 fatal) */
  refImages?: string[];
  durationSec?: number;
  /** 分辨率档(如 "720p"/"768P";按能力表的写法比对,大小写不敏感;不传=渠道默认) */
  resolution?: string;
  /** 宽高比:"adaptive"(跟随首帧/素材)或固定比例如 "16:9";不传=渠道默认 */
  ratio?: string;
  /** 视频自带声音(人声、音效);worker 缺省打开(ADR-101),不支持的模型自动降级为静音并记录 */
  generateAudio?: boolean;
  signal?: AbortSignal;
}

export interface VideoTaskStatus {
  status: "processing" | "succeeded" | "failed";
  /** 成功时的产物 URL(绝对地址,临时签名,几小时到 24 小时过期)——调用方拿到后立即下载转存 */
  videoUrl?: string;
  error?: string;
  /** 渠道回报的用量(按 token 计费的模型用它结算,如 Seedance 的 usage.completion_tokens) */
  usage?: { completionTokens?: number; totalTokens?: number };
}

/**
 * 渠道明确拒绝、确定没有受理的提交(HTTP 400/401/402/403/429、或响应里的业务错误码)。
 * worker 据此把执行标为失败、释放预占,不进人工核对;超时、断网、5xx 仍按「可能已受理」处理。
 */
export class VideoSubmitRejectedError extends Error {
  constructor(message: string, readonly httpStatus?: number) {
    super(message);
    this.name = "VideoSubmitRejectedError";
  }
}

/** 两段式:submit 只负责建渠道任务(秒级),query 由调用方轮询 */
export interface VideoGenerator {
  readonly name: string;
  /** 当前配置模型的能力声明(worker 降级依据;同一适配器按模型名细分,如 MiniMax 的 S2V-01 与 Hailuo-2.3) */
  capabilities(): VideoCapabilities;
  submit(req: VideoSubmitRequest): Promise<{ taskId: string }>;
  query(taskId: string): Promise<VideoTaskStatus>;
}

/** 模型能力声明:标准化能力轴(ADR-030 业界矩阵提炼) */
export interface VideoCapabilities {
  /** I2V 首帧 */
  firstFrame: boolean;
  /**
   * 只用提示词生成(T2V):一张图都不带也能出视频。不支持的模型收到不带图的请求时 fatal,不提交。
   * 声明依据厂商文档,上线前由真实渠道核对脚本实测(ADR-078)。
   */
  textOnly: boolean;
  /** 尾帧(Hailuo-02/可灵/Seedance) */
  lastFrame: boolean;
  /** 主体参考上限,0=不支持(S2V-01=1;H3/Seedance=9;可灵 Omni=7) */
  subjectRefs: number;
  /** 参考图与首/尾帧互斥(MiniMax H3 / Seedance 全能参考模式的渠道约束) */
  refsExcludeFrames: boolean;
  /** 离散时长档位(如 [6,10]);空数组=整数区间模型(配 durationRange) */
  durations: number[];
  /** 整数时长区间(可灵 3-15 / Seedance 4-15 形态;durations 非空时忽略) */
  durationRange?: { min: number; max: number };
  /** 支持的分辨率档;空=不限(由首帧比例决定,渠道默认) */
  resolutions: string[];
  /** 不传分辨率时的缺省档(渠道必填分辨率时适配器补上;计费按它) */
  defaultResolution?: string;
  /** 支持的固定宽高比(如 16:9、9:16);空=不能指定比例(跟随首帧) */
  ratios?: string[];
  /** 首帧/尾帧模式只能用 adaptive(Seedance:填固定比例会参数校验失败) */
  framesForceAdaptiveRatio?: boolean;
  /** 素材图怎么给渠道:dataUrl=base64 内联(缺省);publicUrl=只收公网 https 直链 */
  imageInput?: "dataUrl" | "publicUrl";
  /** 出的视频能自带声音(Seedance 有开关,H3 一直带,海螺没有) */
  audio: boolean;
  /** 提示词字符上限 */
  maxPromptChars: number;
}

/** 一次参数级适配的记录(写入任务 provenance,详情可见实际发生的降级) */
/** 一次参数级适配的记录(见 degrade.ts 通用形状) */
export type VideoDegradation = Degradation;

export interface DegradeVideoResult {
  /** 适配能力后的请求(fatal 时原样返回) */
  request: VideoSubmitRequest;
  degradations: VideoDegradation[];
  /** 语义级能力缺失:无法在不改变产出语义的前提下降级,调用方应失败并提示换模型 */
  fatal?: string;
}

/** 提示词/文案里用的模型名上下文(可选) */
function modelCtx(opts?: { model?: string }): string {
  return opts?.model ? ` ${opts.model}` : "";
}

/** 不带首帧的请求一律按这个比例出片(ADR-030 修订:作品还没有画幅设置,横屏是平台缺省) */
export const NO_FRAME_RATIO = "16:9";

function durationSupported(sec: number, caps: VideoCapabilities): boolean {
  if (caps.durations.length > 0) return caps.durations.includes(sec);
  const r = caps.durationRange;
  return r ? sec >= r.min && sec <= r.max : true;
}

/**
 * 生成时长按模型的范围取整(ADR-078 修订):节拍时长落不到档位或区间时取最近的一档,服务端受理时和 worker 降级时同一份算法。
 * 先四舍五入到整秒;离散档取差值最小(平手取小的,省钱);区间模型 clamp;都不声明时原样返回整秒。
 */
export function snapVideoDuration(sec: number, caps: VideoCapabilities): number {
  const whole = Math.max(1, Math.round(sec));
  if (durationSupported(whole, caps)) return whole;
  return snapDuration(whole, caps) ?? whole;
}

/** 时长落不到档位时的就近改写:离散档取差值最小(平手取小的,省钱);区间模型 clamp;都不声明=渠道默认 */
function snapDuration(sec: number, caps: VideoCapabilities): number | undefined {
  if (caps.durations.length > 0) {
    return [...caps.durations].sort((a, b) => a - b).reduce((best, d) => (Math.abs(d - sec) < Math.abs(best - sec) ? d : best));
  }
  const r = caps.durationRange;
  return r ? Math.min(Math.max(sec, r.min), r.max) : undefined;
}

/**
 * 降级引擎(纯函数):按能力声明规范化请求。
 * 语义级→fatal(不降级):主体参考无能力、参考与首尾帧互斥;
 * 参数级→自动改写+记录:超额参考截断、不支持的首/尾帧丢弃、时长就近档、
 * 提示词截断、不支持的分辨率/音频丢弃。不匹配项为零时原样通过。
 */
export function degradeVideoRequest(
  req: VideoSubmitRequest,
  caps: VideoCapabilities,
  opts?: { model?: string },
): DegradeVideoResult {
  const degradations: VideoDegradation[] = [];
  const out: VideoSubmitRequest = { ...req };
  const hasRefs = (out.refImages?.length ?? 0) > 0;
  const hasFrames = Boolean(out.firstFrameImage || out.lastFrameImage);

  // ---- 语义级:不可降级,明确失败 ----
  if (hasRefs && caps.subjectRefs === 0) {
    return {
      request: req,
      degradations,
      fatal: `模型${modelCtx(opts)} 不支持人物主体参考(需 S2V 类模型;admin /admin/llm 调整路由或改用首帧模式)`,
    };
  }
  if (caps.refsExcludeFrames && hasRefs && hasFrames) {
    return {
      request: req,
      degradations,
      fatal: `模型${modelCtx(opts)} 的参考图与首/尾帧互斥,不能同时提交`,
    };
  }

  // ---- 参数级:自动适配 + 记录 ----
  if (hasRefs && out.refImages!.length > caps.subjectRefs) {
    const kept = out.refImages!.slice(0, caps.subjectRefs);
    degradations.push({ field: "refImages", from: `${out.refImages!.length} 张`, to: `${kept.length} 张(超出模型上限)` });
    out.refImages = kept;
  }
  if (out.firstFrameImage && !caps.firstFrame) {
    degradations.push({ field: "firstFrameImage", from: "首帧", to: "丢弃(模型不支持 I2V 首帧)" });
    delete out.firstFrameImage;
  }
  if (out.lastFrameImage && (!caps.lastFrame || !out.firstFrameImage)) {
    degradations.push({ field: "lastFrameImage", from: "尾帧", to: caps.lastFrame ? "丢弃(尾帧须配首帧)" : "丢弃(模型不支持尾帧)" });
    delete out.lastFrameImage;
  }
  // 降级丢掉图之后再看:一张图都不带、模型又不能只用提示词生成,提交了只会被渠道拒绝或出废片
  const imageless = !out.firstFrameImage && !out.lastFrameImage && (out.refImages?.length ?? 0) === 0;
  if (imageless && !caps.textOnly) {
    return {
      request: req,
      degradations,
      fatal: `模型${modelCtx(opts)} 不能只用提示词生成,请接一张首帧或参考图,或换一个模型`,
    };
  }
  if (out.durationSec !== undefined && !durationSupported(out.durationSec, caps)) {
    const snapped = snapDuration(out.durationSec, caps);
    degradations.push({ field: "durationSec", from: `${out.durationSec}s`, to: snapped === undefined ? "渠道默认" : `${snapped}s` });
    out.durationSec = snapped;
  }
  if (out.prompt.length > caps.maxPromptChars) {
    degradations.push({ field: "prompt", from: `${out.prompt.length} 字`, to: `截断至 ${caps.maxPromptChars} 字` });
    out.prompt = out.prompt.slice(0, caps.maxPromptChars);
  }
  if (out.resolution && caps.resolutions.length > 0) {
    const hit = caps.resolutions.find((r) => r.toLowerCase() === out.resolution!.toLowerCase());
    if (hit) out.resolution = hit;
    else {
      degradations.push({ field: "resolution", from: out.resolution, to: caps.defaultResolution ?? "渠道默认" });
      if (caps.defaultResolution) out.resolution = caps.defaultResolution;
      else delete out.resolution;
    }
  }
  if (!out.resolution && caps.defaultResolution) out.resolution = caps.defaultResolution;
  // 没有首帧时没有画面可跟随:明确按 16:9 出片,不交给渠道默认(ADR-030 修订)
  if (!out.firstFrameImage && (caps.ratios ?? []).includes(NO_FRAME_RATIO)) {
    if (out.ratio && out.ratio !== NO_FRAME_RATIO && out.ratio !== "adaptive") {
      degradations.push({ field: "ratio", from: out.ratio, to: `${NO_FRAME_RATIO}(没有首帧时统一横屏)` });
    }
    out.ratio = NO_FRAME_RATIO;
  } else if (out.ratio) {
    const framed = Boolean(out.firstFrameImage || out.lastFrameImage);
    if (out.ratio !== "adaptive" && framed && caps.framesForceAdaptiveRatio) {
      degradations.push({ field: "ratio", from: out.ratio, to: "adaptive(首帧模式只能跟随首帧)" });
      out.ratio = "adaptive";
    } else if (out.ratio !== "adaptive" && !(caps.ratios ?? []).includes(out.ratio)) {
      degradations.push({ field: "ratio", from: out.ratio, to: "渠道默认" });
      delete out.ratio;
    }
  }
  if (out.generateAudio && !caps.audio) {
    degradations.push({ field: "generateAudio", from: "有声", to: "静音(模型不支持原生音频)" });
    delete out.generateAudio;
  }
  return { request: out, degradations };
}
