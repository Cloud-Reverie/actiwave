import { describe, expect, it } from "vitest";
import { wheelZoom } from "./view";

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
