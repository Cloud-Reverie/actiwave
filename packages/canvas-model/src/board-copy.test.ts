import { describe, expect, it } from "vitest";
import { Shot, type ShotBoard } from "@actiwave/dsl";
import { boardForCopy, boardImageRefs, wiredBoardOf, withoutSourceHash } from "./board-copy";
import { joinShotDoc, parseShotDoc } from "./doc";

const shot = Shot.parse({ id: "s1", beats: [{ id: "b1" }, { id: "b2" }, { id: "b3" }] });
const hash = { beat: "h1", style: "h2", entities: "h3" };

const board: ShotBoard = {
  nodes: [
    { id: "ai1", kind: "imageAi", owner: { beatId: "b1", when: "start" }, picked: { assetId: "ok-1" }, prompt: { src: "ai", text: "雾巷", sourceHash: hash, writtenAt: "t" }, refs: [{ node: "up1" }] },
    { id: "up1", kind: "image", asset: { assetId: "ok-up" } },
    { id: "ai2", kind: "imageAi", owner: { beatId: "b2", when: "start" }, picked: { assetId: "gone-2" } },
    { id: "up2", kind: "image", asset: { assetId: "gone-up" } },
    { id: "draft", kind: "imageAi", at: { x: 1, y: 2 } },
    { id: "vid", kind: "video", asset: { assetId: "ok-v" }, at: { x: 3, y: 4 } },
  ],
  beats: [
    { beatId: "b1", first: { node: "ai1" }, refs: [{ entity: "aqing" }, { node: "up2" }], gen: { modelId: "m1" } },
    { beatId: "b2", first: { node: "up2" }, last: { node: "ai2" }, prefer: "refs" },
    { beatId: "b3", first: { node: "ai2" } },
  ],
};
const usable = (ref: { assetId: string }) => ref.assetId.startsWith("ok-");

describe("画布板被带走的那一份", () => {
  it("只带已连线的节点;不能用的上传图连同线一起去掉,AI 节点只去掉挑中的那张", () => {
    const wired = wiredBoardOf(joinShotDoc(shot, board), usable);
    expect(wired.nodes.map((n) => n.id)).toEqual(["ai1", "up1", "ai2"]);
    expect(wired.nodes.find((n) => n.id === "ai2")).toEqual({ id: "ai2", kind: "imageAi", owner: { beatId: "b2", when: "start" } });
    expect(wired.nodes.find((n) => n.id === "ai1")).toMatchObject({ picked: { assetId: "ok-1" }, refs: [{ node: "up1" }] });
    expect(wired.beats).toEqual([
      { beatId: "b1", first: { node: "ai1" }, refs: [{ entity: "aqing" }], gen: { modelId: "m1" } },
      // 首帧那张图不能用:首帧去掉,尾帧跟着去掉,留下偏好
      { beatId: "b2", prefer: "refs" },
      { beatId: "b3", first: { node: "ai2" } },
    ]);
    // 带走的那一份本身能过校验
    expect(parseShotDoc({ ...shot, board: wired }).success).toBe(true);
  });

  it("没有连线时什么都不带", () => {
    const wired = wiredBoardOf(joinShotDoc(shot, { nodes: board.nodes, beats: [] }), usable);
    expect(wired).toEqual({ nodes: [], beats: [] });
  });

  it("给别人的那一份去掉每拍的模型设置和提示词指纹", () => {
    const copy = boardForCopy(wiredBoardOf(joinShotDoc(shot, board), usable));
    expect(copy.beats[0]).toEqual({ beatId: "b1", first: { node: "ai1" }, refs: [{ entity: "aqing" }] });
    expect(JSON.stringify(copy)).not.toContain("sourceHash");
    expect(boardForCopy({ nodes: [], beats: [{ beatId: "b1", gen: { modelId: "m" } }] }).beats).toEqual([]);
    expect(withoutSourceHash({ a: [{ sourceHash: hash, text: "x" }] })).toEqual({ a: [{ text: "x" }] });
  });

  it("画布板上引用的图", () => {
    expect(boardImageRefs(board).map((r) => r.assetId)).toEqual(["ok-1", "ok-up", "gone-2", "gone-up"]);
  });
});
