import { describe, expect, it } from "vitest";
import { CULTURE_PACKS } from "./packs";
import { definePack, registerOrnament } from "./ornaments";
import { PRESETS } from "./presets";
import { BASE_PLAYER_KIT, DEFAULT_THEME, PLAYER_SLOT_BASE, PLAYER_SLOTS, ThemeSpecSchema, normalizeTheme, playerSlotValues, type ThemeSpec } from "./schema";
import { resolvePlayerSkin } from "./skin";

/** 测试用纹样包：追加一个名牌和一个角标，并声明部分套装 */
const testPack = definePack({
  id: "test-kit",
  version: 3,
  name: "套装测试",
  plaques: { "test-plate": { label: "测试名牌", base: "capsule" } },
  badges: { "test-plum": { label: "测试梅花", shapes: [{ d: "M0,-5L5,0L0,5L-5,0Z", fill: "accent" }] } },
  kit: { title: "menu", subtitle: "caption", button: "test-plate", badge: "test-plum" },
  note: "测试",
  sources: ["测试"],
});
registerOrnament(testPack);

const withPack = (extra: Partial<ThemeSpec> = {}): ThemeSpec => normalizeTheme({ ...DEFAULT_THEME, source: "custom", ornament: "test-kit", ...extra });

describe("播放器槽位", () => {
  it("现状套装取每个槽位基础值的第一个，且都合法", () => {
    expect(BASE_PLAYER_KIT).toEqual({
      title: "panel",
      subtitle: "box",
      choices: "card",
      button: "rounded",
      panel: "glass",
      badge: "dot",
      codex: "sidebar",
      ending: "classic",
      recap: "classic",
      gallery: "classic",
      select: "classic",
      settings: "classic",
    });
    for (const slot of PLAYER_SLOTS) expect(PLAYER_SLOT_BASE[slot]).toContain(BASE_PLAYER_KIT[slot]);
  });

  it("button 复用名牌取值；纹样包追加的名牌与角标只在选用该包时合法", () => {
    expect(playerSlotValues("button")).toEqual(expect.arrayContaining(["rounded", "capsule", "seal"]));
    expect(playerSlotValues("button")).not.toContain("test-plate");
    expect(playerSlotValues("button", "test-kit")).toContain("test-plate");
    expect(playerSlotValues("badge", "test-kit")).toEqual(["dot", "test-plum"]);
    expect(playerSlotValues("title", "test-kit")).toEqual(["panel", "menu", "poster"]);
  });
});

describe("normalizeTheme：播放器覆盖项", () => {
  it("保留已知槽位的合法取值，丢弃未知槽位、非法值与非字符串", () => {
    const theme = normalizeTheme({ ...DEFAULT_THEME, player: { title: "poster", choices: "nope", weird: "x", subtitle: 3 } });
    expect(theme.player).toEqual({ title: "poster" });
  });

  it("没有覆盖项或全部非法时不写 player 字段（老主题原样）", () => {
    expect(normalizeTheme(DEFAULT_THEME)).not.toHaveProperty("player");
    expect(normalizeTheme({ ...DEFAULT_THEME, player: { title: "nope" } })).not.toHaveProperty("player");
    expect(normalizeTheme({ ...DEFAULT_THEME, player: "menu" })).not.toHaveProperty("player");
  });

  it("纹样包追加值随纹样包：去掉纹样包后收回", () => {
    expect(withPack({ player: { button: "test-plate", badge: "test-plum" } }).player).toEqual({ button: "test-plate", badge: "test-plum" });
    expect(normalizeTheme({ ...DEFAULT_THEME, player: { button: "test-plate", badge: "test-plum" } })).not.toHaveProperty("player");
  });

  it("严格 schema：合法覆盖项通过，未知取值与未知槽位被拒", () => {
    expect(ThemeSpecSchema.safeParse(withPack({ player: { title: "menu", button: "test-plate" } })).success).toBe(true);
    expect(ThemeSpecSchema.safeParse({ ...DEFAULT_THEME, player: { title: "nope" } }).success).toBe(false);
    expect(ThemeSpecSchema.safeParse({ ...DEFAULT_THEME, player: { button: "test-plate" } }).success).toBe(false);
    expect(ThemeSpecSchema.safeParse({ ...DEFAULT_THEME, player: { weird: "x" } }).success).toBe(false);
  });

  it("归一化是幂等的", () => {
    const once = withPack({ player: { title: "poster", badge: "test-plum" } });
    expect(normalizeTheme(once)).toEqual(once);
  });
});

describe("resolvePlayerSkin", () => {
  it("没有主题：现状套装，不带纹样包", () => {
    expect(resolvePlayerSkin(null)).toEqual({ kit: BASE_PLAYER_KIT });
    expect(resolvePlayerSkin(undefined)).toEqual({ kit: BASE_PLAYER_KIT });
  });

  it("基础预设与没声明套装的文化预设：等于现状（改版前外观不变）", () => {
    for (const preset of PRESETS) {
      const pack = CULTURE_PACKS.find((p) => p.id === preset.theme.ornament);
      if (pack?.kit) continue;
      expect(resolvePlayerSkin(normalizeTheme(preset.theme)).kit, preset.id).toEqual(BASE_PLAYER_KIT);
    }
  });

  it("纹样包套装覆盖现状，主题覆盖项再覆盖套装；记录纹样包与版本", () => {
    const skin = resolvePlayerSkin(withPack({ player: { title: "poster", choices: "grid" } }));
    expect(skin.pack).toEqual({ id: "test-kit", version: 3 });
    expect(skin.kit).toEqual({ ...BASE_PLAYER_KIT, title: "poster", subtitle: "caption", choices: "grid", button: "test-plate", badge: "test-plum" });
  });

  it("非法取值落到下一层，不报错", () => {
    const raw = { ...withPack(), player: { title: "nope", panel: "scroll" } } as ThemeSpec;
    expect(resolvePlayerSkin(raw).kit).toMatchObject({ title: "menu", panel: "scroll" });
  });
});

describe("文化纹样包的套装", () => {
  it("声明的套装只用合法取值", () => {
    for (const pack of CULTURE_PACKS) {
      for (const [slot, value] of Object.entries(pack.kit ?? {})) {
        expect(PLAYER_SLOTS, pack.id).toContain(slot);
        expect(playerSlotValues(slot as (typeof PLAYER_SLOTS)[number], pack.id), `${pack.id}.${slot}`).toContain(value);
      }
    }
  });

  it("都有图形版本号", () => {
    for (const pack of CULTURE_PACKS) expect(pack.version, pack.id).toBeGreaterThanOrEqual(1);
  });
});
