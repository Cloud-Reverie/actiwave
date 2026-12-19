/**
 * 本拍生成设置(分镜改版第 2B 期,方案「视频生成设置怎么藏起来」):这一拍用哪个模型、哪一档、按几秒生成、大约多少钱。
 * 模型的顺序:拍上单独选的(画布板 beats[].gen)→ 作品生成默认 → 后台 video.beat 路由;分辨率:拍上选的 → 作品默认的档
 * (这个模型有才算)→ 模型的默认档。和服务端受理时(board-generate.ts)同一套顺序;页面的摘要、小层只是提前算给人看。
 * 时长 = 节拍时长按模型范围取整(和 @actiwave/generation 的 snapVideoDuration 同一个算法,服务端测试对齐两边);
 * 估价和预占点数用同一段代码(@actiwave/db/price):售价价目 × 用量得标价点数,再乘模型折扣(ADR-085;额度池、套餐的折扣挑池时再乘)。
 */
import type { ShotDoc } from "./doc";
import { beatBoardOf } from "./board-ops";
import type { PlanVideoCaps } from "./gen-plan";
import { discounted, entryOf, estimateVideoTokens, formatPoints, priceAmount, unitRate, videoUsage, type PriceTable } from "@actiwave/db/price";

/** 能力表里生成设置要看的几项(和 @actiwave/api 的 VideoModelCapabilities 同名同义) */
export interface GenVideoCaps extends PlanVideoCaps {
  durations: number[];
  durationRange?: { min: number; max: number };
  resolutions: string[];
  defaultResolution?: string;
}

/** 售价(和 @actiwave/api 的 VideoModelOption.price 同形;价目表见 @actiwave/db/price,单价是千分之一点)和模型折扣(千分比) */
export interface GenModelPrice {
  table: PriceTable;
  discountPermille: number;
}

/** 估出来的点数(千分之一点):标价和乘了模型折扣的 */
export interface PointsEstimate {
  listMpt: number;
  mpt: number;
}

/** 创作者能选的视频模型(GET /api/creator/video-models 的一项) */
export interface GenVideoModel {
  /** 模型标识(作品里存它) */
  key: string;
  label: string;
  /** 后台 video.beat 路由指向的那个 */
  isDefault: boolean;
  /** 已下线:作品里还有人选着它才列出来,不能再用来生成,选择器里显示成灰色「（已下线）」 */
  offline?: boolean;
  capabilities: GenVideoCaps;
  price: GenModelPrice;
}

/** 作品生成默认里和视频有关的两项 */
export interface WorkVideoDefaults {
  videoModelKey?: string;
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
  /** 估出来的点数;算不出来(没配这一档的价)时为 undefined */
  estimate?: PointsEstimate;
  /** 这一拍单独改过(画布板上有 gen) */
  overridden: boolean;
  /** 说明:选的分辨率这个模型没有,这次用了别的档 */
  notices: string[];
  /** 生成不了的原因:点名的模型(拍上单独选的、作品默认)已下线或不认识,要创作者自己换一个;后台默认的模型不能用 */
  blocked?: string;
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

/**
 * 一次视频生成大约多少点,和受理时预占同一个算法(@actiwave/db/price 的 videoUsage、priceAmount、discounted):
 * 按秒计价按这一档,按 token 计价按估算的用量,按条计价按时长那一档;没给档按最贵的一档。算不出来时返回 undefined。
 */
export function estimateVideoPoints(price: GenModelPrice, durationSec: number, resolution: string | undefined): PointsEstimate | undefined {
  try {
    const listMpt = priceAmount(price.table, videoUsage(price.table, { durationSec, resolution }));
    return { listMpt, mpt: discounted(listMpt, price.discountPermille) };
  } catch {
    return undefined;
  }
}

/** 每秒大约多少点(千分之一点,乘了模型折扣,分辨率小块上显示);按条计价的模型没有每秒价 */
export function perSecondPoints(price: GenModelPrice, resolution: string): number | undefined {
  const per = entryOf(price.table, "second");
  const mtok = entryOf(price.table, "video_mtok");
  try {
    if (per) return discounted(unitRate(per, resolution), price.discountPermille);
    if (!mtok) return undefined;
    return discounted((estimateVideoTokens(1, resolution) * unitRate(mtok, resolution)) / 1_000_000, price.discountPermille);
  } catch {
    return undefined;
  }
}

/** 计价方式的一句说明 */
export function pricingNote(price: GenModelPrice): string {
  const note = entryOf(price.table, "video_mtok") ? "按用量计价，出片后按实际用量结算" : entryOf(price.table, "second") ? "按秒计价" : "按条计价";
  return price.discountPermille < 1000 ? `${note} · 优惠 ${(price.discountPermille / 100).toFixed(1).replace(/\.0$/, "")} 折` : note;
}

/** 千分之一点 → 「12.3 点」(和服务端、后台同一规则) */
export const formatPts = (mpt: number) => formatPoints(mpt);

/** 估价的文字:「约 75.6 点」,打了折带上标价「约 60.5 点（原价 75.6）」 */
export function estimateText(e: PointsEstimate): string {
  return e.listMpt > e.mpt ? `约 ${formatPoints(e.mpt)}（原价 ${formatPoints(e.listMpt, false)}）` : `约 ${formatPoints(e.mpt)}`;
}

/** 这个模型用哪一档:想要的档模型有就用它(按能力表的写法),否则模型的默认档;能力表不限档时原样给 */
export function resolutionFor(model: GenVideoModel, wanted: string | undefined): string | undefined {
  const caps = model.capabilities;
  if (wanted && caps.resolutions.length === 0) return wanted;
  const hit = wanted ? caps.resolutions.find((r) => same(r, wanted)) : undefined;
  return hit ?? caps.defaultResolution ?? caps.resolutions[0];
}

/** 能用的(没下线的)模型 */
const usable = (m: GenVideoModel | undefined): GenVideoModel | undefined => (m && !m.offline ? m : undefined);

/** 作品默认这一层落到的模型:作品默认在列表里、没下线就是它,否则后台的(列表里 isDefault 的那个) */
export function workVideoModelOf(models: readonly GenVideoModel[], work: WorkVideoDefaults): GenVideoModel | undefined {
  return usable(models.find((m) => m.key === work.videoModelKey)) ?? models.find((m) => m.isDefault);
}

/** 列表里找不到的模型标识(后台删掉了):按已下线显示,名字用标识 */
const goneModel = (key: string): GenVideoModel => ({
  key, label: key, isDefault: false, offline: true,
  capabilities: { firstFrame: false, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false, textOnly: false, maxPromptChars: 2000, durations: [], resolutions: [] },
  price: { table: [], discountPermille: 1000 },
});

/**
 * 一拍的生成设置。models 是创作者能选的模型,外加作品里还选着的已下线模型(offline)。
 * 点名的模型(拍上单独选的、作品默认)已下线或不认识时不回退,blocked 写明原因,创作者自己换一个(ADR-082)。
 */
export function beatGenSettings(doc: ShotDoc, beatId: string, models: readonly GenVideoModel[], work: WorkVideoDefaults): BeatGenSettings {
  const beat = doc.beats.find((b) => b.id === beatId);
  const gen = beatBoardOf(doc, beatId)?.gen;
  const notices: string[] = [];
  const find = (key: string) => models.find((m) => m.key === key) ?? goneModel(key);
  const own = gen?.modelKey ? find(gen.modelKey) : undefined;
  const workPick = !own && work.videoModelKey ? find(work.videoModelKey) : undefined;
  const route = models.find((m) => m.isDefault);
  const model = own ?? workPick ?? route;
  const modelFrom = own ? "beat" : workPick ? "work" : "route";
  const workModel = workVideoModelOf(models, work);
  let blocked: string | undefined;
  if (model?.offline) {
    blocked = modelFrom === "beat"
      ? `这一拍选的视频模型「${model.label}」已下线，请换一个模型`
      : modelFrom === "work"
        ? `作品默认的视频模型「${model.label}」已下线，请换一个模型`
        : `后台默认的视频模型「${model.label}」暂时不能用`;
  }

  let resolution: string | undefined;
  if (model && !blocked) {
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
  const durationSec = model && !blocked ? snapDurationSec(beatSec, model.capabilities) : Math.max(1, Math.round(beatSec));
  const estimate = model && !blocked ? estimateVideoPoints(model.price, durationSec, resolution) : undefined;
  return {
    ...(model ? { model } : {}),
    modelFrom,
    ...(workModel ? { workModel } : {}),
    ...(resolution ? { resolution } : {}),
    beatSec,
    durationSec,
    ...(estimate !== undefined ? { estimate } : {}),
    overridden: Boolean(gen && (gen.modelKey || gen.resolution)),
    notices,
    ...(blocked ? { blocked } : {}),
  };
}

/**
 * 小层里选了模型或分辨率之后,这一拍画布板上 gen 该存什么:和作品默认这一层落到的完全一样时不存(回到跟随作品默认),
 * 否则存模型和分辨率两项。换模型时分辨率跳到新模型的默认档(作品默认的档新模型有时用它)。已下线的模型不能选。
 */
export function nextBeatGen(
  models: readonly GenVideoModel[],
  work: WorkVideoDefaults,
  pick: { modelKey: string; resolution?: string },
): { modelKey: string; resolution?: string } | undefined {
  const model = usable(models.find((m) => m.key === pick.modelKey));
  if (!model) return undefined;
  const workModel = workVideoModelOf(models, work);
  const workRes = workModel ? resolutionFor(workModel, work.resolution) : undefined;
  const resolution = pick.resolution ? resolutionFor(model, pick.resolution) : resolutionFor(model, model.key === workModel?.key ? work.resolution : undefined);
  if (workModel && model.key === workModel.key && (resolution ?? "") === (workRes ?? "")) return undefined;
  return { modelKey: model.key, ...(resolution ? { resolution } : {}) };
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
