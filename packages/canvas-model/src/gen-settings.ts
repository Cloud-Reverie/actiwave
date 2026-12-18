/**
 * 本拍生成设置(分镜改版第 2B 期,方案「视频生成设置怎么藏起来」):这一拍用哪个模型、哪一档、按几秒生成、大约多少钱。
 * 模型的顺序:拍上单独选的(画布板 beats[].gen)→ 作品生成默认 → 后台 video.beat 路由;分辨率:拍上选的 → 作品默认的档
 * (这个模型有才算)→ 模型的默认档。和服务端受理时(board-generate.ts)同一套顺序;页面的摘要、小层只是提前算给人看。
 * 时长 = 节拍时长按模型范围取整(和 @actiwave/generation 的 snapVideoDuration 同一个算法,服务端测试对齐两边);
 * 估价和额度预占(@actiwave/db 的 quoteCost)同一个算法,服务端测试对齐两边。
 */
import type { ShotDoc } from "./doc";
import { beatBoardOf } from "./board-ops";
import type { PlanVideoCaps } from "./gen-plan";

/** 能力表里生成设置要看的几项(和 @actiwave/api 的 VideoModelCapabilities 同名同义) */
export interface GenVideoCaps extends PlanVideoCaps {
  durations: number[];
  durationRange?: { min: number; max: number };
  resolutions: string[];
  defaultResolution?: string;
}

/** 价格(千分之一元;和 @actiwave/api 的 VideoModelOption.pricing 同形) */
export interface GenVideoPricing {
  video: { unit: "second" | "mtoken"; rates: Record<string, number> } | null;
  perCallMilli: number | null;
  video6Milli: number | null;
  video10Milli: number | null;
}

/** 创作者能选的视频模型(GET /api/creator/video-models 的一项) */
export interface GenVideoModel {
  id: string;
  label: string;
  /** 后台 video.beat 路由指向的那个 */
  isDefault: boolean;
  capabilities: GenVideoCaps;
  pricing: GenVideoPricing;
}

/** 作品生成默认里和视频有关的两项 */
export interface WorkVideoDefaults {
  videoModelId?: string;
  resolution?: string;
}

export interface BeatGenSettings {
  /** 这一拍会用的模型;undefined = 后台没有可用的视频模型 */
  model?: GenVideoModel;
  modelFrom: "beat" | "work" | "route";
  /** 作品默认这一层最后落到的模型(作品默认停用或没定时是后台的):小层里挂「作品默认」标签的那张 */
  workModel?: GenVideoModel;
  resolution?: string;
  /** 节拍时长(秒,一位小数) */
  beatSec: number;
  /** 按模型范围取整后的生成时长 */
  durationSec: number;
  /** 估价(千分之一元);算不出来(没配这一档的价)时为 undefined */
  costMilli?: number;
  /** 这一拍单独改过(画布板上有 gen) */
  overridden: boolean;
  /** 回退的说明:拍上选的模型或作品默认的模型现在不能用 */
  notices: string[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * 生成时长按模型的范围取整:先四舍五入到整秒;离散档取差值最小(平手取小的,省钱);区间模型 clamp;都不声明时原样返回整秒。
 */
export function snapDurationSec(sec: number, caps: Pick<GenVideoCaps, "durations" | "durationRange">): number {
  const whole = Math.max(1, Math.round(sec));
  if (caps.durations.length > 0) {
    if (caps.durations.includes(whole)) return whole;
    return [...caps.durations].sort((a, b) => a - b).reduce((best, d) => (Math.abs(d - whole) < Math.abs(best - whole) ? d : best));
  }
  const r = caps.durationRange;
  return r ? Math.min(Math.max(whole, r.min), r.max) : whole;
}

/** 各分辨率档的画面面积(像素),按 Seedance 官方算例反推(和 @actiwave/db 的 budget.ts 同一张表) */
const RESOLUTION_AREA: Record<string, number> = { "480p": 854 * 480, "720p": 1280 * 720, "768p": 1366 * 768, "1080p": 1920 * 1080, "2k": 2560 * 1440, "4k": 3840 * 2160 };

/** Seedance 类 token 估算:时长 × 宽 × 高 × 24 帧 ÷ 1024;认不出的档返回 undefined */
export function estimateVideoTokens(durationSec: number, resolution: string): number | undefined {
  const area = RESOLUTION_AREA[resolution.toLowerCase()];
  return area ? Math.ceil((durationSec * area * 24) / 1024) : undefined;
}

/**
 * 一次视频生成大约多少钱(千分之一元),和受理时预占额度同一个算法:按分辨率计价时按这一档,没给档按最贵的一档;
 * 按 token 计价时按估算的用量;旧的 6/10 秒两档取贵的那档;都没配时按次价。算不出来时返回 undefined。
 */
export function estimateVideoMilli(pricing: GenVideoPricing, durationSec: number, resolution: string | undefined): number | undefined {
  const v = pricing.video;
  if (v) {
    const entries = Object.entries(v.rates);
    if (entries.length === 0) return undefined;
    const rate = resolution ? entries.find(([k]) => same(k, resolution))?.[1] : Math.max(...entries.map(([, x]) => x));
    if (rate === undefined) return undefined;
    if (v.unit === "second") return Math.ceil(rate * durationSec);
    const res = resolution ?? Object.keys(v.rates).sort((a, b) => (RESOLUTION_AREA[b.toLowerCase()] ?? 0) - (RESOLUTION_AREA[a.toLowerCase()] ?? 0))[0]!;
    const tokens = estimateVideoTokens(durationSec, res);
    return tokens === undefined ? undefined : Math.ceil((tokens * rate) / 1_000_000);
  }
  if (pricing.video6Milli != null || pricing.video10Milli != null) return Math.max(pricing.video6Milli ?? 0, pricing.video10Milli ?? 0);
  return pricing.perCallMilli ?? undefined;
}

/** 每秒大约多少钱(分辨率小块上显示);按次计价的模型没有每秒价 */
export function perSecondMilli(pricing: GenVideoPricing, resolution: string): number | undefined {
  const v = pricing.video;
  if (!v) return undefined;
  const rate = Object.entries(v.rates).find(([k]) => same(k, resolution))?.[1];
  if (rate === undefined) return undefined;
  if (v.unit === "second") return rate;
  const tokens = estimateVideoTokens(1, resolution);
  return tokens === undefined ? undefined : (tokens * rate) / 1_000_000;
}

/** 计价方式的一句说明 */
export function pricingNote(pricing: GenVideoPricing): string {
  if (pricing.video?.unit === "mtoken") return "按用量计价，出片后按实际用量结算";
  if (pricing.video?.unit === "second") return "按秒计价";
  return "按次计价";
}

/** 千分之一元 → 「¥4.23」;不到一分钱写「不到 ¥0.01」 */
export function formatYuan(milli: number): string {
  if (milli > 0 && milli < 10) return "不到 ¥0.01";
  return `¥${(milli / 1000).toFixed(2)}`;
}

/** 这个模型用哪一档:想要的档模型有就用它(按能力表的写法),否则模型的默认档;能力表不限档时原样给 */
export function resolutionFor(model: GenVideoModel, wanted: string | undefined): string | undefined {
  const caps = model.capabilities;
  if (wanted && caps.resolutions.length === 0) return wanted;
  const hit = wanted ? caps.resolutions.find((r) => same(r, wanted)) : undefined;
  return hit ?? caps.defaultResolution ?? caps.resolutions[0];
}

/** 作品默认这一层落到的模型:作品默认在列表里就是它,否则后台的(列表里 isDefault 的那个) */
export function workVideoModelOf(models: readonly GenVideoModel[], work: WorkVideoDefaults): GenVideoModel | undefined {
  return models.find((m) => m.id === work.videoModelId) ?? models.find((m) => m.isDefault);
}

/** 一拍的生成设置。models 是创作者能选的模型(停用、没配价格的不在里面) */
export function beatGenSettings(doc: ShotDoc, beatId: string, models: readonly GenVideoModel[], work: WorkVideoDefaults): BeatGenSettings {
  const beat = doc.beats.find((b) => b.id === beatId);
  const gen = beatBoardOf(doc, beatId)?.gen;
  const notices: string[] = [];
  const own = gen?.modelId ? models.find((m) => m.id === gen.modelId) : undefined;
  const workPick = work.videoModelId ? models.find((m) => m.id === work.videoModelId) : undefined;
  const route = models.find((m) => m.isDefault);
  if (gen?.modelId && !own) notices.push(`这一拍单独选的视频模型现在不能用，这次用${workPick ? "作品默认" : "后台默认"}的模型`);
  if (work.videoModelId && !workPick) notices.push("作品默认的视频模型现在不能用，这次用后台默认的模型");
  const model = own ?? workPick ?? route;
  const modelFrom = own ? "beat" : workPick ? "work" : "route";
  const workModel = workPick ?? route;

  let resolution: string | undefined;
  if (model) {
    const workRes = work.resolution && (model.capabilities.resolutions.length === 0 || model.capabilities.resolutions.some((r) => same(r, work.resolution!)))
      ? work.resolution
      : undefined;
    const wanted = gen?.resolution ?? workRes;
    resolution = resolutionFor(model, wanted);
    if (gen?.resolution && model.capabilities.resolutions.length > 0 && !model.capabilities.resolutions.some((r) => same(r, gen.resolution!))) {
      notices.push(`${model.label} 没有 ${gen.resolution} 这一档，这次用 ${resolution ?? "渠道默认"}`);
    }
  }
  const beatSec = Math.round((beat?.durationMs ?? 0) / 100) / 10;
  const durationSec = model ? snapDurationSec(beatSec, model.capabilities) : Math.max(1, Math.round(beatSec));
  const costMilli = model ? estimateVideoMilli(model.pricing, durationSec, resolution) : undefined;
  return {
    ...(model ? { model } : {}),
    modelFrom,
    ...(workModel ? { workModel } : {}),
    ...(resolution ? { resolution } : {}),
    beatSec,
    durationSec,
    ...(costMilli !== undefined ? { costMilli } : {}),
    overridden: Boolean(gen && (gen.modelId || gen.resolution)),
    notices,
  };
}

/**
 * 小层里选了模型或分辨率之后,这一拍画布板上 gen 该存什么:和作品默认这一层落到的完全一样时不存(回到跟随作品默认),
 * 否则存模型和分辨率两项。换模型时分辨率跳到新模型的默认档(作品默认的档新模型有时用它)。
 */
export function nextBeatGen(
  models: readonly GenVideoModel[],
  work: WorkVideoDefaults,
  pick: { modelId: string; resolution?: string },
): { modelId: string; resolution?: string } | undefined {
  const model = models.find((m) => m.id === pick.modelId);
  if (!model) return undefined;
  const workModel = workVideoModelOf(models, work);
  const workRes = workModel ? resolutionFor(workModel, work.resolution) : undefined;
  const resolution = pick.resolution ? resolutionFor(model, pick.resolution) : resolutionFor(model, model.id === workModel?.id ? work.resolution : undefined);
  if (workModel && model.id === workModel.id && (resolution ?? "") === (workRes ?? "")) return undefined;
  return { modelId: model.id, ...(resolution ? { resolution } : {}) };
}

/** 能力的一句话(模型卡片上):首帧 · 尾帧 · 最多 30 张参考 · 4～30 秒 */
export function capabilityLine(caps: GenVideoCaps): string {
  const parts: string[] = [];
  if (caps.firstFrame) parts.push("首帧");
  if (caps.lastFrame) parts.push("尾帧");
  if (caps.subjectRefs > 0) parts.push(caps.subjectRefs === 1 ? "1 张参考" : `最多 ${caps.subjectRefs} 张参考`);
  if (caps.textOnly) parts.push("可只用提示词");
  if (caps.durationRange) parts.push(`${caps.durationRange.min}～${caps.durationRange.max} 秒`);
  else if (caps.durations.length > 0) parts.push(`${[...caps.durations].sort((a, b) => a - b).join(" 或 ")} 秒`);
  return parts.join(" · ");
}
