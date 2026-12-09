import { describe, expect, it } from "vitest";
import { tangPack } from "./packs/tang";
import { getOrnament, listOrnaments } from "./ornaments";
import { getPreset } from "./presets";
import { BASE_PLAYER_KIT, DEFAULT_THEME, markPlayerReady, normalizeTheme, resetPlayerReady, type ThemeSpec } from "./schema";
import { adoptFrozenSkin, freezePlayerSkin, isFrozenOrnamentPack } from "./frozen";
import { resolvePlayerSkin } from "./skin";

const tang = (): ThemeSpec => normalizeTheme(getPreset("tang")!.theme);
/** 模拟发布包存库再读出 */
const roundTrip = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("freezePlayerSkin（发布时）", () => {
  it("带纹样包：整套版式 + 纹样包完整图形快照，不含文化小注与来源", () => {
    const skin = freezePlayerSkin(tang());
    expect(skin.kit).toEqual(resolvePlayerSkin(tang()).kit);
    expect(skin.pack?.id).toBe("tang-palace");
    expect(skin.pack?.version).toBe(tangPack.version);
    expect(skin.pack).not.toHaveProperty("note");
    expect(skin.pack).not.toHaveProperty("sources");
    expect(skin.pack?.plaques).toEqual(tangPack.plaques);
    expect(roundTrip(skin)).toEqual(skin);
    expect(isFrozenOrnamentPack(skin.pack)).toBe(true);
  });

  it("就绪闸门：套装里还没实现的版式不写进发布包；实现后重新发布才写入，早先的快照不变", () => {
    expect(tangPack.kit, "唐·宫阙声明了套装").toBeDefined();
    resetPlayerReady(true);
    const before = roundTrip(freezePlayerSkin(tang()));
    expect(before.kit).toEqual(BASE_PLAYER_KIT);
    try {
      markPlayerReady("title", ["menu"]);
      expect(freezePlayerSkin(tang()).kit.title).toBe("menu");
      expect(adoptFrozenSkin(tang(), before).kit?.title).toBe("panel");
    } finally {
      resetPlayerReady();
    }
  });

  it("不带纹样包：只有版式", () => {
    expect(freezePlayerSkin(normalizeTheme({ ...DEFAULT_THEME, source: "custom" }))).toEqual({ kit: BASE_PLAYER_KIT });
  });
});

describe("adoptFrozenSkin（玩家端）", () => {
  it("快照登记为「id@版本」，主题改指向它；创作端的纹样包列表不出现快照", () => {
    const { theme, kit } = adoptFrozenSkin(tang(), roundTrip(freezePlayerSkin(tang())));
    expect(theme?.ornament).toBe(`tang-palace@${tangPack.version}`);
    expect(getOrnament(`tang-palace@${tangPack.version}`)?.plaques).toEqual(tangPack.plaques);
    expect(kit).toEqual(resolvePlayerSkin(tang()).kit);
    expect(listOrnaments().map((p) => p.id)).not.toContain(`tang-palace@${tangPack.version}`);
    expect(normalizeTheme(theme)).toEqual(theme);
  });

  it("纹样包升级（改图形、改套装、删掉作品用到的取值）后，已发布作品仍按发布时渲染", () => {
    const published = tang();
    const skin = roundTrip(freezePlayerSkin(published));
    const [plaqueId] = Object.keys(tangPack.plaques!);
    expect(published.plaque).toBe(plaqueId);
    const saved = { plaques: tangPack.plaques, adds: tangPack.adds, kit: tangPack.kit, corner: tangPack.corner };
    try {
      // 代码升级：名牌改名、角花换图、套装改版
      tangPack.plaques = { "tang-cloud-v2": tangPack.plaques![plaqueId!]! };
      tangPack.adds = { ...tangPack.adds, plaque: ["tang-cloud-v2"] };
      tangPack.corner = { shapes: [{ d: "M0,0L10,10", stroke: "primary" }] };
      tangPack.kit = { title: "poster" };
      markPlayerReady("title", ["poster"]);

      // 没有快照：作品的名牌取值失效、套装跟着变
      expect(normalizeTheme(published).plaque).not.toBe(plaqueId);
      expect(resolvePlayerSkin(published).kit.title).toBe("poster");

      // 有快照：一切照旧
      const { theme, kit } = adoptFrozenSkin(published, skin);
      expect(normalizeTheme(theme).plaque).toBe(plaqueId);
      expect(getOrnament(theme!.ornament)?.corner).toEqual(saved.corner);
      expect(skin.kit.title).not.toBe("poster");
      expect(kit?.title).toBe(skin.kit.title);
    } finally {
      Object.assign(tangPack, saved);
      resetPlayerReady();
    }
  });

  it("没有快照、快照不合格或对不上主题时忽略快照，按现行纹样包渲染", () => {
    const theme = tang();
    const skin = roundTrip(freezePlayerSkin(theme));
    expect(adoptFrozenSkin(theme, undefined)).toEqual({ theme });
    expect(adoptFrozenSkin(theme, { pack: skin.pack })).toEqual({ theme });
    expect(adoptFrozenSkin(theme, { ...skin, pack: { ...skin.pack, id: "ukiyoe" } })).toEqual({ theme });
    const dirty = roundTrip(skin);
    dirty.pack!.corner = { shapes: [{ d: "M0,0<script>", fill: "ink" }] };
    expect(adoptFrozenSkin(theme, dirty)).toEqual({ theme });
    expect(adoptFrozenSkin(undefined, skin)).toEqual({ theme: undefined });
  });

  it("版式快照里的非法值回落现状", () => {
    const theme = tang();
    const skin = { ...roundTrip(freezePlayerSkin(theme)), kit: { title: "nope", subtitle: "caption", weird: "x" } };
    expect(adoptFrozenSkin(theme, skin).kit).toEqual({ ...BASE_PLAYER_KIT, subtitle: "caption" });
  });

  it("没选纹样包的主题：只取版式，主题不变", () => {
    const theme = normalizeTheme({ ...DEFAULT_THEME, source: "custom", player: { choices: "row" } });
    try {
      markPlayerReady("choices", ["row"]);
      const adopted = adoptFrozenSkin(theme, roundTrip(freezePlayerSkin(theme)));
      expect(adopted.theme).toBe(theme);
      expect(adopted.kit?.choices).toBe("row");
    } finally {
      resetPlayerReady();
    }
  });
});

describe("plateOf / menuIconsOf（ADR-072 补充）", () => {
  it("只认合规地址，缺一张整组不要", async () => {
    const { plateOf, menuIconsOf } = await import("./frozen");
    expect(plateOf({ assets: { plate: { normal: "/f/a.webp", active: "https://x.test/b.webp" } } })).toEqual({ normal: "/f/a.webp", active: "https://x.test/b.webp" });
    expect(plateOf({ assets: { plate: { normal: "/f/a.webp" } } })).toBeUndefined();
    expect(plateOf({ assets: { plate: { normal: "/a", active: "/b", primary: "/c" } } })).toEqual({ normal: "/a", active: "/b", primary: "/c" });
    expect(plateOf({ assets: { plate: { normal: "/a", active: "/b", primary: "url(x)" } } })).toEqual({ normal: "/a", active: "/b" });
    expect(plateOf({ assets: { plate: { normal: "javascript:alert(1)", active: "/b" } } })).toBeUndefined();
    expect(menuIconsOf({ assets: { menuIcons: { gallery: "/a", codex: "/b", ending: "/c" } } })).toEqual({ gallery: "/a", codex: "/b", ending: "/c" });
    expect(menuIconsOf({ assets: { menuIcons: { gallery: "/a", codex: "/b", ending: "url(x)" } } })).toBeUndefined();
    expect(menuIconsOf(undefined)).toBeUndefined();
  });
});

describe("backdropOf（B2c）", () => {
  it("只认站内路径或 http(s)，缺一张或混入脚本都不用", async () => {
    const { backdropOf } = await import("./frozen");
    const ok = { landscape: "/api/files/packs/tang-palace/1/backdrop/landscape.webp", portrait: "/api/files/packs/tang-palace/1/backdrop/portrait.webp" };
    expect(backdropOf({ kit: {}, assets: { backdrop: ok } })).toEqual(ok);
    expect(backdropOf({ kit: {} })).toBeUndefined();
    expect(backdropOf({ assets: { backdrop: { landscape: ok.landscape } } })).toBeUndefined();
    expect(backdropOf({ assets: { backdrop: { ...ok, portrait: "javascript:alert(1)" } } })).toBeUndefined();
    expect(backdropOf({ assets: { backdrop: { ...ok, portrait: '/x") url(evil' } } })).toBeUndefined();
  });

  it("导出包里的地址也认：awpkg://（包内原样）与壳换成的 awpkg://localhost/…、http://awpkg.localhost/…", async () => {
    const { backdropOf } = await import("./frozen");
    for (const prefix of ["awpkg://", "awpkg://localhost/", "http://awpkg.localhost/"]) {
      const b = { landscape: `${prefix}packs%2Ftang-palace%2F1%2Fbackdrop%2Flandscape.webp`, portrait: `${prefix}packs%2Ftang-palace%2F1%2Fbackdrop%2Fportrait.webp` };
      expect(backdropOf({ assets: { backdrop: b } }), prefix).toEqual(b);
    }
  });
});

describe("galleryPanorama（ADR-063 C9）", () => {
  const pack = { assets: { backdrop: { landscape: "/pack/l.webp", portrait: "/pack/p.webp" } } };
  it("剧情线自己的画卷背景优先，其次纹样包全景", async () => {
    const { galleryPanorama } = await import("./frozen");
    expect(galleryPanorama({ landscape: "/line/l.webp", portrait: "/line/p.webp" }, pack, false)).toBe("/line/l.webp");
    expect(galleryPanorama({ landscape: "/line/l.webp", portrait: "/line/p.webp" }, pack, true)).toBe("/line/p.webp");
    expect(galleryPanorama(undefined, pack, false)).toBe("/pack/l.webp");
    expect(galleryPanorama(undefined, pack, true)).toBe("/pack/p.webp");
  });

  it("竖屏：本线没有竖版时先用纹样包竖版，再退到本线横版；都没有时 undefined（退回封面虚化）", async () => {
    const { galleryPanorama } = await import("./frozen");
    expect(galleryPanorama({ landscape: "/line/l.webp" }, pack, true)).toBe("/pack/p.webp");
    expect(galleryPanorama({ landscape: "/line/l.webp" }, undefined, true)).toBe("/line/l.webp");
    expect(galleryPanorama(undefined, undefined, false)).toBeUndefined();
  });

  it("地址规则同 backdropOf：混入脚本或括号的不用", async () => {
    const { galleryPanorama } = await import("./frozen");
    expect(galleryPanorama({ landscape: "javascript:alert(1)" }, pack, false)).toBe("/pack/l.webp");
    expect(galleryPanorama({ landscape: '/x") url(evil' }, undefined, false)).toBeUndefined();
  });
});
