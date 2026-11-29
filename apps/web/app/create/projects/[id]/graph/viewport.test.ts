import { describe, expect, it } from "vitest";
import { BASE_MIN_ZOOM, BROWSE_MAX_ZOOM, centerOn, containsBox, defaultView, fitAllView, minZoomFor, READABLE_ZOOM, visibleBox } from "./viewport";

const size = { w: 1320, h: 760 };
const insets = { top: 130, right: 0, bottom: 70, left: 0 };
/** 30 列 × 3 行的长卷(模型 bounds 外扩后) */
const long = { x: -40, y: -210, w: 8940, h: 560 };
/** 5 列的短剧情 */
const short = { x: -40, y: -210, w: 1440, h: 560 };

describe("默认视图 defaultView", () => {
  it("短剧情:整图入屏,内容落在标题与进度条之间", () => {
    const { mode, viewport } = defaultView(short, size, insets);
    expect(mode).toBe("fit");
    expect(viewport.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
    const top = short.y * viewport.zoom + viewport.y;
    const bottom = (short.y + short.h) * viewport.zoom + viewport.y;
    expect(top).toBeGreaterThanOrEqual(insets.top);
    expect(bottom).toBeLessThanOrEqual(size.h - insets.bottom);
  });

  it("长卷:按高度适应、夹在可读范围,从开始(左端)横向浏览,底部给概览条留位", () => {
    const { mode, viewport } = defaultView(long, size, insets, { reserveBottom: 60 });
    expect(mode).toBe("browse");
    expect(viewport.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
    expect(viewport.zoom).toBeLessThanOrEqual(BROWSE_MAX_ZOOM);
    expect(long.x * viewport.zoom + viewport.x).toBeCloseTo(20);
    expect((long.y + long.h) * viewport.zoom + viewport.y).toBeLessThanOrEqual(size.h - insets.bottom - 60);
  });

  it("画布很矮时缩放不低于可读阈值,让开始所在的行居中", () => {
    const { viewport } = defaultView(long, { w: 980, h: 420 }, insets, { startY: 50, reserveBottom: 60 });
    expect(viewport.zoom).toBe(READABLE_ZOOM);
    const area = { top: insets.top + 20, bottom: 420 - insets.bottom - 60 - 20 };
    expect(50 * viewport.zoom + viewport.y).toBeCloseTo((area.top + area.bottom) / 2);
  });
});

describe("适应画布与最小缩放", () => {
  it("长卷整图入屏:最小缩放放宽到放得下,整图都在视口里", () => {
    const min = minZoomFor(long, size, { top: 260, right: 0, bottom: 160, left: 0 });
    expect(min).toBeLessThan(BASE_MIN_ZOOM);
    const vp = fitAllView(long, size, insets);
    expect(vp.zoom).toBeGreaterThanOrEqual(min);
    expect(containsBox(visibleBox(vp, size), long)).toBe(true);
  });

  it("短剧情的最小缩放保持 0.15", () => {
    expect(minZoomFor(short, size, insets)).toBe(BASE_MIN_ZOOM);
  });
});

describe("概览条跳转 centerOn", () => {
  it("把画布点移到视口中央,缩放不变;不给 y 时纵向不动", () => {
    const vp = { x: 10, y: 300, zoom: 0.75 };
    const next = centerOn(vp, size, 4000);
    expect(next.zoom).toBe(0.75);
    expect(next.y).toBe(300);
    const view = visibleBox(next, size);
    expect(view.x + view.w / 2).toBeCloseTo(4000);
  });
});
