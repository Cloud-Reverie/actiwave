import { describe, expect, it } from "vitest";
import { CARD, projectCanvasEdges, projectCanvasLayout } from "./canvas-layout";

/** 作品结构画布从左到右的故事流(ADR-060) */
const centerY = (pos: { y: number }, kind: keyof typeof CARD) => pos.y + CARD[kind].h / 2;

describe("projectCanvasLayout", () => {
  it("列从左到右：根基 → 作品 → 主角 → 剧情线；剧情线与绑定的主角同行", () => {
    const pos = projectCanvasLayout(["a", "b", "c"], ["c", "a", "b"]);
    expect(pos.premise!.x).toBeLessThan(pos.hub!.x);
    expect(pos.hub!.x).toBeLessThan(pos["cast:0"]!.x);
    expect(pos["cast:0"]!.x).toBeLessThan(pos["line:a"]!.x);
    for (const [i, slug] of ["a", "b", "c"].entries()) {
      expect(centerY(pos[`line:${slug}`]!, "line")).toBe(centerY(pos[`cast:${i}`]!, "cast"));
    }
    expect(centerY(pos.hub!, "hub")).toBe(0);
  });

  it("未绑定的线接在主角下面；变量条在所有卡片下方", () => {
    const pos = projectCanvasLayout(["a"], ["a", "x"]);
    expect(pos["line:x"]!.y).toBeGreaterThan(pos["line:a"]!.y);
    const bottoms = Object.entries(pos)
      .filter(([id]) => id !== "vars")
      .map(([, p]) => p.y + 200);
    expect(pos.vars!.y).toBeGreaterThan(Math.max(...bottoms) - 200);
  });

  it("没有主角时放一张占位卡", () => {
    const pos = projectCanvasLayout([], ["a", "b"]);
    expect(pos.selection).toBeDefined();
    expect(pos["cast:0"]).toBeUndefined();
  });
});

describe("projectCanvasEdges", () => {
  it("主角连自己的线；没有主角绑定的线由作品卡虚线直连", () => {
    const edges = projectCanvasEdges([{ index: 0, lineSlug: "a" }], ["a", "x"]);
    const ids = edges.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(["premise->hub", "hub->cast:0", "cast:0->line:a", "hub->line:x"]));
    expect(edges.find((e) => e.id === "hub->line:x")!.data).toEqual({ muted: true });
    expect(edges.find((e) => e.id === "cast:0->line:a")!.data).toEqual({ muted: false });
  });

  it("没有主角：占位卡虚线连向每条线", () => {
    const edges = projectCanvasEdges([], ["a"]);
    expect(edges.map((e) => e.id)).toEqual(expect.arrayContaining(["hub->selection", "selection->line:a"]));
  });
});
