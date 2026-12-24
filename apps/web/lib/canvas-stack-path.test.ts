import { describe, expect, it } from "vitest";
import { deriveCanvasStack, pushRecent, recentOthers } from "./canvas-stack-path";

describe("deriveCanvasStack 由 URL 推导画布栈", () => {
  it("作品结构是栈底", () => {
    expect(deriveCanvasStack("/create/projects/p1")).toMatchObject({ depth: 0, layers: [{ kind: "project", url: "/create/projects/p1" }] });
  });
  it("分镜在剧情之上", () => {
    const { layers, depth } = deriveCanvasStack("/create/projects/p1/graph/shot/s9");
    expect(depth).toBe(2);
    expect(layers.map((l) => l.kind)).toEqual(["project", "graph", "shot"]);
    expect(layers[2]!.url).toBe("/create/projects/p1/graph/shot/s9");
  });
  it("章节路线和剧情画布并排，都在作品结构之上", () => {
    expect(deriveCanvasStack("/create/projects/p1/route")).toMatchObject({ depth: 1, layers: [{ kind: "project" }, { kind: "route", url: "/create/projects/p1/route" }] });
  });
  it("分镜下面再多一段不是画布栈", () => {
    expect(deriveCanvasStack("/create/projects/p1/graph/shot/s9/next").depth).toBe(-1);
  });
  it("非画布页面没有栈", () => {
    expect(deriveCanvasStack("/create/projects/p1/overview").depth).toBe(-1);
  });
});

describe("最近（只做快捷入口）", () => {
  const a = { href: "/a", label: "A" };
  const b = { href: "/b", label: "B" };
  const c = { href: "/c", label: "C" };
  const d = { href: "/d", label: "D" };
  it("去重、最新在前、最多记 4 条", () => {
    let list = [a, b, c].reduceRight((acc, e) => pushRecent(acc, e), [] as typeof a[]);
    list = pushRecent(list, d);
    list = pushRecent(list, b);
    expect(list.map((e) => e.href)).toEqual(["/b", "/d", "/a", "/c"]);
  });
  it("展示时去掉当前页，最多 3 个", () => {
    expect(recentOthers([b, d, a, c], "/b").map((e) => e.href)).toEqual(["/d", "/a", "/c"]);
  });
});
