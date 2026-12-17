import { describe, expect, it } from "vitest";
import type { CanvasNode } from "@actiwave/canvas-model";
import { beatWidth, layoutShot, NODE_SIZE, readingOrder } from "./shot-layout";

const n = (kind: CanvasNode["ref"]["kind"], id: string, band: CanvasNode["band"], order: number): CanvasNode => ({ ref: { kind, id }, band, order, label: id, readonly: band !== "axis" && band !== "interaction" });

describe("分镜画布排布", () => {
  const nodes: CanvasNode[] = [
    n("beat", "b1", "axis", 0),
    n("beat", "b2", "axis", 1),
    n("beat", "b3", "axis", 2),
    n("choice", "c_mid", "interaction", 0),
    n("choice", "c_end", "interaction", 1),
    n("shot", "s_from", "entry", 0),
    n("shot", "s_to", "exit", 0),
    n("entity", "nemo", "reference", 0),
    n("variable", "trust", "reference", 1),
  ];
  const placed = layoutShot({ nodes, anchors: new Map([["c_mid", "b2"], ["c_end", "b3"]]) });
  const at = (key: string) => placed.find((p) => p.key === key)!;

  it("入口在最左,主轴从左到右,出口在最右;引用层在最下面", () => {
    expect(at("shot:s_from").x).toBe(0);
    const xs = ["beat:b1", "beat:b2", "beat:b3"].map((k) => at(k).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(at("beat:b1").x).toBeGreaterThan(at("shot:s_from").x + NODE_SIZE.portal.w);
    expect(at("shot:s_to").x).toBeGreaterThan(at("choice:c_end").x + at("choice:c_end").w);
    const lowest = Math.max(...placed.filter((p) => p.node.band !== "reference").map((p) => p.y + p.h));
    expect(at("entity:nemo").y).toBeGreaterThan(lowest);
    expect(at("variable:trust").y).toBe(at("entity:nemo").y);
  });

  it("锚在最后一拍的选择接在主轴右边;锚在中间的放在那一拍下面", () => {
    expect(at("choice:c_end").x).toBeGreaterThan(at("beat:b3").x + NODE_SIZE.beat.w);
    expect(at("choice:c_end").y).toBe(at("beat:b3").y);
    expect(at("choice:c_mid").y).toBeGreaterThan(at("beat:b2").y + NODE_SIZE.beat.h);
    const mid = at("choice:c_mid");
    expect(mid.x + mid.w / 2).toBe(at("beat:b2").x + NODE_SIZE.beat.w / 2);
  });

  it("节拍卡宽度按时长伸缩,有上下限;长的拍把后面的拍往右推", () => {
    expect(beatWidth(2000)).toBe(220);
    expect(beatWidth(5000)).toBe(280);
    expect(beatWidth(60000)).toBe(400);
    expect(beatWidth(500)).toBe(220);
    const wide = layoutShot({ nodes: nodes.filter((x) => x.band === "axis"), anchors: new Map(), durations: new Map([["b1", 10000]]) });
    const b1 = wide.find((p) => p.key === "beat:b1")!;
    expect(b1.w).toBe(380);
    expect(wide.find((p) => p.key === "beat:b2")!.x).toBeGreaterThan(b1.x + b1.w);
  });

  it("卡片互不重叠", () => {
    for (const a of placed) for (const b of placed) {
      if (a === b) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `${a.key} 和 ${b.key}`).toBe(false);
    }
  });

  it("没有入口时主轴从 0 开始;阅读顺序是入口、主轴、选择、出口、引用", () => {
    const solo = layoutShot({ nodes: nodes.filter((x) => x.band !== "entry"), anchors: new Map() });
    expect(solo.find((p) => p.key === "beat:b1")!.x).toBe(0);
    expect(readingOrder(placed).map((r) => `${r.kind}:${r.id}`)).toEqual([
      "shot:s_from", "beat:b1", "beat:b2", "beat:b3", "choice:c_mid", "choice:c_end", "shot:s_to", "entity:nemo", "variable:trust",
    ]);
  });

  it("画面带:图排在所接那一拍的正上方,宽的拍一行放两张,放不下往上叠;草稿回到自己记的位置,没记的排在最上面", () => {
    const img = (id: string, beat: string, rank: number): CanvasNode => ({ ...n("image", id, "image", rank), anchor: { beat, rank } });
    const list: CanvasNode[] = [
      n("beat", "b1", "axis", 0),
      n("beat", "b2", "axis", 1),
      img("i1", "b1", 0), img("i2", "b1", 2), img("i3", "b1", 3),
      img("i4", "b2", 1000),
      { ...n("image", "d1", "draft", 0), at: { x: 900, y: -700 } },
      n("image", "d2", "draft", 1),
    ];
    const out = layoutShot({ nodes: list, anchors: new Map(), durations: new Map([["b1", 11000], ["b2", 2000]]) });
    const p = (key: string) => out.find((x) => x.key === key)!;
    const b1 = p("beat:b1");
    const b2 = p("beat:b2");
    expect(b1.w).toBe(400);
    // 400 宽的拍一行两张:i1、i2 同一行,i3 叠到上一行
    expect(p("image:i1").y).toBe(p("image:i2").y);
    expect(p("image:i3").y).toBeLessThan(p("image:i1").y);
    expect(p("image:i1").y + p("image:i1").h).toBeLessThan(b1.y);
    const mid = (x: { x: number; w: number }) => x.x + x.w / 2;
    expect(Math.abs((p("image:i1").x + p("image:i2").x + NODE_SIZE.image.w) / 2 - mid(b1))).toBeLessThan(1);
    expect(Math.abs(mid(p("image:i3")) - mid(b1))).toBeLessThan(1);
    expect(Math.abs(mid(p("image:i4")) - mid(b2))).toBeLessThan(1);
    expect(p("image:d1")).toMatchObject({ x: 900, y: -700 });
    expect(p("image:d2").y + p("image:d2").h).toBeLessThan(p("image:i3").y);
    // 相邻两拍的图不重叠
    expect(p("image:i2").x + p("image:i2").w).toBeLessThan(p("image:i4").x);
  });
});
