import { describe, expect, it } from "vitest";
import { BUBBLE, DEFAULT_FLOAT, EDGE, GAP, belowHeader, bubbleRect, dropPos, inHeader, panelRect, readFloatPlacement, type Viewport } from "./assistant-float";

const desk: Viewport = { w: 1440, h: 900, top: 72 };
const phone: Viewport = { w: 390, h: 844, top: 56, bottom: 64 };

describe("浮动图标的位置", () => {
  it("贴右边、贴左边;竖直按比例落在顶栏下面到屏幕底之间", () => {
    expect(bubbleRect({ side: "right", y: 0 }, desk)).toEqual({ x: 1440 - EDGE - BUBBLE, y: 72 + EDGE, w: BUBBLE, h: BUBBLE });
    expect(bubbleRect({ side: "left", y: 1 }, desk)).toEqual({ x: EDGE, y: 900 - EDGE - BUBBLE, w: BUBBLE, h: BUBBLE });
    // 手机让出底部标签栏
    expect(bubbleRect({ side: "right", y: 1 }, phone).y).toBe(844 - 64 - EDGE - BUBBLE);
  });

  it("松手的位置:看在左半边还是右半边,竖直位置换成比例,拖出范围的夹回来", () => {
    expect(dropPos({ x: 300, y: 72 + EDGE + BUBBLE / 2 }, desk)).toEqual({ side: "left", y: 0 });
    expect(dropPos({ x: 1000, y: 5000 }, desk)).toEqual({ side: "right", y: 1 });
    const mid = dropPos({ x: 1400, y: 486 }, desk);
    expect(mid.side).toBe("right");
    // 再放回去,图标中心回到松手的地方
    const r = bubbleRect(mid, desk);
    expect(Math.abs(r.y + BUBBLE / 2 - 486)).toBeLessThanOrEqual(1);
  });

  it("拖回顶栏、拖出顶栏的判断", () => {
    expect(inHeader({ y: 40 }, desk)).toBe(true);
    expect(inHeader({ y: 80 }, desk)).toBe(false);
    expect(belowHeader({ y: 80 }, desk)).toBe(false); // 刚出顶栏还不算,免得手抖
    expect(belowHeader({ y: 120 }, desk)).toBe(true);
  });
});

describe("浮层面板的位置", () => {
  it("图标在右边往左开,在左边往右开,和图标隔一点", () => {
    const right = panelRect({ side: "right", y: 0.2 }, desk);
    const b = bubbleRect({ side: "right", y: 0.2 }, desk);
    expect(right.w).toBe(400);
    expect(right.x + right.w + GAP).toBe(b.x);
    const left = panelRect({ side: "left", y: 0.2 }, desk);
    expect(left.x).toBe(EDGE + BUBBLE + GAP);
  });

  it("图标在上半屏顶部对齐,在下半屏底部对齐,都不出屏", () => {
    const vp: Viewport = { w: 1440, h: 1400, top: 72 };
    const up = panelRect({ side: "right", y: 0.1 }, vp);
    expect(up.y).toBe(bubbleRect({ side: "right", y: 0.1 }, vp).y);
    const down = panelRect({ side: "right", y: 0.9 }, vp);
    const b = bubbleRect({ side: "right", y: 0.9 }, vp);
    expect(down.y + down.h).toBe(b.y + BUBBLE);
    for (const y of [0, 0.5, 1]) {
      const p = panelRect({ side: "left", y }, desk);
      expect(p.y).toBeGreaterThanOrEqual(desk.top + EDGE);
      expect(p.y + p.h).toBeLessThanOrEqual(desk.h - EDGE);
    }
  });

  it("窄屏:面板宽度收进屏幕", () => {
    const tablet: Viewport = { w: 800, h: 1000, top: 60 };
    const p = panelRect({ side: "left", y: 0.5 }, tablet);
    expect(p.x + p.w).toBeLessThanOrEqual(800 - EDGE);
    expect(panelRect({ side: "right", y: 0.5 }, { w: 380, h: 800, top: 56 }).w).toBe(380 - 2 * EDGE);
  });
});

describe("自由摆放", () => {
  it("停在松手的地方:水平也按比例记,拖出屏幕的夹回来;放回去图标中心回到松手处", () => {
    const pos = dropPos({ x: 900, y: 500 }, desk, "free");
    expect(pos.side).toBe("right");
    const r = bubbleRect(pos, desk, "free");
    expect(Math.abs(r.x + BUBBLE / 2 - 900)).toBeLessThanOrEqual(1);
    expect(Math.abs(r.y + BUBBLE / 2 - 500)).toBeLessThanOrEqual(1);
    expect(dropPos({ x: -50, y: 5000 }, desk, "free")).toEqual({ side: "left", y: 1, x: 0 });
    // 吸附边缘不看 x
    expect(bubbleRect({ side: "right", y: 0, x: 0 }, desk, "edge").x).toBe(1440 - EDGE - BUBBLE);
    // 自由摆放没记水平位置(从贴边切过来):按贴的那一边放
    expect(bubbleRect({ side: "left", y: 0 }, desk, "free").x).toBe(EDGE);
  });

  it("面板往图标所在半屏的另一侧开", () => {
    const leftHalf = dropPos({ x: 400, y: 300 }, desk, "free");
    const b = bubbleRect(leftHalf, desk, "free");
    expect(panelRect(leftHalf, desk, "free").x).toBe(b.x + BUBBLE + GAP);
    const rightHalf = dropPos({ x: 1000, y: 300 }, desk, "free");
    const p = panelRect(rightHalf, desk, "free");
    expect(p.x + p.w + GAP).toBe(bubbleRect(rightHalf, desk, "free").x);
  });
});

describe("本机记的形态", () => {
  it("读得懂的照用,读坏了回到顶栏;以前的「浮在页面上」按吸附边缘读", () => {
    expect(readFloatPlacement(JSON.stringify({ placement: "float", side: "left", y: 0.3 }))).toEqual({ placement: "edge", mode: "edge", pos: { side: "left", y: 0.3 } });
    expect(readFloatPlacement(JSON.stringify({ placement: "edge", side: "left", y: 7 }))).toEqual({ placement: "edge", mode: "edge", pos: { side: "left", y: 1 } });
    expect(readFloatPlacement(JSON.stringify({ placement: "free", side: "right", y: 0.4, x: 0.6 }))).toEqual({ placement: "free", mode: "free", pos: { side: "right", y: 0.4, x: 0.6 } });
    // 在顶栏,但记得上次用的是自由摆放(再拖出来时用)
    expect(readFloatPlacement(JSON.stringify({ placement: "header", mode: "free", side: "right", y: 0.4, x: 0.6 })).mode).toBe("free");
    expect(readFloatPlacement("{坏的")).toEqual({ placement: "header", mode: "edge", pos: DEFAULT_FLOAT });
    expect(readFloatPlacement(null)).toEqual({ placement: "header", mode: "edge", pos: DEFAULT_FLOAT });
  });
});
