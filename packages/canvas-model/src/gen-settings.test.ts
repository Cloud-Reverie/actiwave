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
  id: "m-seedance",
  label: "Seedance 2.5",
  isDefault: true,
  capabilities: {
    firstFrame: true, lastFrame: true, subjectRefs: 30, refsExcludeFrames: true, textOnly: true, maxPromptChars: 2000,
    durations: [], durationRange: { min: 4, max: 30 }, resolutions: ["480p", "720p", "1080p"], defaultResolution: "720p",
  },
  pricing: { video: { unit: "mtoken", rates: { "480p": 49_000, "720p": 49_000, "1080p": 53_900 } }, perCallMilli: null, video6Milli: null, video10Milli: null },
};
const H3: GenVideoModel = {
  id: "m-h3",
  label: "H3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: true, subjectRefs: 9, refsExcludeFrames: true, textOnly: true, maxPromptChars: 7000,
    durations: [], durationRange: { min: 4, max: 15 }, resolutions: ["768P", "2K"], defaultResolution: "768P",
  },
  pricing: { video: { unit: "second", rates: { "768P": 500, "2K": 800 } }, perCallMilli: null, video6Milli: null, video10Milli: null },
};
const HAILUO: GenVideoModel = {
  id: "m-hailuo",
  label: "海螺 2.3",
  isDefault: false,
  capabilities: {
    firstFrame: true, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false, textOnly: true, maxPromptChars: 2000,
    durations: [6, 10], resolutions: ["768p", "1080p"], defaultResolution: "768p",
  },
  pricing: { video: null, perCallMilli: 1500, video6Milli: 2000, video10Milli: 4000 },
};
const MODELS = [SEEDANCE, H3, HAILUO];

function doc(durationMs: number, entry?: Omit<BeatBoard, "beatId">): ShotDoc {
  return joinShotDoc(Shot.parse({ id: "s1", beats: [{ id: "b1", description: "推门", durationMs }] }), {
    nodes: [],
    beats: entry ? [{ beatId: "b1", ...entry }] : [],
  });
}

describe("本拍生成设置", () => {
  it("模型:拍上选的 → 作品默认 → 后台;停用的回退并说明", () => {
    expect(beatGenSettings(doc(4000), "b1", MODELS, {})).toMatchObject({ model: { id: "m-seedance" }, modelFrom: "route", resolution: "720p", overridden: false, notices: [] });
    expect(beatGenSettings(doc(4000), "b1", MODELS, { videoModelId: "m-h3" })).toMatchObject({ model: { id: "m-h3" }, modelFrom: "work", workModel: { id: "m-h3" }, resolution: "768P" });
    const own = beatGenSettings(doc(4000, { gen: { modelId: "m-hailuo" } }), "b1", MODELS, { videoModelId: "m-h3" });
    expect(own).toMatchObject({ model: { id: "m-hailuo" }, modelFrom: "beat", workModel: { id: "m-h3" }, overridden: true, resolution: "768p" });

    const gone = beatGenSettings(doc(4000, { gen: { modelId: "m-gone" } }), "b1", MODELS, { videoModelId: "m-also-gone" });
    expect(gone).toMatchObject({ model: { id: "m-seedance" }, modelFrom: "route" });
    expect(gone.notices).toEqual(["这一拍单独选的视频模型现在不能用，这次用后台默认的模型", "作品默认的视频模型现在不能用，这次用后台默认的模型"]);
    expect(beatGenSettings(doc(4000), "b1", [], {})).toMatchObject({ modelFrom: "route", durationSec: 4 });
    expect(beatGenSettings(doc(4000), "b1", [], {}).model).toBeUndefined();
  });

  it("分辨率:拍上选的 → 作品默认的档(这个模型有才算)→ 模型默认档;拍上选的档模型没有时说明", () => {
    expect(beatGenSettings(doc(4000), "b1", MODELS, { resolution: "1080P" }).resolution).toBe("1080p");
    // 作品默认的档是给 Seedance 定的,拍上换成 H3:H3 没有这一档,用 H3 的默认档,不说明
    const h3 = beatGenSettings(doc(4000, { gen: { modelId: "m-h3" } }), "b1", MODELS, { resolution: "1080p" });
    expect(h3).toMatchObject({ resolution: "768P", notices: [] });
    const wrong = beatGenSettings(doc(4000, { gen: { modelId: "m-h3", resolution: "4k" } }), "b1", MODELS, {});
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
    expect(estimateVideoMilli(H3.pricing, 6, "768p")).toBe(3000);
    expect(estimateVideoMilli(H3.pricing, 6, "1080p")).toBeUndefined();
    expect(estimateVideoMilli(HAILUO.pricing, 6, "768p")).toBe(4000);
    expect(estimateVideoMilli({ video: null, perCallMilli: 1200, video6Milli: null, video10Milli: null }, 6, undefined)).toBe(1200);
    expect(perSecondMilli(H3.pricing, "2K")).toBe(800);
    expect(perSecondMilli(SEEDANCE.pricing, "720p")).toBeCloseTo((21_600 * 49_000) / 1_000_000);
    expect(perSecondMilli(HAILUO.pricing, "768p")).toBeUndefined();
    expect(formatYuan(4234)).toBe("¥4.23");
    expect(formatYuan(3)).toBe("不到 ¥0.01");
  });

  it("小层里选完:和作品默认一样就不存,否则存模型和档;换模型时跳到新模型的默认档", () => {
    expect(nextBeatGen(MODELS, {}, { modelId: "m-seedance" })).toBeUndefined();
    expect(nextBeatGen(MODELS, {}, { modelId: "m-seedance", resolution: "1080p" })).toEqual({ modelId: "m-seedance", resolution: "1080p" });
    expect(nextBeatGen(MODELS, {}, { modelId: "m-h3" })).toEqual({ modelId: "m-h3", resolution: "768P" });
    expect(nextBeatGen(MODELS, { videoModelId: "m-h3", resolution: "2K" }, { modelId: "m-h3" })).toBeUndefined();
    expect(nextBeatGen(MODELS, { videoModelId: "m-h3", resolution: "2K" }, { modelId: "m-h3", resolution: "768p" })).toEqual({ modelId: "m-h3", resolution: "768P" });
    expect(nextBeatGen(MODELS, {}, { modelId: "m-gone" })).toBeUndefined();
  });

  it("能力的一句话", () => {
    expect(capabilityLine(SEEDANCE.capabilities)).toBe("首帧 · 尾帧 · 最多 30 张参考 · 可只用提示词 · 4～30 秒");
    expect(capabilityLine(HAILUO.capabilities)).toBe("首帧 · 可只用提示词 · 6 或 10 秒");
  });
});
