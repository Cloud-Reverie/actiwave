import { describe, expect, it } from "vitest";
import type { Graph } from "@actiwave/dsl";
import { outlineOrder } from "./layout-core";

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
  it("只按连线:选项跳到的分镜与它后面的结局都归未接入", () => {
    const r = outlineOrder(graph);
    expect(r.ordered.map((n) => n.id)).toEqual(["na"]);
    expect(r.ending.map((n) => n.id)).toEqual(["ne"]);
    expect(r.orphan.map((n) => n.id)).toEqual(["nb", "nc", "nf"]);
  });

  it("选项跳转(选择线)也算接入:跳到的分镜和它连出去的结局都按广度优先排进来", () => {
    const r = outlineOrder(graph, [{ fromShot: "a", toShot: "b" }]);
    expect(r.ordered.map((n) => n.id)).toEqual(["na", "nb"]);
    expect(r.ending.map((n) => n.id)).toEqual(["ne", "nf"]);
    expect(r.orphan.map((n) => n.id)).toEqual(["nc"]);
  });
});
