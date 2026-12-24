import { describe, expect, it } from "vitest";
import { projectPageOf } from "./project-nav";

describe("作品里的入口", () => {
  it("每一页都归在五个入口之一下面", () => {
    const at = (rest: string) => projectPageOf(`/create/projects/p1${rest}`);
    expect(["", "/", "/overview"].map(at)).toEqual(["overview", "overview", "overview"]);
    expect(["/graph", "/graph/shot/s1", "/route", "/paths"].map(at)).toEqual(["graph", "graph", "graph", "graph"]);
    expect(["/codex", "/frames"].map(at)).toEqual(["codex", "frames"]);
    expect(["/publish", "/translate"].map(at)).toEqual(["publish", "publish"]);
  });
  it("作品外面没有", () => {
    expect(projectPageOf("/create/projects")).toBeNull();
    expect(projectPageOf("/create/new")).toBeNull();
    expect(projectPageOf(null)).toBeNull();
  });
});
