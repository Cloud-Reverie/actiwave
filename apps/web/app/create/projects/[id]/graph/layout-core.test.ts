import { describe, expect, it } from "vitest";
import type { ChoiceLine } from "@actiwave/api";
import type { Graph } from "@actiwave/dsl";
import { LAYER_GAP, SLOT_GAP } from "@actiwave/story-map";
import { choiceEdgesFrom, initialLayout, openEndOf, outlineOrder, relayout } from "./layout-core";

/** 开始 → 甲 → 结局一;乙只靠甲的选项跳转到达;丙谁也到不了 */
const graph: Graph = {
  nodes: [
    { id: "n0", kind: "start" },
    { id: "na", kind: "shot", shot: "a" },
    { id: "nb", kind: "shot", shot: "b" },
    { id: "nc", kind: "shot", shot: "c" },
    { id: "ne", kind: "ending", shot: "e" },
    { id: "nf", kind: "ending", shot: "f" },
  ],
  edges: [
    { from: "n0", to: "na" },
    { from: "na", to: "ne" },
    { from: "nb", to: "nf" },
  ],
};

describe("大纲顺序 outlineOrder", () => {
  it("只按连线：选项跳到的分镜与它后面的结局都归未接入", () => {
    const r = outlineOrder(graph);
    expect(r.ordered.map((n) => n.id)).toEqual(["na"]);
    expect(r.ending.map((n) => n.id)).toEqual(["ne"]);
    expect(r.orphan.map((n) => n.id)).toEqual(["nb", "nc", "nf"]);
  });

  it("选项跳转（选择线）也算接入：跳到的分镜和它连出去的结局都按广度优先排进来", () => {
    const r = outlineOrder(graph, [{ fromShot: "a", toShot: "b" }]);
    expect(r.ordered.map((n) => n.id)).toEqual(["na", "nb"]);
    expect(r.ending.map((n) => n.id)).toEqual(["ne", "nf"]);
    expect(r.orphan.map((n) => n.id)).toEqual(["nc"]);
  });
});

describe("新加的分镜接在哪里 openEndOf", () => {
  const start = { id: "n0", kind: "start" as const };
  const shot = (id: string) => ({ id, kind: "shot" as const, shot: id });

  it("开始还没有去向时接在开始后面", () => {
    expect(openEndOf({ nodes: [start], edges: [] }, [])).toBe("n0");
    expect(openEndOf({ nodes: [start, shot("a")], edges: [] }, [])).toBe("n0");
  });

  it("只有一个走到头的分镜时接在它后面;选项已经跳走的不算走到头", () => {
    const g: Graph = { nodes: [start, shot("a"), shot("b")], edges: [{ from: "n0", to: "a" }, { from: "a", to: "b" }] };
    expect(openEndOf(g, [])).toBe("b");
    expect(openEndOf(g, [{ from: "b" }])).toBeUndefined();
  });

  it("有两个走到头的分镜时不猜", () => {
    expect(openEndOf({ nodes: [start, shot("a"), shot("b")], edges: [{ from: "n0", to: "a" }] }, [])).toBeUndefined();
  });
});

const lines: ChoiceLine[] = [
  { optionId: "o1", fromShot: "a", toShot: "b", label: "跟上去" },
  { optionId: "o2", fromShot: "a", toShot: "c", label: "问问他", revisit: true },
  { optionId: "o3", fromShot: "a", toShot: "zz", label: "不在本线" },
];

describe("选择线 choiceEdgesFrom", () => {
  it("按分镜映射到本线节点；问询选项标 ↺ 并带 revisit；不在本线的跳转忽略", () => {
    expect(choiceEdgesFrom(graph, lines)).toEqual([
      { id: "choice:o1", from: "na", to: "nb", label: "跟上去" },
      { id: "choice:o2", from: "na", to: "nc", label: "↺ 问问他", revisit: true },
    ]);
  });
});

describe("打开画布的坐标 initialLayout", () => {
  const choices = choiceEdgesFrom(graph, lines);

  it("没有已存坐标：选择线参与布局，只靠选项到达的分镜不再落进下方的兜底行", () => {
    const pos = initialLayout(graph, choices, {}, undefined, {});
    // 甲的两个出口里,乙还能走到结局二、走得更远,是主干,与甲同行;结局一挂下一行
    expect(pos.nb).toEqual({ x: 2 * LAYER_GAP, y: 0 });
    expect(pos.nf).toEqual({ x: 3 * LAYER_GAP, y: 0 });
    // 问询跳到的那一镜挂在发问那一镜后一列、下方(下一行已被结局一占了,再往下一行)
    expect(pos.ne).toEqual({ x: 2 * LAYER_GAP, y: SLOT_GAP });
    expect(pos.nc).toEqual({ x: 2 * LAYER_GAP, y: 2 * SLOT_GAP });
  });

  it("逐节点：服务端已存 > 本地缓存 > 自动布局；x 吸附列中心", () => {
    const pos = initialLayout(graph, choices, {}, { na: { x: 310, y: 40 } }, { na: { x: 0, y: 0 }, nb: { x: 905, y: 7 } });
    expect(pos.na).toEqual({ x: LAYER_GAP, y: 40 });
    expect(pos.nb).toEqual({ x: 3 * LAYER_GAP, y: 7 });
    expect(pos.n0).toEqual({ x: 0, y: 0 });
  });
});

describe("自动布局两档 relayout", () => {
  const choices = choiceEdgesFrom(graph, lines);
  // 一份「楼梯」布局:列位乱了
  const broken = { n0: { x: 0, y: 0 }, na: { x: 300, y: 170 }, nb: { x: 0, y: 600 }, nc: { x: 0, y: 770 }, ne: { x: 610, y: 340 }, nf: { x: 290, y: 940 } };

  it("只整理上下：每个节点留在现在的列（吸附后），只重排 y", () => {
    const pos = relayout(graph, choices, {}, "rows", broken);
    expect(Object.fromEntries(Object.entries(pos).map(([k, p]) => [k, p.x]))).toEqual({ n0: 0, na: 300, nb: 0, nc: 0, ne: 600, nf: 300 });
    expect(pos.na!.y).toBe(0);
  });

  it("全部重排：列位也按剧情顺序重算", () => {
    const pos = relayout(graph, choices, {}, "all", broken);
    expect([pos.n0!.x, pos.na!.x, pos.nb!.x, pos.nf!.x]).toEqual([0, LAYER_GAP, 2 * LAYER_GAP, 3 * LAYER_GAP]);
    expect(pos.na!.y).toBe(0);
  });
});
