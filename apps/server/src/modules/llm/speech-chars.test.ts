/**
 * 配音的计费字符数:MiniMax 语音合成一个汉字算 2 个字符,其余算 1 个。
 * 样本来自 2026-12-19 本地真生成:《雾都疑云》序幕旁白,渠道回报 usage_characters = 48。
 */
import { describe, expect, it } from "vitest";
import type { GenerationContext } from "@actiwave/db";
import { speechBillingChars } from "@actiwave/db/price";
import { generationCost } from "@actiwave/db/budget";

const LINE = "民国十二年,冬。上海连起了三场大雾,雾里丢了三个人。";

describe("配音的计费字符数", () => {
  it("汉字算 2 个,标点算 1 个,和渠道回报的一样", () => {
    expect(speechBillingChars(LINE)).toBe(48);
  });

  it("英文、数字、空格各算 1 个", () => {
    expect(speechBillingChars("Hello, world 2026.")).toBe(18);
    expect(speechBillingChars("")).toBe(0);
  });

  it("渠道没回报字符数时,按计费字符数结算;回报了以回报为准", () => {
    // 每千字符 0.35 元(微元);成本 = 字符数 × 350
    const context = { cost: [{ unit: "kchar", price: 350_000 }], currency: "CNY", usdRatePermille: 7000 } as unknown as GenerationContext;
    expect(generationCost(context, "audio", { text: LINE }).micro).toBe(48 * 350);
    expect(generationCost(context, "audio", { text: LINE, appliedRequest: { characters: 50 } }).micro).toBe(50 * 350);
  });
});
