import { describe, expect, it } from "vitest";
import { CULTURE_PACKS } from "./packs";
import { ORNAMENT_PAINTS, getOrnament, ornamentLabel, type Glyph } from "./ornaments";
import { PLAQUES } from "./schema";
import { PRESETS } from "./presets";
import { ThemeSpecSchema, normalizeTheme } from "./schema";
import { resolveTheme } from "./derive";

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
];

describe("首批文化纹样包", () => {
  it("8 套已注册，id 与追加取值不重复", () => {
    expect(CULTURE_PACKS.map((p) => p.name)).toEqual(["唐·宫阙", "浮世绘", "古埃及", "哥特彩窗", "蒸汽朋克", "大航海", "未来科技", "装饰艺术"]);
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

  it("文化预设：严格 schema 通过、归一化不变、主色无需避让错误红", () => {
    const culture = PRESETS.filter((p) => p.group === "culture");
    expect(culture).toHaveLength(8);
    for (const { theme } of culture) {
      expect(ThemeSpecSchema.safeParse(theme).success, theme.name).toBe(true);
      expect(normalizeTheme(theme)).toEqual(theme);
      expect(resolveTheme(theme).corrections.filter((c) => c.reason === "danger-hue"), theme.name).toEqual([]);
    }
  });
});
