import { describe, expect, it } from "vitest";
import type { Graph } from "@actiwave/dsl";
import { applyGraphOp, edgePosition, invertGraphOp, keepMineGraph, replayGraphOps, type GraphOp } from "./graph-ops";
import { applyProjectOp, invertProjectOp, type ProjectInfoDoc } from "./project-ops";

const graph: Graph = {
  nodes: [
    { id: "start", kind: "start" },
    { id: "n_a", kind: "shot", shot: "s_a" },
    { id: "n_b", kind: "shot", shot: "s_b" },
    { id: "n_end", kind: "ending", shot: "s_end" },
  ],
  edges: [
    { from: "start", to: "n_a" },
    { from: "n_a", to: "n_b", guard: { var: "trust", op: "gte", value: 3 }, label: "信任" },
    { from: "n_a", to: "n_end" },
    { from: "n_b", to: "n_end" },
  ],
};

const status = (outcomes: { status: string; rule?: string }[]) => outcomes.map((o) => (o.status === "rejected" ? o.rule : o.status));

describe("剧情图的操作", () => {
  it("加一镜并接在后面:条件边按给的位置排在兜底边前面;撤销倒着做回到原样", () => {
    const ops: GraphOp[] = [
      { op: "node-add", node: { id: "n_c", kind: "shot", shot: "s_c" } },
      { op: "edge-add", edge: { from: "n_a", to: "n_c", guard: { var: "trust", op: "lt", value: 0 } }, at: 1 },
      { op: "edge-add", edge: { from: "n_c", to: "n_end" }, at: 0 },
    ];
    const r = replayGraphOps(graph, ops);
    expect(status(r.outcomes)).toEqual(["applied", "applied", "applied"]);
    expect(r.graph.edges.filter((e) => e.from === "n_a").map((e) => e.to)).toEqual(["n_b", "n_c", "n_end"]);
    expect(edgePosition(r.graph, "n_a", "n_c")).toBe(1);
    expect(graph.nodes).toHaveLength(4);
    const back = replayGraphOps(r.graph, ops.map(invertGraphOp).reverse());
    expect(status(back.outcomes)).toEqual(["applied", "applied", "applied"]);
    expect(back.graph).toEqual(graph);
  });

  it("结构问题当场拒绝:一镜只挂一个节点、自己连自己、结局往后连、连回开始、端点不在", () => {
    const r = replayGraphOps(graph, [
      { op: "node-add", node: { id: "n_x", kind: "shot", shot: "s_a" } },
      { op: "edge-add", edge: { from: "n_a", to: "n_a" }, at: 0 },
      { op: "edge-add", edge: { from: "n_end", to: "n_b" }, at: 0 },
      { op: "edge-add", edge: { from: "n_b", to: "start" }, at: 0 },
      { op: "edge-add", edge: { from: "n_b", to: "n_gone" }, at: 0 },
      { op: "edge-add", edge: { from: "n_a", to: "n_b" }, at: 0 },
    ]);
    expect(status(r.outcomes)).toEqual(["duplicate-id", "shape", "shape", "shape", "target-missing", "duplicate-id"]);
    expect(r.changed).toBe(false);
  });

  it("删节点要先删它的连线;已经删掉的算达到目的;被改过的是冲突", () => {
    const node = { id: "n_b", kind: "shot" as const, shot: "s_b" };
    expect(applyGraphOp(graph, { op: "node-remove", node }).outcome).toMatchObject({ status: "rejected", rule: "shape" });
    const r = replayGraphOps(graph, [
      { op: "edge-remove", edge: graph.edges[1]!, at: 0 },
      { op: "edge-remove", edge: graph.edges[3]!, at: 0 },
      { op: "node-remove", node },
      { op: "node-remove", node },
    ]);
    expect(status(r.outcomes)).toEqual(["applied", "applied", "applied", "applied"]);
    expect(r.graph.nodes.map((n) => n.id)).toEqual(["start", "n_a", "n_end"]);
    const changed = applyGraphOp(graph, { op: "edge-remove", edge: { from: "n_a", to: "n_b", label: "信任" }, at: 0 });
    expect(changed.outcome.status).toBe("conflict");
    const mine = applyGraphOp(graph, keepMineGraph({ op: "edge-remove", edge: { from: "n_a", to: "n_b", label: "信任" }, at: 0 }, changed.outcome as never));
    expect(mine.graph.edges).toHaveLength(3);
  });

  it("改连线的条件和文字带旧值;调同一起点的先后;设成结局前要没有后续", () => {
    const set = { op: "edge-set" as const, from: "n_a", to: "n_b", field: "label" as const, old: "信任", value: "相信他" };
    const r = replayGraphOps(graph, [
      set,
      { op: "edge-set", from: "n_a", to: "n_b", field: "guard", old: { var: "trust", op: "gte", value: 3 } },
      { op: "edge-set", from: "n_a", to: "n_b", field: "label", old: "信任", value: "又改" },
      { op: "edge-move", from: "n_a", to: "n_end", at: 0, oldAt: 1 },
      { op: "node-kind", node: "n_b", old: "shot", value: "ending" },
      { op: "edge-set", from: "n_a", to: "n_b", field: "guard", value: { bad: true } },
    ]);
    expect(status(r.outcomes)).toEqual(["applied", "applied", "conflict", "applied", "shape", "shape"]);
    expect(r.graph.edges.find((e) => e.to === "n_b")).not.toHaveProperty("guard.bad");
    expect(r.graph.edges.filter((e) => e.from === "n_a").map((e) => e.to)).toEqual(["n_end", "n_b"]);
    expect(applyGraphOp(r.graph, invertGraphOp(set)).graph.edges.find((e) => e.to === "n_b")?.label).toBe("信任");
    const noTail = replayGraphOps(graph, [
      { op: "edge-remove", edge: graph.edges[3]!, at: 0 },
      { op: "node-kind", node: "n_b", old: "shot", value: "ending" },
    ]);
    expect(status(noTail.outcomes)).toEqual(["applied", "applied"]);
    expect(noTail.graph.nodes.find((n) => n.id === "n_b")?.kind).toBe("ending");
  });
});

describe("章节和变量的增删", () => {
  const doc: ProjectInfoDoc = {
    title: "t", premise: "", stylePrompt: "",
    chapters: [{ id: "c1", title: "第一章" }],
    variables: [{ key: "trust", type: "number", initial: 0 }],
  };

  it("按「排在谁后面」加,删带整项,逆操作放回原处", () => {
    const add = { op: "insert" as const, list: "chapters" as const, item: { id: "c0", title: "序章" }, after: null };
    const r = applyProjectOp(doc, add);
    expect(r.doc.chapters!.map((c) => c.id)).toEqual(["c0", "c1"]);
    expect(applyProjectOp(r.doc, invertProjectOp(add)).doc).toEqual(doc);
    const addVar = { op: "insert" as const, list: "variables" as const, item: { key: "trust", entity: "gu", type: "number", initial: 1 }, after: "trust" };
    const v = applyProjectOp(doc, addVar);
    expect(v.doc.variables.map((x) => `${x.entity ?? ""}.${x.key}`)).toEqual([".trust", "gu.trust"]);
    expect(applyProjectOp(v.doc, addVar).outcome.status).toBe("applied");
    expect(applyProjectOp(v.doc, { ...addVar, item: { ...addVar.item, initial: 2 } }).outcome).toMatchObject({ rule: "duplicate-id" });
    expect(applyProjectOp(doc, { op: "insert", list: "variables", item: { key: "Bad Key", type: "number", initial: 0 }, after: null }).outcome).toMatchObject({ rule: "shape" });
  });

  it("删最后一个章节后作品不再分章;被改过的章节删除是冲突", () => {
    const del = { op: "delete" as const, list: "chapters" as const, old: { id: "c1", title: "第一章" }, after: null };
    const r = applyProjectOp(doc, del);
    expect(r.doc.chapters).toBeUndefined();
    expect(applyProjectOp(r.doc, invertProjectOp(del)).doc).toEqual(doc);
    expect(applyProjectOp(doc, { ...del, old: { id: "c1", title: "旧名" } }).outcome.status).toBe("conflict");
  });
});
