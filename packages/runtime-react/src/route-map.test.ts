import { describe, expect, it } from "vitest";
import { arcVia, cardBox, legMiddles, legPath, legVia, mapPlane, MAP_H, MAP_W, onPlane, walkedLegs } from "./route-map";

const margin = { top: 110, right: 90, bottom: 90, left: 90 };
const voyage = [{ x: 0.7, y: 0.36 }, { x: 0.91, y: 0.33 }, { x: 0.81, y: 0.65 }, { x: 0.48, y: 0.52 }, { x: 0.11, y: 0.33 }];

describe("地图式选路页的几何（ADR-097）", () => {
  it("16:9 的画面：底图正好铺满", () => {
    expect(mapPlane({ width: 1280, height: 720 }, voyage, margin)).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
    expect(mapPlane({ width: 1920, height: 1080 }, voyage, margin)).toEqual({ left: 0, top: 0, width: 1920, height: 1080 });
  });

  it.each([
    ["手机横屏", 844, 390],
    ["更扁的手机", 932, 380],
    ["折叠屏展开", 884, 1000],
    ["平板 4:3", 1024, 768],
    ["超宽屏", 2560, 1080],
  ])("%s：每一处都看得见，铺得满就不露边", (_name, width, height) => {
    const plane = mapPlane({ width, height }, voyage, margin);
    for (const s of voyage) {
      const p = onPlane(plane, s);
      expect(p.x).toBeGreaterThan(20);
      expect(p.x).toBeLessThan(width - 20);
      expect(p.y).toBeGreaterThan(20);
      expect(p.y).toBeLessThan(height - 20);
    }
    expect(plane.width / plane.height).toBeCloseTo(MAP_W / MAP_H, 3);
  });

  it("裁掉一截时往有地点的一边挪；一处地点都没有时居中", () => {
    const top = mapPlane({ width: 844, height: 390 }, [{ x: 0.5, y: 0.2 }], margin);
    expect(top.top).toBe(0);
    const bottom = mapPlane({ width: 844, height: 390 }, [{ x: 0.5, y: 0.9 }], margin);
    expect(bottom.top).toBeCloseTo(390 - bottom.height, 3);
    const none = mapPlane({ width: 844, height: 390 }, [], margin);
    expect(none.top).toBeCloseTo((390 - none.height) / 2, 3);
  });

  it("线：经过每个弯折点；反着走时弯折点倒过来；没配的往上拱一道弧", () => {
    const legs = [{ from: "a", to: "b", via: [{ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.5 }] }];
    const [a, b] = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    expect(legPath(a, b, legVia(legs, "a", "b"))).toMatch(/^M0,0C.* 320,180C.* 640,360C.* 1280,720$/);
    expect(legVia(legs, "b", "a")).toEqual([{ x: 0.5, y: 0.5 }, { x: 0.25, y: 0.25 }]);
    expect(legVia(legs, "a", "c")).toEqual([]);
    // 往东、往西都往上拱
    expect(arcVia({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }).y).toBeLessThan(0.5);
    expect(arcVia({ x: 0.8, y: 0.5 }, { x: 0.2, y: 0.5 })).toEqual(arcVia({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }));
    // 同一处到同一处也画得出（不出现 NaN）
    expect(legPath(a, a)).not.toMatch(/NaN/);
  });

  it("介绍卡：放在空的一边，不压住地点，不出画面", () => {
    const stage = { width: 1280, height: 720 };
    const card = { width: 332, height: 360 };
    const m = { top: 24, right: 24, bottom: 24, left: 24 };
    expect(cardBox(stage, { x: 1165, y: 238 }, card, 70, m)).toEqual({ left: 1165 - 70 - 332, top: 58 });
    expect(cardBox(stage, { x: 140, y: 240 }, card, 70, m)).toEqual({ left: 210, top: 60 });
    expect(cardBox(stage, { x: 640, y: 700 }, card, 70, m).top).toBe(720 - 24 - 360);
    // 两边都放得下：放在不挡住别处的一边
    const pearl = { x: 612, y: 372 };
    expect(cardBox(stage, pearl, card, 70, m).left).toBe(682);
    expect(cardBox(stage, pearl, card, 70, m, [{ x: 896, y: 258 }]).left).toBe(210);
  });

  it("两个弯折点之间加点的位置正好在画出来的线上", () => {
    const [a, b, c] = [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.6 }, { x: 0.8, y: 0.3 }];
    // 从画好的贝塞尔线上取每一段的正中
    const nums = [...legPath(a, c, [b]).matchAll(/-?[\d.]+/g)].map(Number);
    const half = (i: number, k: number) => (nums[i + k]! + 3 * nums[i + 2 + k]! + 3 * nums[i + 4 + k]! + nums[i + 6 + k]!) / 8;
    const middles = legMiddles([a, b, c]);
    expect(middles).toHaveLength(2);
    middles.forEach((m, seg) => {
      expect(m.x * MAP_W).toBeCloseTo(half(seg * 6, 0), 0);
      expect(m.y * MAP_H).toBeCloseTo(half(seg * 6, 1), 0);
    });
  });

  it("走过的一局：没放上图的那一章跳过去接着连", () => {
    const spots = new Map([["a", { x: 0, y: 0 }], ["c", { x: 1, y: 1 }], ["d", { x: 0.5, y: 0 }]]);
    expect(walkedLegs(["a", "lib", "c", "d"], spots)).toEqual([{ from: "a", to: "c" }, { from: "c", to: "d" }]);
    expect(walkedLegs(["a"], spots)).toEqual([]);
  });
});
