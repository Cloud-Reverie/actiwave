import { describe, expect, it } from "vitest";
import { BASE_PLAYER_KIT, PLAYER_SLOTS, PLAYER_SLOT_BASE, listOrnaments, playerSlotValues, readyPlayerValues, type PlayerSlot } from "@actiwave/theme";
import { CHOICES_LAYOUTS } from "./choices";
import { CODEX_LAYOUTS } from "./codex";
import { CONTROLS_LAYOUTS } from "./controls";
import { RENDERED_PANELS } from "./panel";
import { END_LAYOUTS } from "./end";
import { RECAP_LAYOUTS } from "./recap";
import { SELECT_LAYOUTS } from "./select";
import { SUBTITLE_LAYOUTS } from "./subtitle";
import { SETTINGS_LAYOUTS } from "./settings";
import { TITLE_LAYOUTS } from "./title";

/** 按页面整体换版式的槽位 → 版式注册表 */
const PAGE_REGISTRIES: Partial<Record<PlayerSlot, Partial<Record<string, unknown>>>> = {
  title: TITLE_LAYOUTS,
  subtitle: SUBTITLE_LAYOUTS,
  choices: CHOICES_LAYOUTS,
  ending: END_LAYOUTS,
  recap: RECAP_LAYOUTS,
  select: SELECT_LAYOUTS,
  settings: SETTINGS_LAYOUTS,
  codex: CODEX_LAYOUTS,
  controls: CONTROLS_LAYOUTS,
};

/** 已实现的基础件：按钮由 PlayerButton 统一渲染所有名牌外形与纹样包端饰（A5） */
const RENDERED_PARTS = {
  button: (ornament?: string) => playerSlotValues("button", ornament),
  badge: (ornament?: string) => playerSlotValues("badge", ornament),
  // B1：PlayerPanel 画全部四种底板
  panel: () => [...RENDERED_PANELS],
};

/** 纹样包里所有追加的名牌与角标都要检查（就绪是按纹样包算的） */
const ORNAMENTS = [undefined, ...listOrnaments().map((p) => p.id)];

describe("版式注册表与就绪闸门一致（ADR-061 补充七）", () => {
  it("检查覆盖了全部文化纹样包", () => {
    expect(ORNAMENTS.length).toBeGreaterThanOrEqual(9);
  });

  it("每个页面槽位都注册了现状版式（取值未实现时回落到它）", () => {
    for (const [slot, registry] of Object.entries(PAGE_REGISTRIES)) {
      expect(registry[BASE_PLAYER_KIT[slot as PlayerSlot]], slot).toBeDefined();
    }
  });

  it("就绪的取值都有组件：否则发布包会冻结一个渲染不出来的版式", () => {
    for (const [slot, registry] of Object.entries(PAGE_REGISTRIES)) {
      for (const ornament of ORNAMENTS) {
        for (const value of readyPlayerValues(slot as PlayerSlot, ornament)) expect(registry[value], `${slot}:${value}`).toBeDefined();
      }
    }
  });

  it("注册表里只有规划过的取值", () => {
    for (const [slot, registry] of Object.entries(PAGE_REGISTRIES)) {
      for (const value of Object.keys(registry)) expect(PLAYER_SLOT_BASE[slot as PlayerSlot] as readonly string[], slot).toContain(value);
    }
  });

  it("没有注册表的槽位（基础件）：只有渲染好的取值就绪——按钮（PlayerButton）、新内容角标（NewBadge）与面板底板（PlayerPanel）已整类实现", () => {
    for (const slot of PLAYER_SLOTS.filter((s) => !(s in PAGE_REGISTRIES))) {
      for (const ornament of ORNAMENTS) {
        const expected = slot in RENDERED_PARTS ? RENDERED_PARTS[slot as keyof typeof RENDERED_PARTS](ornament) : [BASE_PLAYER_KIT[slot]];
        expect(readyPlayerValues(slot, ornament), `${slot} ${ornament ?? ""}`).toEqual(expected);
      }
    }
  });
});
