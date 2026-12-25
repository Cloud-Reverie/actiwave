import { describe, expect, it } from "vitest";
import { EntityCard, Shot, type ShotBoard } from "@actiwave/dsl";
import { joinShotDoc } from "./doc";
import { entityImageUses } from "./board-auto";

const person = (id: string, name: string, visual: object) => EntityCard.parse({ id, type: "character", name, visual: { prompt: "", ...visual } });
const aqing = person("aqing", "阿青", { anchor: { assetId: "a-look" } });
const laozhou = person("laozhou", "老周", { anchor: { assetId: "z-look" } });
const alley = EntityCard.parse({ id: "alley", type: "scene", name: "雾巷", visual: { prompt: "", slots: [{ slot: "establishing", asset: { assetId: "s1" } }] } });
const codex = [aqing, laozhou, alley];

const doc = (board: Partial<ShotBoard> = {}) =>
  joinShotDoc(
    Shot.parse({
      id: "s1",
      beats: [
        { id: "b1", description: "@阿青 推门，@老周 抬头", shotSize: "近景" },
        { id: "b2", description: "@阿青 走远", shotSize: "全景" },
        { id: "b3", description: "@老周 皱眉", shotSize: "特写" },
      ],
    }),
    { nodes: [], beats: [], ...board },
  );

describe("用在哪里：哪些拍照着这个设定条目的图画（ADR-098）", () => {
  it("近景类的拍算第一个有图的人物，全景不算", () => {
    expect(entityImageUses(doc(), aqing, codex)).toEqual([{ slot: "anchor", beatIds: ["b1"] }]);
    expect(entityImageUses(doc(), laozhou, codex)).toEqual([{ slot: "anchor", beatIds: ["b3"] }]);
    expect(entityImageUses(doc(), alley, codex)).toEqual([]);
  });

  it("还没定长相的人物照样算，定好之后这些拍就照着画；排在后面的人物让位", () => {
    const bare = person("aqing", "阿青", {});
    expect(entityImageUses(doc(), bare, [bare, laozhou, alley])).toEqual([{ slot: "anchor", beatIds: ["b1"] }]);
    // 阿青没有图时，这一拍现在照着老周画
    expect(entityImageUses(doc(), laozhou, [bare, laozhou, alley])).toEqual([{ slot: "anchor", beatIds: ["b1", "b3"] }]);
  });

  it("移除过自动参考，或参考口接了别的图，这一拍就不算", () => {
    const removed = doc({ nodes: [{ id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" }, refsRemoved: ["aqing"] }] });
    expect(entityImageUses(removed, aqing, codex)).toEqual([]);
    const wired = doc({ nodes: [{ id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" }, refs: [{ entity: "alley" }] }] });
    expect(entityImageUses(wired, aqing, codex)).toEqual([]);
    expect(entityImageUses(wired, alley, codex)).toEqual([{ slot: "establishing", beatIds: ["b1"] }]);
  });

  it("手动接的按接的那一格算，同一格的拍按先后排、不重复", () => {
    const wired = doc({
      beats: [
        { beatId: "b3", first: { entity: "aqing", slot: "full_front" } },
        { beatId: "b2", refs: [{ entity: "aqing", slot: "full_front" }], first: { entity: "aqing", slot: "full_front" } },
      ],
    });
    expect(entityImageUses(wired, aqing, codex)).toEqual([
      { slot: "anchor", beatIds: ["b1"] },
      { slot: "full_front", beatIds: ["b2", "b3"] },
    ]);
  });
});
