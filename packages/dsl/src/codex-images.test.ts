import { describe, expect, it } from "vitest";
import { ANCHOR_SLOT, CODEX_IMAGE_SLOTS, codexDocForCopy, codexImageOf, codexImageSlot, codexRoundSize, mainCodexSlot, needsLook, withCodexGen, withCodexImage } from "./codex-images";
import { VISUAL_SLOT_TEMPLATES } from "./types";

const visual = (over: object = {}) => ({ prompt: "", slots: [], ...over }) as Parameters<typeof withCodexImage>[0] & { prompt: string };

describe("设定图的格子(ADR-098)", () => {
  it("人物先是定妆照,再是模板里的头像和四个朝向;别的类型只有一张主图", () => {
    expect(CODEX_IMAGE_SLOTS.character.map((s) => s.label)).toEqual(["定妆照", "头像", "正面", "背面", "左侧", "右侧"]);
    expect(CODEX_IMAGE_SLOTS.character.slice(1).map((s) => s.slot)).toEqual(VISUAL_SLOT_TEMPLATES.character.map((s) => s.slot));
    expect([mainCodexSlot("character"), mainCodexSlot("scene"), mainCodexSlot("item"), mainCodexSlot("custom")].map((s) => s.label)).toEqual(["定妆照", "定场图", "本体图", "本体图"]);
    expect(codexImageSlot("scene", ANCHOR_SLOT)).toBeUndefined();
  });

  it("定妆照和其他格子当成一排:读、换上、清空都不动别的格子", () => {
    const a = withCodexImage(visual({ prompt: "短发" }), ANCHOR_SLOT, { assetId: "a" });
    const b = withCodexImage(withCodexImage(a, "portrait", { assetId: "b" }), "full_front", { assetId: "c", variant: "full_front" });
    expect(b).toEqual({ prompt: "短发", anchor: { assetId: "a" }, slots: [{ slot: "portrait", asset: { assetId: "b" } }, { slot: "full_front", asset: { assetId: "c", variant: "full_front" } }] });
    expect(codexImageOf(b, "portrait")).toEqual({ assetId: "b" });
    expect(withCodexImage(b, "portrait", null).slots.map((s) => s.slot)).toEqual(["full_front"]);
    expect("anchor" in withCodexImage(b, ANCHOR_SLOT, null)).toBe(false);
  });

  it("还没定长相:人物看定妆照(只有头像也算没定),场景看定场图", () => {
    const portrait = visual({ slots: [{ slot: "portrait", asset: { assetId: "b" } }] });
    expect(needsLook({ type: "character", visual: portrait })).toBe(true);
    expect(needsLook({ type: "character", visual: withCodexImage(portrait, ANCHOR_SLOT, { assetId: "a" }) })).toBe(false);
    expect(needsLook({ type: "scene", visual: visual() })).toBe(true);
    expect(needsLook({ type: "scene", visual: withCodexImage(visual(), "establishing", { assetId: "a" }) })).toBe(false);
  });

  it("一轮几张:没改过用缺省,改过用改的,最多 4 张", () => {
    const anchor = mainCodexSlot("character");
    expect(codexRoundSize(anchor, undefined)).toBe(2);
    expect(codexRoundSize(anchor, { count: 3 })).toBe(3);
    expect(codexRoundSize(anchor, { count: 9 })).toBe(4);
    expect(codexRoundSize(codexImageSlot("character", "full_back")!, undefined)).toBe(1);
  });

  it("出图设置按格子改,清空的不留空壳;给别人用的那一份不带", () => {
    const one = withCodexGen(visual(), { anchor: { count: 3 }, portrait: { modelKey: "m" } }) as { gen?: Record<string, unknown> };
    expect(one.gen).toEqual({ anchor: { count: 3 }, portrait: { modelKey: "m" } });
    const cleared = withCodexGen(one as never, { anchor: null, portrait: {} });
    expect("gen" in (cleared as object)).toBe(false);
    const doc = { id: "shen", visual: { ...visual({ prompt: "短发" }), gen: one.gen } };
    expect(codexDocForCopy(doc)).toEqual({ id: "shen", visual: visual({ prompt: "短发" }) });
    expect(doc.visual.gen).toBeDefined();
    expect(codexDocForCopy(null)).toBeNull();
  });
});
