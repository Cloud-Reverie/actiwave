import { describe, expect, it } from "vitest";
import { fitPan, wheelZoom } from "./view";

describe("剧情回廊取景：缩放不低于看得清的下限，放不下就从锚点或开头看起", () => {
  it("放得下就居中", () => {
    // 内容 [100, 500]、缩放 1、视口 1000：留白两边各 300
    expect(fitPan(100, 400, 1, 1000, 24)).toBe(200);
  });

  it("放不下、没有锚点：内容开头贴着左边距", () => {
    expect(fitPan(100, 2000, 1, 1000, 24)).toBe(24 - 100);
  });

  it("放不下、有锚点：锚点居中，但内容两端不离开视口", () => {
    expect(fitPan(0, 2000, 1, 1000, 24, 1200)).toBe(500 - 1200);
    // 锚点在开头附近：不往左露出空白
    expect(fitPan(0, 2000, 1, 1000, 24, 100)).toBe(24);
    // 锚点在末尾附近：内容末端贴右边距
    expect(fitPan(0, 2000, 1, 1000, 24, 1950)).toBe(1000 - 24 - 2000);
  });
});

const cur = { k: 1, x: 100, y: 50 };
const px = { deltaMode: 0, ctrlKey: false };

describe("剧情回廊滚轮：以指针为中心缩放（与剧情分支画布一致）", () => {
  it("向下滚缩小、向上滚放大，指针下的那一点不动", () => {
    const at = { x: 400, y: 300 };
    const under = { x: (at.x - cur.x) / cur.k, y: (at.y - cur.y) / cur.k };
    for (const deltaY of [120, -120]) {
      const v = wheelZoom(cur, { ...px, deltaY }, at, 0.3, 2.5);
      expect(deltaY > 0 ? v.k < 1 : v.k > 1).toBe(true);
      expect(under.x * v.k + v.x).toBeCloseTo(at.x, 6);
      expect(under.y * v.k + v.y).toBeCloseTo(at.y, 6);
    }
  });

  it("步长与 React Flow 相同：像素 100 约 13%，按行一格约 15%，捏合放大十倍", () => {
    expect(wheelZoom(cur, { ...px, deltaY: -100 }, { x: 0, y: 0 }, 0.1, 10).k).toBeCloseTo(Math.pow(2, 0.2), 6);
    expect(wheelZoom(cur, { deltaMode: 1, ctrlKey: false, deltaY: -3 }, { x: 0, y: 0 }, 0.1, 10).k).toBeCloseTo(Math.pow(2, 0.15), 6);
    expect(wheelZoom(cur, { ...px, ctrlKey: true, deltaY: -10 }, { x: 0, y: 0 }, 0.1, 10).k).toBeCloseTo(Math.pow(2, 0.2), 6);
  });

  it("夹在上下限之内；到了上限再放大，视图原样返回（不平移）", () => {
    expect(wheelZoom(cur, { ...px, deltaY: 100000 }, { x: 0, y: 0 }, 0.3, 2.5).k).toBe(0.3);
    const top = { k: 2.5, x: 10, y: 20 };
    expect(wheelZoom(top, { ...px, deltaY: -500 }, { x: 300, y: 200 }, 0.3, 2.5)).toBe(top);
  });
});
