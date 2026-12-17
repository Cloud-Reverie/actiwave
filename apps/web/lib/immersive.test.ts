import { describe, expect, it } from "vitest";
import { themeTierOf } from "./immersive";

describe("themeTierOf（ADR-053 三档）", () => {
  it("全量：作品结构、剧情长卷、试玩", () => {
    for (const p of ["/create/projects/p1", "/create/projects/p1/", "/create/projects/p1/graph", "/create/projects/p1/play"]) expect(themeTierOf(p), p).toBe("full");
  });
  it("氛围：概览、设定集、分镜编辑、发布", () => {
    for (const p of ["/create/projects/p1/overview", "/create/projects/p1/codex", "/create/projects/p1/graph/shot/s1", "/create/projects/p1/graph/shot/s1/next", "/create/projects/p1/publish", "/create/projects/p1/frames", "/create/projects/p1/paths"]) expect(themeTierOf(p), p).toBe("ambient");
  });
  it("不跟：工作台、新建、作品列表、公开页、管理端", () => {
    for (const p of ["/create", "/create/projects/new", "/create/projects", "/", "/works/w1/play", "/admin/users", null]) expect(themeTierOf(p), String(p)).toBe("none");
  });
});
