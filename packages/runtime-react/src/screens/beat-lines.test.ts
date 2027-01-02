import { describe, expect, it } from "vitest";
import { cuedLines, lineAt, lineSpan, MIN_LINE_MS, readMs, spreadLines } from "./beat-lines";

describe("一拍里的台词依次展示(ADR-101)", () => {
  it("读完一句的时间按字数算,标点不算,太短的也停够", () => {
    expect(readMs("「那就命名。」")).toBe(MIN_LINE_MS);
    expect(readMs("「不是一头鲸。是一个我们还没命名的东西。」")).toBe(2833); // 17 个字
    expect(readMs("……")).toBe(MIN_LINE_MS);
    expect(readMs("Then name it, professor, before it takes another ship.")).toBeLessThan(readMs("那就在它再撞沉一艘船之前给它起个名字吧教授先生求您了各位都在等着您开口呢"));
  });

  it("这一拍时间够:按长短分完整拍,最后一句留到拍尾", () => {
    const { starts, endMs } = spreadLines(["一二三四五六七八九十一二", "一二三四五六"], 6000);
    expect(starts).toEqual([0, 3750]); // 2 秒对 1.2 秒
    expect(endMs).toBe(6000);
  });

  it("这一拍太短:每句给足读完的时间,超出这一拍", () => {
    // 《海底两万里·改编》「圆锥形的洞」:4 句,视频只有 2.58 秒
    const texts = ["「圆锥形。从外面进去,收成一个点。」", "「钢铁做不到。冰也做不到。」", "「那什么做得到?」", "「一个比钢铁更硬的东西——而且它知道往哪里用力。」"];
    const { starts, endMs } = spreadLines(texts, 2580);
    expect(endMs).toBeGreaterThan(2580);
    [...starts, endMs].slice(1).forEach((end, i) => expect(end - starts[i]!).toBeGreaterThanOrEqual(readMs(texts[i]!) - 1));
  });

  it("跟着视频里的说话声:略提前一点,没开口之前不显示,视频播完就走完", () => {
    const { starts, endMs } = cuedLines([900, 2640, 3660]);
    expect(starts).toEqual([780, 2520, 3540]);
    expect(endMs).toBe(0);
    expect([0, 779, 780, 2519, 2520, 4400].map((t) => lineAt(starts, t))).toEqual([-1, -1, 0, 0, 1, 2]);
  });

  it("没有台词", () => {
    expect(spreadLines([], 4000)).toEqual({ starts: [], endMs: 4000 });
    expect(lineAt([], 100)).toBe(-1);
  });

  it("一句能停留多久：到下一句开始；最后一句到这一拍走完，跟着视频时到视频播完", () => {
    const spread = spreadLines(["一二三四五六七八九十一二", "一二三四五六"], 6000);
    expect([0, 1].map((i) => lineSpan(spread, i, null))).toEqual([3750, 2250]);
    const cued = cuedLines([900, 2640]);
    expect([0, 1].map((i) => lineSpan(cued, i, 5000))).toEqual([1740, 2480]);
    expect(lineSpan(cued, 1, null)).toBeNull();
    expect(lineSpan(cued, -1, 5000)).toBeNull();
  });
});
