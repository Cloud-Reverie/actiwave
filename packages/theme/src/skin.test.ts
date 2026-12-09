import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CULTURE_PACKS } from "./packs";
import { definePack, registerOrnament } from "./ornaments";
import { PRESETS, getPreset } from "./presets";
import { BASE_PLAYER_KIT, DEFAULT_THEME, PLAYER_SLOT_BASE, PLAYER_SLOTS, ThemeSpecSchema, markPlayerReady, normalizeTheme, playerSlotValues, readyPlayerValues, resetPlayerReady, type ThemeSpec } from "./schema";
import { defaultPlayerKit, ownTheme, resolvePlayerSkin, themeIdFrom } from "./skin";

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

/** 解析逻辑的用例需要非现状取值：临时登记为已实现（就绪闸门本身另有用例） */
const markAllReady = () => {
  for (const slot of PLAYER_SLOTS) markPlayerReady(slot, [...PLAYER_SLOT_BASE[slot], "pack"]);
};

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
      controls: "buttons",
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
    expect(playerSlotValues("title", "test-kit")).toEqual(["panel", "menu", "poster", "framed"]);
  });
});

describe("normalizeTheme：播放器版式与自有主题字段", () => {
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

  it("自有主题 id 只收约定字符；basedOn 只属于自有主题", () => {
    expect(normalizeTheme({ ...DEFAULT_THEME, source: "custom", id: "t_0123abcd" }).id).toBe("t_0123abcd");
    expect(normalizeTheme({ ...DEFAULT_THEME, source: "custom", id: "bad id<>" })).not.toHaveProperty("id");
    expect(normalizeTheme({ ...DEFAULT_THEME, source: "custom", basedOn: "ink" }).basedOn).toBe("ink");
    expect(normalizeTheme({ ...DEFAULT_THEME, source: "preset", basedOn: "ink" })).not.toHaveProperty("basedOn");
    expect(themeIdFrom("0123abcd-4567-89ef-0123-456789abcdef")).toBe("t_0123abcd456789ef");
  });
});

describe("就绪闸门：只有已实现的版式参与解析与复制", () => {
  beforeEach(() => resetPlayerReady(true));
  afterAll(() => resetPlayerReady());

  it("默认就绪表：每个槽位的现状取值都在，就绪值都是合法值", () => {
    resetPlayerReady();
    for (const slot of PLAYER_SLOTS) {
      expect(readyPlayerValues(slot, "test-kit"), slot).toContain(BASE_PLAYER_KIT[slot]);
      for (const v of readyPlayerValues(slot, "test-kit")) expect(playerSlotValues(slot, "test-kit")).toContain(v);
    }
  });

  it("只留现状时，纹样包追加值也不就绪", () => {
    for (const slot of PLAYER_SLOTS) expect(readyPlayerValues(slot, "test-kit"), slot).toEqual([BASE_PLAYER_KIT[slot]]);
  });

  it("纹样包套装与主题覆盖里没实现的取值不参与解析；复制进自有主题的是声明的套装（设计意图）", () => {
    const theme = withPack({ player: { title: "poster", choices: "grid" } });
    expect(resolvePlayerSkin(theme).kit).toEqual(BASE_PLAYER_KIT);
    const owned = ownTheme(theme, "t_gate");
    expect(owned.player).toEqual({ ...BASE_PLAYER_KIT, title: "poster", subtitle: "caption", choices: "grid", button: "test-plate", badge: "test-plum" });
    expect(resolvePlayerSkin(owned).kit).toEqual(BASE_PLAYER_KIT);
  });

  it("合法但未实现的取值仍可保存（schema 与归一化只看合法性），实现后才生效", () => {
    const theme = withPack({ player: { title: "poster" } });
    expect(theme.player).toEqual({ title: "poster" });
    try {
      markPlayerReady("title", ["poster"]);
      expect(resolvePlayerSkin(theme).kit.title).toBe("poster");
      expect(resolvePlayerSkin(theme).kit.subtitle).toBe("box");
      markPlayerReady("button", ["pack"]);
      expect(readyPlayerValues("button", "test-kit")).toEqual(["rounded", "test-plate"]);
    } finally {
      resetPlayerReady(true);
    }
  });
});

describe("resolvePlayerSkin", () => {
  beforeAll(markAllReady);
  afterAll(() => resetPlayerReady());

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

  it("纹样包套装覆盖现状，主题自己的 player 再覆盖套装；记录纹样包与版本", () => {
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

describe("ownTheme：变成作品自己的一份", () => {
  beforeAll(markAllReady);
  afterAll(() => resetPlayerReady());
  const ref: ThemeSpec = { ...withPack(), source: "preset", preset: "test-ref", name: "引用测试" };

  it("从预设复制：换成自有来源、记下 basedOn、写入完整套装与新 id", () => {
    const owned = ownTheme(ref, "t_aaaa");
    expect(owned.source).toBe("custom");
    expect(owned.basedOn).toBe("test-ref");
    expect(owned).not.toHaveProperty("preset");
    expect(owned.id).toBe("t_aaaa");
    expect(owned.player).toEqual(resolvePlayerSkin(ref).kit);
    expect(owned.ornament).toBe("test-kit");
    expect(ThemeSpecSchema.safeParse(owned).success).toBe(true);
  });

  it("引用跟随纹样包套装的更新；自有副本不跟随", () => {
    const owned = ownTheme(ref, "t_bbbb");
    const saved = testPack.kit;
    testPack.kit = { ...saved, title: "poster" };
    try {
      expect(resolvePlayerSkin(ref).kit.title).toBe("poster");
      expect(resolvePlayerSkin(owned).kit.title).toBe("menu");
    } finally {
      testPack.kit = saved;
    }
  });

  it("基础预设的套装只对引用状态生效；复制后留在副本里", () => {
    const ink = getPreset("ink")!;
    const reference = normalizeTheme(ink.theme);
    ink.kit = { subtitle: "caption" };
    try {
      expect(resolvePlayerSkin(reference).kit.subtitle).toBe("caption");
      const owned = ownTheme(reference, "t_cccc");
      expect(owned.basedOn).toBe("ink");
      expect(owned.player?.subtitle).toBe("caption");
      delete ink.kit;
      expect(resolvePlayerSkin(owned).kit.subtitle).toBe("caption");
      // 没有完整套装的旧自定义主题：不再吃预设套装
      const legacy = normalizeTheme({ ...ink.theme, source: "custom", basedOn: "ink" });
      expect(resolvePlayerSkin(legacy).kit.subtitle).toBe("box");
    } finally {
      delete ink.kit;
    }
  });

  it("已是自有主题（AI、我的预设）：保留来源与 basedOn，只换 id、补全套装", () => {
    const ai = normalizeTheme({ ...withPack(), source: "ai", basedOn: "ink", id: "t_old", player: { title: "poster" } });
    const owned = ownTheme(ai, "t_new");
    expect(owned.source).toBe("ai");
    expect(owned.basedOn).toBe("ink");
    expect(owned.id).toBe("t_new");
    expect(owned.player).toEqual({ ...resolvePlayerSkin(ai).kit, title: "poster" });
  });

  it("凌波预设没有自己的套装（选凌波等于没有主题，必须是经典播放器）", () => {
    expect(getPreset("lingbo")?.kit).toBeUndefined();
  });
});


describe("defaultPlayerKit：恢复默认版式", () => {
  it("自有主题改过的槽位回到纹样包与来源预设的套装", () => {
    const tang = getPreset("tang")!.theme;
    const owned = ownTheme(normalizeTheme(tang), "t_dflt");
    const edited = normalizeTheme({ ...owned, player: { ...owned.player, title: "poster", choices: "grid" } });
    const kit = defaultPlayerKit(edited);
    expect(kit.title).toBe(ownTheme(normalizeTheme(tang), "t_x").player!.title);
    expect(kit.choices).toBe(owned.player!.choices);
  });

  it("没有纹样包、没有来源预设时就是现状套装", () => {
    expect(defaultPlayerKit(normalizeTheme({ ...DEFAULT_THEME, player: { title: "poster" } }))).toEqual(BASE_PLAYER_KIT);
  });
});
