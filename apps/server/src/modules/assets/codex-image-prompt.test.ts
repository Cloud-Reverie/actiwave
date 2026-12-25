import { describe, expect, it } from "vitest";
import { codexImageSlot, mainCodexSlot, type EntityCard } from "@actiwave/dsl";
import { SKILLS } from "../llm/skills";
import { ANCHOR_CONSISTENCY, codexSlotsOf, customPrompt, followPrompt, needsAnchor, promptBasis } from "./codex-image-prompt";

const card = (over: Partial<EntityCard> = {}): EntityCard => ({
  id: "shen", type: "character", name: "沈砚", profile: "常说「案子不说谎」。", visual: { prompt: "灰风衣，短发。", slots: [] }, ...over,
}) as EntityCard;
const template = SKILLS["codex.entity.character.imageset.generate"]!.userTemplate;

describe("设定图的提示词(ADR-098)", () => {
  it("跟随档案:有外观描述就不带简介,画风在最后;照着定妆照画时加上同一个人", () => {
    const text = followPrompt(card(), mainCodexSlot("character"), { template, stylePrompt: "水墨。", reference: false });
    expect(text).toContain("灰风衣，短发");
    expect(text).toContain("水墨");
    expect(text).not.toContain("案子不说谎");
    expect(text).not.toContain(ANCHOR_CONSISTENCY);
    expect(text).not.toMatch(/。。|，，|,。/);
    expect(followPrompt(card(), codexImageSlot("character", "full_back")!, { template, stylePrompt: "", reference: true })).toContain(ANCHOR_CONSISTENCY);
    expect(followPrompt(card({ visual: { prompt: "", slots: [] } } as never), mainCodexSlot("character"), { template, stylePrompt: "", reference: false })).toContain("案子不说谎");
  });

  it("改过的原样发,末尾补同一个人;超长时先截自己的那段,补的要求还在", () => {
    expect(customPrompt("  侧身回头 ", 2000, false).startsWith("侧身回头")).toBe(true);
    const long = customPrompt("海".repeat(3000), 500, true);
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long).toContain(ANCHOR_CONSISTENCY);
  });

  it("只有人物的其他角度照着定妆照画;档案一改指纹就变", () => {
    expect([needsAnchor("character", "anchor"), needsAnchor("character", "portrait"), needsAnchor("scene", "establishing")]).toEqual([false, true, false]);
    expect(promptBasis("a")).toHaveLength(16);
    expect(promptBasis("a")).not.toBe(promptBasis("b"));
  });

  it("素材是哪一格的:新的看 slot;旧图组一张一格带 variant,候选都算定妆照;别的图不算", () => {
    expect(codexSlotsOf({ slot: "anchor" })).toEqual([{ slot: "anchor", variant: null }]);
    expect(codexSlotsOf({ items: [{ slot: "portrait" }, { slot: "full_back" }] })).toEqual([{ slot: "portrait", variant: "portrait" }, { slot: "full_back", variant: "full_back" }]);
    expect(codexSlotsOf({ target: "anchor", items: [{ slot: "anchor_a" }] })).toEqual([{ slot: "anchor", variant: "anchor_a" }]);
    expect(codexSlotsOf(null)).toEqual([]);
  });
});
