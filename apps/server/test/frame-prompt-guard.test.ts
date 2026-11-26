import { describe, expect, it } from "vitest";
import { FRAME_PROMPT_GUARD, WAIST_UP_FRAME_HINT, frameReferencePlan, guardFramePrompt } from "../src/modules/assets/frame-prompt";
import { imageKeyOf } from "../../agent/src/jobs/asset-ref";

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

describe("frameReferencePlan(首帧按景别带参考,ADR-056 / P-88)", () => {
  const ref = { assetId: "a1", variant: "anchor_a" };

  it("中景及更远不带参考", () => {
    for (const size of ["全景", "远景", "中景", "全身景"] as const) expect(frameReferencePlan(size, ref)).toEqual({});
  });

  it("近景 / 中近景带参考并追加腰部以上约束;特写只带参考", () => {
    expect(frameReferencePlan("近景", ref)).toEqual({ ref, hint: WAIST_UP_FRAME_HINT });
    expect(frameReferencePlan("中近景", ref)).toEqual({ ref, hint: WAIST_UP_FRAME_HINT });
    expect(frameReferencePlan("特写", ref)).toEqual({ ref, hint: undefined });
    expect(frameReferencePlan("近景", undefined)).toEqual({});
  });

  it("约束放在护栏之前,总长仍不超过渠道上限", () => {
    const out = guardFramePrompt("浪".repeat(2000), 2000, WAIST_UP_FRAME_HINT);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out.endsWith(`${WAIST_UP_FRAME_HINT}\n${FRAME_PROMPT_GUARD}`)).toBe(true);
  });
});

describe("imageKeyOf(参考图按槽位取文件,P-89)", () => {
  const asset = {
    storageKey: "p/tmp/a",
    provenance: { items: [{ slot: "portrait", ext: "png" }, { slot: "full_front", ext: "jpg" }, { slot: "full_back" }] },
  };

  it("指定 variant 取对应文件;未指定或该槽位没有文件时取第一张", () => {
    expect(imageKeyOf(asset, "full_front")).toBe("p/tmp/a/full_front.jpg");
    expect(imageKeyOf(asset)).toBe("p/tmp/a/portrait.png");
    expect(imageKeyOf(asset, "full_back")).toBe("p/tmp/a/portrait.png");
    expect(imageKeyOf({ storageKey: "p/x.png", provenance: {} }, "full_front")).toBe("p/x.png");
  });
});
