import { describe, expect, it } from "vitest";
import { EntityCard, Shot, type BeatBoard, type BoardNode } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import { firstImageOf, firstPortOf } from "./first-port";

const codex = [
  EntityCard.parse({ id: "aqing", type: "character", name: "阿青", visual: { prompt: "", anchor: { assetId: "a-portrait" } } }),
  EntityCard.parse({ id: "alley", type: "scene", name: "雾巷", visual: { prompt: "", slots: [{ slot: "night", asset: { assetId: "a-alley" } }] } }),
  EntityCard.parse({ id: "empty", type: "scene", name: "空场", visual: { prompt: "" } }),
];

function doc(nodes: BoardNode[], first?: BeatBoard["first"]): ShotDoc {
  return joinShotDoc(
    Shot.parse({ id: "s1", beats: [{ id: "b1" }, { id: "b2" }] }),
    { nodes, beats: first ? [{ beatId: "b1", first }] : [] },
  );
}

describe("首帧口上接的是什么", () => {
  it("空着、AI 节点(挑没挑)、上传的图", () => {
    expect(firstPortOf(doc([]), "b1", codex)).toEqual({ kind: "none" });
    const ai: BoardNode = { id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" } };
    expect(firstPortOf(doc([ai], { node: "n1" }), "b1", codex)).toEqual({ kind: "ai", nodeId: "n1" });
    const picked = firstPortOf(doc([{ ...ai, picked: { assetId: "a-1" } }], { node: "n1" }), "b1", codex);
    expect(picked).toEqual({ kind: "ai", nodeId: "n1", picked: { assetId: "a-1" } });
    expect(firstImageOf(picked)).toEqual({ assetId: "a-1" });
    const file = firstPortOf(doc([{ id: "f", kind: "image", asset: { assetId: "a-f" } }], { node: "f" }), "b1", codex);
    expect(file).toEqual({ kind: "file", nodeId: "f", image: { assetId: "a-f" } });
    expect(firstImageOf(file)).toEqual({ assetId: "a-f" });
    expect(firstPortOf(doc([]), "b2", codex)).toEqual({ kind: "none" });
  });

  it("设定图:定妆照、指定槽位;设定没有图、设定删了", () => {
    expect(firstPortOf(doc([], { entity: "aqing" }), "b1", codex)).toEqual({ kind: "entity", entityId: "aqing", name: "阿青", image: { assetId: "a-portrait" } });
    expect(firstImageOf(firstPortOf(doc([], { entity: "alley", slot: "night" }), "b1", codex))).toEqual({ assetId: "a-alley", variant: "night" });
    const blank = firstPortOf(doc([], { entity: "empty" }), "b1", codex);
    expect(blank).toEqual({ kind: "entity", entityId: "empty", name: "空场" });
    expect(firstImageOf(blank)).toBeUndefined();
    expect(firstPortOf(doc([], { entity: "gone" }), "b1", codex)).toMatchObject({ kind: "other" });
  });

  it("上一拍末帧还拿不到图", () => {
    const port = firstPortOf(doc([], { beatEnd: "b2" }), "b1", codex);
    expect(port).toMatchObject({ kind: "other" });
    expect(firstImageOf(port)).toBeUndefined();
  });
});
