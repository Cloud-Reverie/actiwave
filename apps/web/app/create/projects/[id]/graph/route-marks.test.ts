import { describe, expect, it } from "vitest";
import type { ShotSummary } from "@actiwave/api";
import type { ChapterRoute, Graph } from "@actiwave/dsl";
import { chapterTail, connectNodes, endChapterAt, endText, routeMarks } from "./route-marks";

const shot = (id: string, chapter?: string, cards?: ShotSummary["cards"]) => ({ id, title: id, intent: "", revision: 1, ...(chapter ? { chapter } : {}), ...(cards ? { cards } : {}) }) as ShotSummary;
const shots = [shot("a1", "a"), shot("a2", "a"), shot("b1", "b"), shot("b2", "b"), shot("d1", "d"), shot("f1", "f")];
/** a1→a2,原来一章接一章:a2→b1→b2→d1→f1(结局) */
const graph: Graph = {
  nodes: [{ id: "start", kind: "start" }, ...shots.map((s) => ({ id: `n_${s.id}`, kind: s.id === "f1" ? ("ending" as const) : ("shot" as const), shot: s.id }))],
  edges: [["start", "n_a1"], ["n_a1", "n_a2"], ["n_a2", "n_b1"], ["n_b1", "n_b2"], ["n_b2", "n_d1"], ["n_d1", "n_f1"]].map(([from, to]) => ({ from: from!, to: to! })),
};
const route = (links: string): ChapterRoute => ({ on: true, stops: ["a", "b", "d", "f"].map((chapter) => ({ chapter })), links: links.split(" ").map((l) => ({ from: l[0]!, to: l[1]! })) });
const chain = route("ab bd df");
const fork = route("ab ad bf df");
const walks = (g: Graph) => g.edges.map((e) => `${e.from}>${e.to}`);

describe("画布上的章节路线", () => {
  it("没打开路线时什么都不标", () => {
    expect(routeMarks(graph, shots, null)).toBeNull();
    expect(routeMarks(graph, shots, { ...fork, on: false })).toBeNull();
  });

  it("每章的开头和结束;接到下一章的老连线不走了", () => {
    const m = routeMarks(graph, shots, fork)!;
    expect([...m.starts]).toEqual([["n_a1", "a"], ["n_b1", "b"], ["n_d1", "d"], ["n_f1", "f"]]);
    expect([...m.ends]).toEqual([["n_a2", { chapter: "a", next: ["b", "d"] }], ["n_b2", { chapter: "b", next: ["f"] }], ["n_d1", { chapter: "d", next: ["f"] }]]);
    expect([...m.asleep].map((i) => walks(graph)[i])).toEqual(["n_a2>n_b1", "n_b2>n_d1", "n_d1>n_f1"]);
    expect(m.hops).toContainEqual({ from: "n_a2", to: "n_d1" });
    expect(endText(m.ends.get("n_a2")!, m.chain, (c) => c)).toBe("回到选路页");
  });

  it("刚打开、还是一章接一章时,连线照旧,写明去哪一章", () => {
    const m = routeMarks(graph, shots, chain)!;
    expect(m.chain).toBe(true);
    expect(m.asleep.size).toBe(0);
    expect(endText(m.ends.get("n_a2")!, m.chain, (c) => c.toUpperCase())).toBe("去「B」");
  });

  it("没有接着的章,说不出去哪", () => {
    const m = routeMarks(graph, shots, route("ab bf"))!;
    expect(endText(m.ends.get("n_d1")!, m.chain, (c) => c)).toBeNull();
  });

  it("每个选项都跳走的幕不能当本章结束", () => {
    const jump = shots.map((s) => (s.id === "a2" ? shot("a2", "a", [{ options: [{ goto: "b1" }, { goto: "d1" }] }]) : s));
    const m = routeMarks(graph, jump, fork)!;
    expect(m.open.has("n_a2")).toBe(false);
    expect(m.ends.has("n_a2")).toBe(false);
  });
});

describe("改本章结束", () => {
  const m = routeMarks(graph, shots, fork)!;
  it("在一幕结束:去掉无条件的去向,带条件的留着", () => {
    const g = { ...graph, edges: [{ from: "n_a1", to: "n_d1", guard: { var: "x", op: "eq" as const, value: true } }, ...graph.edges] };
    const next = endChapterAt(g, "n_a1");
    expect(walks(next)).toEqual(["n_a1>n_d1", "start>n_a1", "n_a2>n_b1", "n_b1>n_b2", "n_b2>n_d1", "n_d1>n_f1"]);
    expect(routeMarks(next, shots, fork)!.ends.has("n_a1")).toBe(true);
  });
  it("结束的幕接着播本章的另一幕,原来接到下一章的让给它", () => {
    const g = { ...graph, nodes: [...graph.nodes, { id: "n_a3", kind: "shot" as const, shot: "a3" }] };
    const all = [...shots, shot("a3", "a")];
    const next = connectNodes(g, "n_a2", "n_a3", routeMarks(g, all, fork))!;
    expect(walks(next)).not.toContain("n_a2>n_b1");
    expect(walks(next)).toContain("n_a3>n_b1");
    expect([...routeMarks(next, all, fork)!.ends.keys()]).toEqual(["n_b2", "n_d1", "n_a3"]);
  });
  it("接到别的章开头的,原来的留着;重复的、接自己的不接", () => {
    expect(walks(connectNodes(graph, "n_a2", "n_d1", m)!)).toContain("n_a2>n_b1");
    expect(connectNodes(graph, "n_a2", "n_b1", m)).toBeNull();
    expect(connectNodes(graph, "n_a2", "n_a2", m)).toBeNull();
  });
  it("加一幕:接在本章唯一的结尾后面,拿不准就不接", () => {
    const inside = (c: string) => (n: string) => n.startsWith(`n_${c}`);
    expect(chapterTail(graph, inside("a"), [])).toEqual({ from: "n_a2", edge: 2 });
    expect(chapterTail(endChapterAt(graph, "n_a2"), inside("a"), [])).toEqual({ from: "n_a2" });
    expect(chapterTail(endChapterAt(graph, "n_a1"), inside("a"), [])).toBeNull();
    expect(chapterTail(graph, inside("a"), [{ from: "n_a2", to: "n_d1" }])).toBeNull();
    expect(chapterTail(graph, inside("f"), [])).toBeNull();
  });
});
