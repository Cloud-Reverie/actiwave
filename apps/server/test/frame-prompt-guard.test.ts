import { describe, expect, it } from "vitest";
import { FRAME_PROMPT_GUARD, guardFramePrompt } from "../src/modules/assets/frame-prompt";

describe("guardFramePrompt(首帧防文字护栏,P-90)", () => {
  it("在原 prompt 末尾追加护栏", () => {
    expect(guardFramePrompt("夜色中的鹦鹉螺号")).toBe(`夜色中的鹦鹉螺号\n${FRAME_PROMPT_GUARD}`);
  });

  it("已含护栏时不重复追加", () => {
    const once = guardFramePrompt("海面");
    expect(guardFramePrompt(once)).toBe(once);
  });

  it("超长时截断原文,总长不超过渠道上限", () => {
    const out = guardFramePrompt("浪".repeat(2000));
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out.endsWith(FRAME_PROMPT_GUARD)).toBe(true);
  });
});
