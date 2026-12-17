import { describe, expect, it } from "vitest";
import { canvasSearch, readCanvasUrl, shotPageHref } from "./canvas-url";

describe("分镜页的网址状态", () => {
  it("读 ?node= 和 ?edit=:弹层开着时选中跟着它;认不出的值当作没有", () => {
    expect(readCanvasUrl(new URLSearchParams("node=beat:b3"))).toEqual({ node: { kind: "beat", id: "b3" } });
    expect(readCanvasUrl(new URLSearchParams("edit=choice:c1"))).toEqual({ node: { kind: "choice", id: "c1" }, edit: { kind: "choice", id: "c1" } });
    expect(readCanvasUrl(new URLSearchParams("node=bogus:1&edit=x"))).toEqual({});
  });

  it("手机上只看不改:?edit= 按 ?node= 处理", () => {
    expect(readCanvasUrl(new URLSearchParams("edit=beat:b1"), { readOnly: true })).toEqual({ node: { kind: "beat", id: "b1" } });
  });

  it("写回时保留别的参数,冒号不转义", () => {
    const base = new URLSearchParams("storyline=main&node=beat:b1");
    expect(canvasSearch(base, { edit: { kind: "beat", id: "b2" } })).toBe("?storyline=main&node=beat:b2&edit=beat:b2");
    expect(canvasSearch(base, { node: { kind: "choice", id: "c1" } })).toBe("?storyline=main&node=choice:c1");
    expect(canvasSearch(new URLSearchParams("node=beat:b1"), {})).toBe("");
  });

  it("新分镜页的地址", () => {
    expect(shotPageHref("p1", "s 1", "main")).toBe("/create/projects/p1/graph/shot/s%201/next?storyline=main");
  });
});
