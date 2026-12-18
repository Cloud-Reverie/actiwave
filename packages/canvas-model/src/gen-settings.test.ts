import { describe, expect, it } from "vitest";
import { Shot, type BeatBoard } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import {
  beatGenSettings,
  capabilityLine,
  estimateText,
  estimateVideoPoints,
  formatPts,
  nextBeatGen,
  perSecondPoints,
  pricingNote,
  snapDurationSec,
  type GenVideoModel,
} from "./gen-settings";

const SEEDANCE: GenVideoModel = {
  key: "seedance-2-5",
  label: "Seedance 2.5",
  isDefault: true,
  capabilities: {
    firstFrame: true, lastFrame: true, subjectRefs: 30, refsExcludeFrames: true, textOnly: true, maxPromptChars: 2000,
    durations: [], durationRange: { min: 4, max: 30 }, resolutions: ["480p", "720p", "1080p"], defaultResolution: "720p",
  },
  // 售价(千分之一点):成本 ¥49 / 百万 token 按系数 1、汇率 7 折成 700 点
  price: { table: [{ unit: "video_mtok", tiers: { "480p": 700_000, "720p": 700_000, "1080p": 770_000 } }], discountPermille: 1000 },
};
const H3: GenVideoModel = {
  key: "minimax-h3",
  label: "H3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: true, subjectRefs: 9, refsExcludeFrames: true, textOnly: true, maxPromptChars: 7000,
    durations: [], durationRange: { min: 4, max: 15 }, resolutions: ["768P", "2K"], defaultResolution: "768P",
  },
  price: { table: [{ unit: "second", tiers: { "768P": 7_143, "2K": 11_429 } }], discountPermille: 1000 },
};
const HAILUO: GenVideoModel = {
  key: "hailuo-2-3",
  label: "海螺 2.3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false, textOnly: true, maxPromptChars: 2000,
    durations: [6, 10], resolutions: ["768p", "1080p"], defaultResolution: "768p",
  },
  price: { table: [{ unit: "clip", tiers: { "6s": 28_572, "10s": 57_143 } }], discountPermille: 1000 },
};
const OLD: GenVideoModel = { ...HAILUO, key: "hailuo-02", label: "Hailuo 02", offline: true };
const MODELS = [SEEDANCE, H3, HAILUO, OLD];

function doc(durationMs: number, entry?: Omit<BeatBoard, "beatId">): ShotDoc {
  return joinShotDoc(Shot.parse({ id: "s1", beats: [{ id: "b1", description: "推门", durationMs }] }), {
    nodes: [],
    beats: entry ? [{ beatId: "b1", ...entry }] : [],
  });
}

describe("本拍生成设置", () => {
  it("模型:拍上选的 → 作品默认 → 后台;点名的模型已下线或不认识时不回退,要创作者换一个", () => {
    expect(beatGenSettings(doc(4000), "b1", MODELS, {})).toMatchObject({ model: { key: "seedance-2-5" }, modelFrom: "route", resolution: "720p", overridden: false, notices: [] });
    expect(beatGenSettings(doc(4000), "b1", MODELS, { videoModelKey: "minimax-h3" })).toMatchObject({ model: { key: "minimax-h3" }, modelFrom: "work", workModel: { key: "minimax-h3" }, resolution: "768P" });
    const own = beatGenSettings(doc(4000, { gen: { modelKey: "hailuo-2-3" } }), "b1", MODELS, { videoModelKey: "minimax-h3" });
    expect(own).toMatchObject({ model: { key: "hailuo-2-3" }, modelFrom: "beat", workModel: { key: "minimax-h3" }, overridden: true, resolution: "768p" });

    const offline = beatGenSettings(doc(4000, { gen: { modelKey: "hailuo-02" } }), "b1", MODELS, { videoModelKey: "minimax-h3" });
    expect(offline).toMatchObject({ model: { key: "hailuo-02", offline: true }, modelFrom: "beat", blocked: "这一拍选的视频模型「Hailuo 02」已下线，请换一个模型" });
    expect(offline.estimate).toBeUndefined();
    const gone = beatGenSettings(doc(4000), "b1", MODELS, { videoModelKey: "deleted-model" });
    expect(gone).toMatchObject({ model: { key: "deleted-model", offline: true }, modelFrom: "work", blocked: "作品默认的视频模型「deleted-model」已下线，请换一个模型" });
    // 作品默认下线了:小层里「作品默认」那张落到后台默认
    expect(gone.workModel).toMatchObject({ key: "seedance-2-5" });
    expect(beatGenSettings(doc(4000), "b1", [], {})).toMatchObject({ modelFrom: "route", durationSec: 4 });
    expect(beatGenSettings(doc(4000), "b1", [], {}).model).toBeUndefined();
  });

  it("分辨率:拍上选的 → 作品默认的档(这个模型有才算)→ 模型默认档;拍上选的档模型没有时说明", () => {
    expect(beatGenSettings(doc(4000), "b1", MODELS, { resolution: "1080P" }).resolution).toBe("1080p");
    // 作品默认的档是给 Seedance 定的,拍上换成 H3:H3 没有这一档,用 H3 的默认档,不说明
    const h3 = beatGenSettings(doc(4000, { gen: { modelKey: "minimax-h3" } }), "b1", MODELS, { resolution: "1080p" });
    expect(h3).toMatchObject({ resolution: "768P", notices: [] });
    const wrong = beatGenSettings(doc(4000, { gen: { modelKey: "minimax-h3", resolution: "4k" } }), "b1", MODELS, {});
    expect(wrong.resolution).toBe("768P");
    expect(wrong.notices).toEqual(["H3 没有 4k 这一档，这次用 768P"]);
  });

  it("时长按模型范围取整,估价和预占额度同一个算法", () => {
    expect(snapDurationSec(2, SEEDANCE.capabilities)).toBe(4);
    expect(snapDurationSec(31.4, SEEDANCE.capabilities)).toBe(30);
    expect(snapDurationSec(8, HAILUO.capabilities)).toBe(6); // 平手取小的
    expect(snapDurationSec(8.6, HAILUO.capabilities)).toBe(10);
    expect(snapDurationSec(0.2, { durations: [] })).toBe(1);

    const s = beatGenSettings(doc(2000), "b1", MODELS, {});
    expect(s).toMatchObject({ beatSec: 2, durationSec: 4 });
    // 4 秒 720p:4 × 1280 × 720 × 24 ÷ 1024 = 86400 token,每百万 700 点
    expect(s.estimate).toEqual({ listMpt: 60_480, mpt: 60_480 });
    expect(estimateVideoPoints(H3.price, 6, "768p")).toEqual({ listMpt: 42_858, mpt: 42_858 });
    expect(estimateVideoPoints(H3.price, 6, "1080p")).toBeUndefined();
    expect(estimateVideoPoints(HAILUO.price, 6, "768p")?.mpt).toBe(28_572);
    expect(estimateVideoPoints(HAILUO.price, 10, "768p")?.mpt).toBe(57_143);
    // 按条计价落到不短于时长的那一档;比最长的一档还长时算不出来
    expect(estimateVideoPoints(HAILUO.price, 8, "768p")?.mpt).toBe(57_143);
    expect(estimateVideoPoints(HAILUO.price, 12, "768p")).toBeUndefined();
    // 模型折扣:标价照算,乘完折扣向上取整
    const sale = { table: [{ unit: "second" as const, price: 7_143 }], discountPermille: 800 };
    expect(estimateVideoPoints(sale, 6, undefined)).toEqual({ listMpt: 42_858, mpt: 34_287 });
    expect(estimateText({ listMpt: 42_858, mpt: 34_287 })).toBe("约 34.3 点（原价 42.9）");
    expect(estimateText({ listMpt: 42_858, mpt: 42_858 })).toBe("约 42.9 点");
    expect(pricingNote(sale)).toBe("按秒计价 · 优惠 8 折");
    expect(perSecondPoints(H3.price, "2K")).toBe(11_429);
    expect(perSecondPoints(SEEDANCE.price, "720p")).toBe(15_120);
    expect(perSecondPoints(sale, "720p")).toBe(5_715);
    expect(perSecondPoints(HAILUO.price, "768p")).toBeUndefined();
    expect(formatPts(4234)).toBe("4.2 点");
    expect(formatPts(3)).toBe("不到 0.1 点");
  });

  it("小层里选完:和作品默认一样就不存,否则存模型和档;换模型时跳到新模型的默认档", () => {
    expect(nextBeatGen(MODELS, {}, { modelKey: "seedance-2-5" })).toBeUndefined();
    expect(nextBeatGen(MODELS, {}, { modelKey: "seedance-2-5", resolution: "1080p" })).toEqual({ modelKey: "seedance-2-5", resolution: "1080p" });
    expect(nextBeatGen(MODELS, {}, { modelKey: "minimax-h3" })).toEqual({ modelKey: "minimax-h3", resolution: "768P" });
    expect(nextBeatGen(MODELS, { videoModelKey: "minimax-h3", resolution: "2K" }, { modelKey: "minimax-h3" })).toBeUndefined();
    expect(nextBeatGen(MODELS, { videoModelKey: "minimax-h3", resolution: "2K" }, { modelKey: "minimax-h3", resolution: "768p" })).toEqual({ modelKey: "minimax-h3", resolution: "768P" });
    expect(nextBeatGen(MODELS, {}, { modelKey: "gone" })).toBeUndefined();
    // 已下线的不能选
    expect(nextBeatGen(MODELS, {}, { modelKey: "hailuo-02" })).toBeUndefined();
  });

  it("能力的一句话", () => {
    expect(capabilityLine(SEEDANCE.capabilities)).toBe("首帧 · 尾帧 · 最多 30 张参考 · 可只用提示词 · 4～30 秒");
    expect(capabilityLine(HAILUO.capabilities)).toBe("首帧 · 可只用提示词 · 6 或 10 秒");
  });
});
