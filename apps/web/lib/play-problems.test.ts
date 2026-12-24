import { describe, expect, it } from "vitest";
import { countOf, problemHref } from "./play-problems";

describe("试玩问题点过去的网址", () => {
  it("剧情图定位到节点,分镜页打开那张选择卡", () => {
    expect(problemHref("p1", { kind: "graph", storyline: "main", node: "n1" })).toBe("/create/projects/p1/graph?storyline=main&focus=n1");
    expect(problemHref("p1", { kind: "graph" })).toBe("/create/projects/p1/graph");
    expect(problemHref("p1", { kind: "shot", shot: "s1", storyline: "main", ref: "choice:c1" })).toBe("/create/projects/p1/graph/shot/s1?storyline=main&node=choice:c1&edit=choice:c1");
    expect(problemHref("p1", { kind: "shot", shot: "s1" })).toBe("/create/projects/p1/graph/shot/s1");
    expect(problemHref("p1", { kind: "entity", entity: "hero", type: "character" })).toBe("/create/projects/p1/codex?type=character&entity=hero");
    expect(problemHref("p1", { kind: "structure" })).toBe("/create/projects/p1");
    expect(problemHref("p1", { kind: "chapters" })).toBe("/create/projects/p1/graph?panel=chapters");
    expect(problemHref("p1", { kind: "route", storyline: "main", chapter: "pearl" })).toBe("/create/projects/p1/route?storyline=main&chapter=pearl");
  });

  it("十以内写汉字", () => {
    expect(countOf(1, "处")).toBe("一处");
    expect(countOf(2, "处")).toBe("两处");
    expect(countOf(12, "处")).toBe("12 处");
  });
});
