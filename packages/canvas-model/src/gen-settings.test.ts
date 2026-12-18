import { describe, expect, it } from "vitest";
import { Shot, type BeatBoard } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import {
  beatGenSettings,
  capabilityLine,
  estimateVideoMilli,
  formatYuan,
  nextBeatGen,
  perSecondMilli,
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
  cost: { table: [{ unit: "video_mtok", tiers: { "480p": 49_000_000, "720p": 49_000_000, "1080p": 53_900_000 } }], currency: "CNY" },
};
const H3: GenVideoModel = {
  key: "minimax-h3",
  label: "H3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: true, subjectRefs: 9, refsExcludeFrames: true, textOnly: true, maxPromptChars: 7000,
    durations: [], durationRange: { min: 4, max: 15 }, resolutions: ["768P", "2K"], defaultResolution: "768P",
  },
  cost: { table: [{ unit: "second", tiers: { "768P": 500_000, "2K": 800_000 } }], currency: "CNY" },
};
const HAILUO: GenVideoModel = {
  key: "hailuo-2-3",
  label: "海螺 2.3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false, textOnly: true, maxPromptChars: 2000,
    durations: [6, 10], resolutions: ["768p", "1080p"], defaultResolution: "768p",
  },
  cost: { table: [{ unit: "clip", tiers: { "6s": 2_000_000, "10s": 4_000_000 } }], currency: "CNY" },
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
    expect(offline.costMilli).toBeUndefined();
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
    // 4 秒 720p:4 × 1280 × 720 × 24 ÷ 1024 = 86400 token,每百万 49 元
    expect(s.costMilli).toBe(Math.ceil((86_400 * 49_000) / 1_000_000));
    expect(estimateVideoMilli(H3.cost, 6, "768p")).toBe(3000);
    expect(estimateVideoMilli(H3.cost, 6, "1080p")).toBeUndefined();
    expect(estimateVideoMilli(HAILUO.cost, 6, "768p")).toBe(2000);
    expect(estimateVideoMilli(HAILUO.cost, 10, "768p")).toBe(4000);
    // 按条计价落到不短于时长的那一档;比最长的一档还长时算不出来
    expect(estimateVideoMilli(HAILUO.cost, 8, "768p")).toBe(4000);
    expect(estimateVideoMilli(HAILUO.cost, 12, "768p")).toBeUndefined();
    // 美元渠道按汇率折人民币
    expect(estimateVideoMilli({ table: [{ unit: "second", price: 100_000 }], currency: "USD" }, 6, undefined)).toBe(4200);
    expect(perSecondMilli(H3.cost, "2K")).toBe(800);
    expect(perSecondMilli(SEEDANCE.cost, "720p")).toBe(Math.ceil((21_600 * 49_000) / 1_000_000));
    expect(perSecondMilli(HAILUO.cost, "768p")).toBeUndefined();
    expect(formatYuan(4234)).toBe("¥4.23");
    expect(formatYuan(3)).toBe("不到 ¥0.01");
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
