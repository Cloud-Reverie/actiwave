import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CULTURE_PACKS, CULTURE_PRESETS } from "./packs";
import { ORNAMENT_PAINTS, PLAYER_WEBFONTS, STAGE_LAYER_SETS, getOrnament, ornamentLabel, packAssetFiles, type Glyph } from "./ornaments";
import { PLAQUES, playerSlotValues, readyPlayerValues, type PlayerSlot } from "./schema";
import { PRESETS } from "./presets";
import { ThemeSpecSchema, normalizeTheme } from "./schema";
import { resolveTheme } from "./derive";
import { contrast, mix, toOklch } from "./color";
import { derivePlayerTokens } from "./player";

const glyphsOf = (pack: (typeof CULTURE_PACKS)[number]): [string, Glyph][] => [
  ...(pack.corner ? [["corner", pack.corner] as [string, Glyph]] : []),
  ...(pack.crest ? [["crest", pack.crest] as [string, Glyph]] : []),
  ...(pack.trackMark ? [["trackMark", pack.trackMark] as [string, Glyph]] : []),
  ...Object.entries(pack.plaques ?? {}).flatMap(([k, v]) => (v.cap ? [[`plaque:${k}`, v.cap] as [string, Glyph]] : [])),
  ...Object.entries(pack.endings ?? {}).map(([k, v]) => [`ending:${k}`, v] as [string, Glyph]),
  ...Object.entries(pack.markers ?? {}).map(([k, v]) => [`marker:${k}`, v] as [string, Glyph]),
  ...Object.entries(pack.textures ?? {}).flatMap(([k, v]) => [
    ...(v.tile ? [[`texture:${k}:tile`, v.tile] as [string, Glyph]] : []),
    ...(v.scene ? [[`texture:${k}:scene`, v.scene] as [string, Glyph]] : []),
  ]),
  ...Object.entries(pack.badges ?? {}).map(([k, v]) => [`badge:${k}`, v] as [string, Glyph]),
  ...Object.entries(pack.player ?? {}).flatMap(([k, v]): [string, Glyph][] =>
    // 位图素材（全景、铭牌、入口图标）不是图形
    k === "backdrop" || k === "plate" || k === "menuIcons" || k === "roundButton" || k === "progress" || k === "panelFrame" || k === "seal" || k === "portraitFrame" || k === "slider" || k === "chip" || k === "tab" || k === "controlIcons" || k === "chart"
      ? []
      : k === "scenery"
      ? Object.entries(v as Record<string, unknown>).flatMap(([part, g]): [string, Glyph][] =>
          part === "decor"
            ? (g as { id: string; glyph: Glyph }[]).map((d) => [`player:scenery:decor:${d.id}`, d.glyph])
            : part === "minorWindow"
            ? []
            : [[`player:scenery:${part}`, g as Glyph]],
        )
      : [[`player:${k}`, k === "ambient" ? (v as { glyph: Glyph }).glyph : (v as Glyph)]],
  ),
  ...Object.entries(pack.stage ?? {}).flatMap(([k, v]): [string, Glyph][] => (k === "light" ? [] : [[`stage:${k}`, v as Glyph]])),
];

/** 底色类语义色：只靠它们画出的图形在同色底上看不见 */
const GROUND_PAINTS = new Set<string>(["stage-bg", "frame-mat", "plaque-bg"]);

describe("首批文化纹样包", () => {
  it("10 套已注册，id 与追加取值不重复", () => {
    expect(CULTURE_PACKS.map((p) => p.name)).toEqual(["唐·宫阙", "浮世绘", "古埃及", "哥特彩窗", "蒸汽朋克", "大航海", "未来科技", "装饰艺术", "深海", "鹦鹉螺"]);
    for (const p of CULTURE_PACKS) expect(getOrnament(p.id)).toBe(p);
    const adds = CULTURE_PACKS.flatMap((p) => Object.values(p.adds).flat());
    expect(new Set(adds).size).toBe(adds.length);
  });

  it("每套有文化小注与资料来源；名牌基础外形合法；追加值都有显示名", () => {
    for (const p of CULTURE_PACKS) {
      expect(p.note.length, p.id).toBeGreaterThan(40);
      expect(p.sources.length, p.id).toBeGreaterThan(0);
      for (const [k, v] of Object.entries(p.plaques ?? {})) expect(PLAQUES as readonly string[], `${p.id} ${k}`).toContain(v.base);
      for (const [slot, values] of Object.entries(p.adds)) {
        for (const value of values ?? []) expect(ornamentLabel(p, slot as never, value), `${p.id} ${value}`).toBeTruthy();
      }
    }
  });

  it("图形只用路径命令与语义色", () => {
    for (const p of CULTURE_PACKS) {
      for (const [where, glyph] of glyphsOf(p)) {
        expect(glyph.shapes.length, `${p.id} ${where}`).toBeGreaterThan(0);
        for (const s of glyph.shapes) {
          expect(s.d, `${p.id} ${where}`).toMatch(/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/);
          expect(s.d).not.toMatch(/NaN|Infinity/);
          expect(s.fill ?? s.stroke, `${p.id} ${where} 没有颜色`).toBeTruthy();
          for (const paint of [s.fill, s.stroke]) if (paint) expect(ORNAMENT_PAINTS as readonly string[]).toContain(paint);
        }
      }
    }
  });

  it("每个图形至少有一处前景语义色，亮色与暗色主题下都看得见（颜色随主题推导，不写死色值）", () => {
    for (const p of CULTURE_PACKS) {
      for (const [where, glyph] of glyphsOf(p)) {
        // 背景纹理、主题背景（ADR-068）与结局页背景纹本来就是淡淡一层，只要求用前景色
        const faint = where.startsWith("texture:") || where.startsWith("stage:") || where === "player:endingMotif" || where === "player:ambient" || where.startsWith("player:scenery:decor:");
        const visible = glyph.shapes.some(
          (s) => [s.fill, s.stroke].some((paint) => paint && !GROUND_PAINTS.has(paint)) && (faint || (s.opacity ?? 1) >= 0.5),
        );
        expect(visible, `${p.id} ${where}`).toBe(true);
      }
    }
  });

  it("唐·宫阙：播放器图形与套装（设计稿「主菜单」「游戏内」「结局页」所需）", () => {
    const tang = CULTURE_PACKS.find((p) => p.id === "tang-palace")!;
    expect(tang.plaques?.["tang-cloud"]?.cap, "按钮端饰复用名牌端饰").toBeDefined();
    expect(tang.corner && tang.crest, "面板角花与上沿中饰复用画框部件").toBeTruthy();
    expect(tang.endings?.["tang-baoxiang"]).toBeDefined();
    expect(tang.adds.badge).toEqual(["tang-plum"]);
    expect(Object.keys(tang.player ?? {}).sort()).toEqual(["ambient", "backdrop", "endingMotif", "rod", "rodCap", "scenery"]);
    expect(tang.kit).toEqual({ title: "menu", subtitle: "caption", choices: "row", button: "tang-cloud", panel: "scroll", badge: "tang-plum", codex: "book", ending: "seal", recap: "scroll" });
    expect({ badges: tang.badges, player: tang.player }).toMatchSnapshot();
    // 正文字体（A3b）：声明的字体必须登记在 PLAYER_WEBFONTS
    expect(tang.playerFont).toBe("wenkai");
    for (const p of CULTURE_PACKS) if (p.playerFont) expect(PLAYER_WEBFONTS[p.playerFont], p.id).toBeTruthy();
  });

  it("蒸汽朋克、未来科技：播放器图形、回廊造型与套装（B4）", () => {
    for (const id of ["steampunk", "future-tech"]) {
      const pack = CULTURE_PACKS.find((p) => p.id === id)!;
      expect(Object.keys(pack.player ?? {}).sort(), id).toEqual(["ambient", "backdrop", "endingMotif", "scenery"]);
      const sc = pack.player!.scenery!;
      expect(sc.ending?.window.w, `${id} 结局嵌首帧`).toBeGreaterThan(0);
      expect(sc.decor?.some((d) => d.layer === "sky") && sc.decor?.some((d) => d.layer === "ground"), `${id} 天空与地面点缀都有`).toBe(true);
      // 套装每个取值都合法且已实现：选了这个包的作品发布时不会被就绪闸门筛掉
      for (const [slot, value] of Object.entries(pack.kit ?? {})) {
        expect(playerSlotValues(slot as PlayerSlot, id), `${id} ${slot}`).toContain(value);
        expect(readyPlayerValues(slot as PlayerSlot, id), `${id} ${slot}`).toContain(value);
      }
      expect(PLAYER_WEBFONTS[pack.playerFont!]?.license, `${id} 字体`).toBeTruthy();
      expect({ badges: pack.badges, player: pack.player, kit: pack.kit }).toMatchSnapshot(id);
    }
  });

  it("有回廊造型的 4 套：关键幕、过场幕、结局的门窗在回廊里都看得清（ADR-061 补充，2026-12-02）", () => {
    const withScenery = CULTURE_PACKS.filter((p) => p.player?.scenery);
    // 鹦鹉螺沿用深海的回廊造型（同一艘潜艇，ADR-072）
    expect(withScenery.map((p) => p.id).sort()).toEqual(["deepsea", "future-tech", "nautilus", "steampunk", "tang-palace"]);
    for (const p of withScenery) {
      const sc = p.player!.scenery!;
      // 关键幕按 0.62 缩放后约 119 宽、16:9；过场幕的小窗嵌首帧；结局按 0.5 缩放后约 80 宽
      expect(sc.key.window.w * 0.62, p.id).toBeGreaterThanOrEqual(115);
      expect(sc.key.window.w / sc.key.window.h, p.id).toBeCloseTo(16 / 9, 1);
      expect(sc.minorWindow?.w, p.id).toBeGreaterThanOrEqual(76);
      expect(sc.ending!.window.w * 0.5, p.id).toBeGreaterThanOrEqual(76);
      // 鹦鹉螺是这之后的新包，没有发布过旧图形
      if (p.id !== "nautilus") expect(p.version, `${p.id} 改了已发布过的图形要升版本`).toBe(3);
    }
  });

  it("深海（ADR-067）：套装每个取值都合法且已实现，结局章给平台的播放三角留了章心", () => {
    const pack = CULTURE_PACKS.find((p) => p.id === "deepsea")!;
    expect(Object.keys(pack.kit ?? {}).sort()).toEqual(["badge", "button", "choices", "codex", "controls", "ending", "panel", "subtitle", "title"]);
    for (const [slot, value] of Object.entries(pack.kit ?? {})) {
      expect(playerSlotValues(slot as PlayerSlot, "deepsea"), slot).toContain(value);
      expect(readyPlayerValues(slot as PlayerSlot, "deepsea"), slot).toContain(value);
    }
    expect(pack.kit!.controls).toBe("strip");
    // 克制：没有上沿中饰；回廊造型是矢量的，全景底图还没做（回廊背景仍是封面虚化）
    expect(pack.crest).toBeUndefined();
    expect(Object.keys(pack.player ?? {}).sort()).toEqual(["ambient", "endingMotif", "scenery"]);
    const sc = pack.player!.scenery!;
    // 回廊里首帧要看得清：观察窗按 0.62 缩放后约 119 宽、16:9；过场幕的舷窗嵌首帧（圆窗）；舱门窗按 0.5 缩放后约 80 宽
    expect(sc.key.window.w * 0.62).toBeGreaterThanOrEqual(115);
    expect(sc.key.window.w / sc.key.window.h).toBeCloseTo(16 / 9, 1);
    expect(sc.minorWindow).toMatchObject({ round: true });
    expect(sc.minorWindow!.w).toBeGreaterThanOrEqual(76);
    expect(sc.ending!.window.w * 0.5).toBeGreaterThanOrEqual(76);
    expect(sc.decor?.some((d) => d.layer === "sky") && sc.decor?.some((d) => d.layer === "ground")).toBe(true);
    // 暖色只给亮着的灯：没走过的舱灯里没有 accent
    expect(sc.minorDark.shapes.some((s) => s.fill === "accent" || s.stroke === "accent")).toBe(false);
    expect(sc.minorLit.shapes.some((s) => s.fill === "accent")).toBe(true);
    expect(pack.endings!["sea-lamp"]!.core).toBe(11);
    // 只有一种暖色：预设的主色与强调色同一色相（黄铜与灯焰），出口色是冷色
    const { palette } = PRESETS.find((p) => p.id === "deepsea")!.theme;
    const hue = (hex: string) => toOklch(hex).h;
    expect(Math.abs(hue(palette.primary) - hue(palette.accent))).toBeLessThan(15);
    expect(Math.abs(hue(palette.exit) - hue(palette.accent))).toBeGreaterThan(90);
    expect({ badges: pack.badges, player: pack.player, kit: pack.kit }).toMatchSnapshot("deepsea");
  });

  it("主题背景（ADR-068）：远景、边饰、四角、底纹与光压在文字下面，正文对底仍 ≥ 4.5:1", () => {
    const withStage = CULTURE_PRESETS.filter((c) => c.pack.stage);
    expect(withStage).toHaveLength(10);
    for (const c of withStage) {
      const theme = PRESETS.find((p) => p.id === c.id)!.theme;
      const vars = resolveTheme(theme).scroll as unknown as Record<string, string>;
      const color = (paint: string) => vars[`--sc-${paint}`]!;
      const bg = color("stage-bg");
      const inks = [color("ink"), derivePlayerTokens(theme).ink];
      const stage = c.pack.stage!;
      const texture = c.pack.textures?.[theme.backdrop.texture];
      const shapes = [stage.far, stage.edge, stage.corner, texture?.tile, texture?.scene].flatMap((g) => g?.shapes ?? []);
      expect(shapes.length, c.id).toBeGreaterThan(0);
      for (const sh of shapes)
        for (const paint of [sh.fill, sh.stroke])
          if (paint) for (const ink of inks) expect(contrast(ink, mix(bg, color(paint), sh.opacity ?? 1)), `${c.id} ${paint} ${sh.d.slice(0, 24)}`).toBeGreaterThanOrEqual(4.5);
      if (stage.light) for (const ink of inks) expect(contrast(ink, mix(bg, color(stage.light.paint), stage.light.strength)), `${c.id} light`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("10 套都有主题背景：远景、光、边饰、四角齐全，图形版本至少 2；有全景位图的包，当前版本目录里有图", () => {
    for (const p of CULTURE_PACKS) {
      expect(Object.keys(p.stage ?? {}).sort(), p.id).toEqual(["corner", "edge", "far", "light"]);
      expect(p.version, p.id).toBeGreaterThanOrEqual(2);
      // 边饰带贴边不压字：整条不超过 12 像素
      expect(p.stage!.edge!.h, p.id).toBeLessThanOrEqual(12);
      for (const rel of packAssetFiles(p)) expect(existsSync(fileURLToPath(new URL(`../assets/${p.id}/${p.version}/${rel}`, import.meta.url))), `${p.id} ${rel}`).toBe(true);
    }
    // 浮动复用氛围粒子：浮世绘、哥特彩窗、装饰艺术这次补上；古埃及、大航海是静的壁画与海图，不加
    const still = CULTURE_PACKS.filter((p) => !p.player?.ambient).map((p) => p.id);
    expect(still.sort()).toEqual(["egypt", "voyage"]);
  });

  it("深海的主题背景：光是冷色（暖黄只给亮着的灯），预设底纹是海雪；图形版本 3（回廊舷窗）", () => {
    const pack = CULTURE_PACKS.find((p) => p.id === "deepsea")!;
    expect(pack.version).toBe(3);
    expect(pack.stage?.light?.paint).toBe("exit");
    expect(Object.keys(pack.stage ?? {}).sort()).toEqual(["corner", "edge", "far", "light"]);
    expect(PRESETS.find((p) => p.id === "deepsea")!.theme.backdrop.texture).toBe("sea-snow");
    expect(STAGE_LAYER_SETS.canvas).not.toContain("float");
    expect(STAGE_LAYER_SETS.gallery).not.toContain("corner");
  });

  it("鹦鹉螺（ADR-072）：套装每个取值都合法且已实现；铭牌菜单与内凹角铭框；结局章给播放三角留了章心；主按钮海青、线旧金", () => {
    const pack = CULTURE_PACKS.find((p) => p.id === "nautilus")!;
    expect(Object.keys(pack.kit ?? {}).sort()).toEqual(["badge", "button", "choices", "codex", "controls", "ending", "panel", "subtitle", "title"]);
    for (const [slot, value] of Object.entries(pack.kit ?? {})) {
      expect(playerSlotValues(slot as PlayerSlot, "nautilus"), slot).toContain(value);
      expect(readyPlayerValues(slot as PlayerSlot, "nautilus"), slot).toContain(value);
    }
    expect(pack.kit!.title).toBe("framed");
    expect(pack.plaques!["nautilus-plate"]!.base).toBe("notched");
    expect(pack.endings!["nautilus-porthole"]!.core).toBe(11);
    // 海青主按钮上的字、旧金强调字对面板都 ≥ 4.5:1（推导保证，这里核对设计稿取色没被推导改得面目全非）
    const theme = PRESETS.find((p) => p.id === "nautilus")!.theme;
    const t = derivePlayerTokens(theme);
    expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(toOklch(t.accent).h - toOklch(theme.palette.accent).h)).toBeLessThan(10);
    expect(Math.abs(toOklch(t.hl).h - toOklch(theme.palette.primary).h)).toBeLessThan(10);
    expect(theme.backdrop.texture).toBe("nautilus-motes");
    // 位图铭牌（ADR-072 补充）：给的是本包自己的名牌；切片左右含端饰、上下之和不超过整高；素材都在当前版本目录里
    const plate = pack.player!.plate!;
    expect(plate.plaque).toBe("nautilus-plate");
    const [top, right, bottom, left] = plate.slice;
    expect(top + bottom).toBeLessThan(plate.size[1]);
    expect(left + right).toBeLessThan(plate.size[0]);
    expect(packAssetFiles(pack)).toHaveLength(33);
    expect(new Set(packAssetFiles(pack)).size).toBe(33);
    const g = pack.player!.progress!;
    expect(g.cap * 2).toBeLessThan(g.trackSize[0]);
    expect(pack.player!.panelFrame!.slice * 2).toBeLessThan(pack.player!.panelFrame!.size);
    const [ox, oy, ow, oh] = pack.player!.portraitFrame!.opening;
    expect(ox + ow).toBeLessThanOrEqual(pack.player!.portraitFrame!.size[0]);
    expect(oy + oh).toBeLessThanOrEqual(pack.player!.portraitFrame!.size[1]);
    for (const strip of [pack.player!.chip!, pack.player!.tab!]) {
      expect(strip.slice[1] + strip.slice[3]).toBeLessThan(strip.size[0]);
      expect(strip.slice[0] + strip.slice[2]).toBeLessThanOrEqual(strip.size[1]);
    }
    const pr = plate.primary!;
    expect(pr.slice[0] + pr.slice[2]).toBeLessThan(pr.size[1]);
    expect(pr.slice[1] + pr.slice[3]).toBeLessThan(pr.size[0]);
  });

  it("文化预设：严格 schema 通过、归一化不变、主色无需避让错误红", () => {
    const culture = PRESETS.filter((p) => p.group === "culture");
    expect(culture).toHaveLength(10);
    for (const { theme } of culture) {
      expect(ThemeSpecSchema.safeParse(theme).success, theme.name).toBe(true);
      expect(normalizeTheme(theme)).toEqual(theme);
      expect(resolveTheme(theme).corrections.filter((c) => c.reason === "danger-hue"), theme.name).toEqual([]);
    }
  });
});
