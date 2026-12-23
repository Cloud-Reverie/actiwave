import { describe, expect, it } from "vitest";
import { autoThresholdFor, modelContext, parseTokens, tokensText } from "./model-context";

describe("模型的上下文长度和压缩阈值", () => {
  it("认带千分位的整数;空是自动", () => {
    expect(parseTokens("1,000,000")).toBe(1_000_000);
    expect(parseTokens(" ")).toBeNull();
    expect(parseTokens("15万")).toBeNaN();
    expect(tokensText(150_000)).toBe("150,000");
    expect(tokensText(null)).toBe("");
  });
  it("阈值按生效的上下文长度检查;还不知道上下文长度时只查下限", () => {
    expect(modelContext("", "", 1_000_000)).toEqual({ contextWindow: null, compactThreshold: null });
    expect(modelContext("", "200,000", 1_000_000)).toEqual({ contextWindow: null, compactThreshold: 200_000 });
    expect(modelContext("200000", "200000", 1_000_000)).toHaveProperty("error");
    expect(modelContext("", "200000", null)).toEqual({ contextWindow: null, compactThreshold: 200_000 });
    expect(modelContext("", "100", null)).toHaveProperty("error");
    expect(modelContext("10", "", null)).toHaveProperty("error");
    expect(modelContext("abc", "", null)).toHaveProperty("error");
  });
  it("自动阈值跟着填的上下文长度变", () => {
    expect(autoThresholdFor("", 1_000_000)).toBe(150_000);
    expect(autoThresholdFor("128000", 1_000_000)).toBe(76_800);
    expect(autoThresholdFor("", null)).toBeNull();
  });
});
