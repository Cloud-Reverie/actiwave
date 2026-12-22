import { describe, expect, it } from "vitest";
import type { ShotDoc } from "@actiwave/canvas-model";
import { Shot, ShotBoard } from "@actiwave/dsl";
import { aiNodeTitle, beatStage, dropIndex, portsOfNode, srcKind, srcsOf, swipeStep } from "./phone-model";

const doc: ShotDoc = {
  ...Shot.parse({
    id: "shot",
    title: "雾巷",
    beats: [
      { id: "b1", description: "", durationMs: 4000 },
      { id: "b2", description: "", durationMs: 4000, video: null },
    ],
  }),
  board: ShotBoard.parse({
    nodes: [
      { id: "ai", kind: "imageAi", owner: { beatId: "b2", when: "end" } },
      { id: "loose", kind: "imageAi", refs: [{ node: "pic" }] },
      { id: "pic", kind: "image", asset: { assetId: "a" } },
    ],
    beats: [{ beatId: "b1", first: { node: "pic" }, refs: [{ entity: "shen" }, { node: "pic" }] }, { beatId: "b2", last: { node: "ai" } }],
  }),
};

describe("beatStage", () => {
  it("follows the media, but a running job and an explicit no-video win", () => {
    const [b1, b2] = doc.beats;
    expect(beatStage(b1!, undefined)).toBe("blank");
    expect(beatStage(b1!, "frame")).toBe("frame");
    expect(beatStage(b1!, "pick")).toBe("pick");
    expect(beatStage(b1!, "ready")).toBe("ready");
    expect(beatStage(b2!, "frame")).toBe("off");
    expect(beatStage(b2!, "busy")).toBe("busy");
  });
});

describe("ports", () => {
  it("lists what is wired to a beat and names it", () => {
    expect(srcsOf(doc, "b1", "first")).toEqual([{ node: "pic" }]);
    expect(srcsOf(doc, "b1", "last")).toEqual([]);
    expect(srcsOf(doc, "b1", "refs").map((s) => srcKind(doc, s))).toEqual(["设定图", "图片"]);
    expect(srcKind(doc, srcsOf(doc, "b2", "last")[0]!)).toBe("AI");
  });

  it("finds every place a picture is used; a draft has none", () => {
    expect(portsOfNode(doc, "pic")).toEqual([{ beat: "b1", port: "first" }, { beat: "b1", port: "refs" }, { node: "loose", port: "refs" }]);
    expect(portsOfNode(doc, "loose")).toEqual([]);
  });

  it("titles an AI picture after the beat it follows", () => {
    expect(aiNodeTitle(doc, "ai")).toBe("第 2 拍的尾帧");
    expect(aiNodeTitle(doc, "loose")).toBe("AI 图片");
  });
});

describe("gestures", () => {
  it("drops on the nearest row and stays inside the list", () => {
    expect(dropIndex(2, -80, 80, 3)).toBe(1);
    expect(dropIndex(2, -30, 80, 3)).toBe(2);
    expect(dropIndex(1, 900, 80, 3)).toBe(2);
    expect(dropIndex(0, -900, 80, 3)).toBe(0);
  });

  it("a swipe must be long, flat and away from the screen edge", () => {
    expect(swipeStep({ x: 300, y: 100 }, { x: 200, y: 110 }, 390)).toBe(1);
    expect(swipeStep({ x: 100, y: 100 }, { x: 220, y: 110 }, 390)).toBe(-1);
    expect(swipeStep({ x: 300, y: 100 }, { x: 260, y: 100 }, 390)).toBe(0);
    expect(swipeStep({ x: 300, y: 100 }, { x: 200, y: 180 }, 390)).toBe(0);
    expect(swipeStep({ x: 10, y: 100 }, { x: 200, y: 100 }, 390)).toBe(0);
  });
});
