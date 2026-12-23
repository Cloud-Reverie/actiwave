import { describe, expect, it } from "vitest";
import { contextLimitsOf } from "./context-window";

const model = (patch: Partial<Parameters<typeof contextLimitsOf>[0]> = {}) => ({ upstream: "deepseek-v4.1-flash-1214", contextWindow: null, compactThreshold: null, ...patch });

describe("实际用的上下文长度和压缩阈值(ADR-093)", () => {
  it("没填:AICloud 认得的模型用真实长度,认不出的按 12.8 万;阈值跟着算", () => {
    expect(contextLimitsOf(model(), "aicloud")).toEqual({ contextWindow: 1_000_000, compactThreshold: 150_000 });
    expect(contextLimitsOf(model({ upstream: "some-new-model" }), "aicloud")).toEqual({ contextWindow: 128_000, compactThreshold: 76_800 });
    expect(contextLimitsOf(model(), "creator-local")).toEqual({ contextWindow: 128_000, compactThreshold: 76_800 });
  });
  it("填了用填的;只填上下文长度时阈值按它算", () => {
    expect(contextLimitsOf(model({ contextWindow: 200_000 }), "aicloud")).toEqual({ contextWindow: 200_000, compactThreshold: 120_000 });
    expect(contextLimitsOf(model({ compactThreshold: 300_000 }), "aicloud")).toEqual({ contextWindow: 1_000_000, compactThreshold: 300_000 });
  });
});
