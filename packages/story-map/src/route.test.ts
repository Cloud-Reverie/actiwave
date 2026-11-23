import { describe, expect, it } from "vitest";
import { NORMAL, roundedPath, routeOrthogonal, segmentHitsRect, type End, type Point, type Rect, type Side } from "./route";

/**
 * 迁自 apps/web graph/edge-path.test.ts 的端点方位用例（ADR-023）：
 * 同一组卡片与方位，换成正交走线后的要求——全程轴对齐、两端沿法线进出、
 * 中间段不穿任何一张卡、不原路掉头。
 */
const rect = (x: number, y: number): Rect => ({ x, y, w: 188, h: 80 });
const end = (x: number, y: number, side: Side, rx: number, ry: number): End => ({ x, y, side, rect: rect(rx, ry) });

function expectClean(points: Point[], src: End, dst: End, others: Rect[] = []) {
  expect(points[0]).toEqual({ x: src.x, y: src.y });
  expect(points[points.length - 1]).toEqual({ x: dst.x, y: dst.y });
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    expect(a.x === b.x || a.y === b.y, `第 ${i} 段不是轴对齐：${JSON.stringify([a, b])}`).toBe(true);
  }
  // 出：第一段沿源法线；入：最后一段沿目标法线的反方向
  const ns = NORMAL[src.side];
  const first = { x: Math.sign(points[1]!.x - points[0]!.x), y: Math.sign(points[1]!.y - points[0]!.y) };
  expect(first).toEqual({ x: ns.x || 0, y: ns.y || 0 });
  const nd = NORMAL[dst.side];
  const n = points.length;
  const last = { x: Math.sign(points[n - 1]!.x - points[n - 2]!.x), y: Math.sign(points[n - 1]!.y - points[n - 2]!.y) };
  expect(last).toEqual({ x: -nd.x || 0, y: -nd.y || 0 });
  // 中间段不穿卡
  for (let i = 1; i < n - 2; i++) {
    for (const r of [src.rect, dst.rect, ...others]) {
      expect(segmentHitsRect(points[i]!, points[i + 1]!, r, 4), `第 ${i} 段穿过卡片 ${JSON.stringify(r)}`).toBe(false);
    }
  }
  // 不掉头
  for (let i = 2; i < n; i++) {
    const d1 = { x: Math.sign(points[i - 1]!.x - points[i - 2]!.x), y: Math.sign(points[i - 1]!.y - points[i - 2]!.y) };
    const d2 = { x: Math.sign(points[i]!.x - points[i - 1]!.x), y: Math.sign(points[i]!.y - points[i - 1]!.y) };
    expect(d1.x === -d2.x && d1.y === -d2.y).toBe(false);
  }
}

// 同排两卡：源在右 (546,404)，目标在左 (302,427)——线上真实布局
const levelSrc = end(546, 444, "l", 546, 404);
const levelDst = end(489, 450, "r", 302, 427);

const cases: [string, End, End][] = [
  ["上出上进", end(640, 404, "t", 546, 404), end(396, 427, "t", 302, 427)],
  ["下出下进", end(640, 484, "b", 546, 404), end(396, 507, "b", 302, 427)],
  ["左出左进、上下错开", levelSrc, end(302, 700, "l", 302, 660)],
  ["左出左进、同排", levelSrc, end(302, 450, "l", 302, 427)],
  ["右出右进、同排", end(490, 450, "r", 302, 427), end(734, 444, "r", 546, 404)],
  ["对峙回跳（左出右进）", levelSrc, levelDst],
  ["正向对进", end(734, 444, "r", 546, 404), end(782, 444, "l", 782, 404)],
  ["下出上进、目标在左上", end(640, 484, "b", 546, 404), end(396, 427, "t", 302, 427)],
  ["右出下进、目标在左下", end(734, 444, "r", 546, 404), end(396, 740, "b", 302, 660)],
  ["右出左进、目标在左侧", end(734, 444, "r", 546, 404), end(302, 450, "l", 302, 427)],
  ["上出左入", end(640, -5, "t", 546, -5), end(302, 64, "l", 302, 24)],
  ["下出右入", end(640, 75, "b", 546, -5), end(490, 53, "r", 302, 24)],
];

describe("routeOrthogonal（ADR-023 端点方位用例）", () => {
  for (const [name, src, dst] of cases) {
    it(name, () => expectClean(routeOrthogonal(src, dst), src, dst));
  }

  it("正向对进且同高：一条直线", () => {
    const src = end(734, 444, "r", 546, 404);
    const dst = end(782, 444, "l", 782, 404);
    expect(routeOrthogonal(src, dst)).toEqual([
      { x: 734, y: 444 },
      { x: 782, y: 444 },
    ]);
  });

  it("正向对进且错层：Z 形，两个折点", () => {
    const src = end(188, 40, "r", 0, 0);
    const dst = end(300, 210, "l", 300, 170);
    const points = routeOrthogonal(src, dst);
    expectClean(points, src, dst);
    expect(points.length).toBe(4);
  });

  it("避开路径上的第三张卡", () => {
    const src = end(188, 40, "r", 0, 0);
    const dst = end(900, 40, "l", 900, 0);
    const blocker = rect(450, 0);
    const points = routeOrthogonal(src, dst, { obstacles: [blocker] });
    expectClean(points, src, dst, [blocker]);
  });

  it("preferX：分支共用指定的竖向主干", () => {
    const src: End = { x: 100, y: 100, side: "r", rect: { x: 78, y: 89, w: 22, h: 22 } };
    const a = routeOrthogonal(src, end(400, 0, "l", 400, -40), { preferX: 126, stub: 26 });
    const b = routeOrthogonal(src, end(400, 260, "l", 400, 220), { preferX: 126, stub: 26 });
    expect(a[1]!.x).toBe(126);
    expect(b[1]!.x).toBe(126);
    // 目标与选项点同高：直达，不为了主干绕一下
    const straight = routeOrthogonal(src, end(400, 100, "l", 400, 60), { preferX: 126, stub: 26 });
    expect(straight).toEqual([
      { x: 100, y: 100 },
      { x: 400, y: 100 },
    ]);
  });
});

describe("roundedPath", () => {
  it("内部拐点用圆弧，半径不超过相邻段的一半", () => {
    const d = roundedPath(
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 10 },
        { x: 100, y: 10 },
      ],
      12,
    );
    expect(d.match(/A /g)).toHaveLength(2);
    expect(d).toContain("A 5 5");
    expect(d.startsWith("M 0,0")).toBe(true);
    expect(d.endsWith("L 100,10")).toBe(true);
  });
});
