import { describe, expect, it } from "vitest";
import {
  contrast,
  DEFAULT_THEME,
  endingToneVars,
  ensureContrast,
  fromOklch,
  hueDistance,
  mix,
  normalizeTheme,
  ornamentIssue,
  PLATFORM_DANGER,
  PRESETS,
  registerOrnament,
  resolveTheme,
  ThemeSpecSchema,
  toOklch,
  avoidDanger,
  type ThemeSpec,
} from "./index";

/** OKLab 距离，用来判断「看起来一样」 */
function deltaE(a: string, b: string): number {
  const x = toOklch(a);
  const y = toOklch(b);
  const ax = x.c * Math.cos((x.h * Math.PI) / 180);
  const ay = x.c * Math.sin((x.h * Math.PI) / 180);
  const bx = y.c * Math.cos((y.h * Math.PI) / 180);
  const by = y.c * Math.sin((y.h * Math.PI) / 180);
  return Math.hypot(x.l - y.l, ax - bx, ay - by);
}

describe("color", () => {
  it("十六进制与 OKLCH 互转可还原", () => {
    for (const hex of ["#1765dc", "#08a8d4", "#ffffff", "#000000", "#b0322a", "#efcd85", "#3ee6ff"]) {
      expect(fromOklch(toOklch(hex))).toBe(hex);
    }
  });

  it("WCAG 对比度与已知值一致", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#1765dc", "#ffffff")).toBeCloseTo(5.34, 2);
    expect(contrast("#777777", "#777777")).toBe(1);
  });

  it("ensureContrast：不足时沿远离背景的方向调整亮度，色相不变", () => {
    const fixed = ensureContrast("#a7b8cd", "#ffffff");
    expect(contrast(fixed, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(toOklch(fixed).l).toBeLessThan(toOklch("#a7b8cd").l);
    expect(hueDistance(toOklch(fixed).h, toOklch("#a7b8cd").h)).toBeLessThan(3);
    const onDark = ensureContrast("#3b3f63", "#0b0c1c");
    expect(contrast(onDark, "#0b0c1c")).toBeGreaterThanOrEqual(4.5);
    expect(toOklch(onDark).l).toBeGreaterThan(toOklch("#3b3f63").l);
    expect(ensureContrast("#1765dc", "#ffffff")).toBe("#1765dc");
  });

  it("mix 与 CSS color-mix(in srgb) 一致", () => {
    expect(mix("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mix("#1765dc", "#ffffff", 0)).toBe("#1765dc");
  });
});

describe("normalizeTheme", () => {
  it("非对象输入回落为凌波", () => {
    for (const input of [null, undefined, 42, "theme", [], true]) {
      expect(normalizeTheme(input)).toEqual(DEFAULT_THEME);
    }
  });

  it("未知字段丢弃，非法枚举回落默认，数值夹到范围内", () => {
    const theme = normalizeTheme({
      name: "雨夜",
      mode: "sepia",
      frame: "hexagon",
      plaque: "seal",
      track: { style: "zigzag", meander: "yes" },
      backdrop: { cover: 3, blur: -4, wash: "0.5", texture: "rain" },
      palette: { bg: "#16202B", ink: "not-a-color", primary: "f2b768" },
      font: "comic",
      css: "body{display:none}",
      script: "<script>",
    });
    expect(theme).not.toHaveProperty("css");
    expect(theme).not.toHaveProperty("script");
    expect(theme.mode).toBe("light");
    expect(theme.frame).toBe("rounded");
    expect(theme.plaque).toBe("seal");
    expect(theme.track).toEqual({ style: "double", meander: true });
    expect(theme.backdrop).toEqual({ cover: 1, blur: 0, wash: 0.72, texture: "rain" });
    expect(theme.palette.bg).toBe("#16202b");
    expect(theme.palette.ink).toBe(DEFAULT_THEME.palette.ink);
    expect(theme.palette.primary).toBe("#f2b768");
    expect(theme.font).toBe("sans");
    expect(theme.source).toBe("custom");
    expect(ThemeSpecSchema.safeParse(theme).success).toBe(true);
  });

  it("文本字段去掉尖括号并截断", () => {
    const theme = normalizeTheme({ name: "<b>雨夜</b>".padEnd(80, "长"), note: "  " });
    expect(theme.name).not.toMatch(/[<>]/);
    expect(theme.name.length).toBe(40);
    expect(theme).not.toHaveProperty("note");
  });

  it("纹样包追加的取值只在选用该包时合法", () => {
    registerOrnament({
      id: "test-egypt",
      version: 1,
      name: "古埃及（测试）",
      adds: { ending: ["lotus"], plaque: ["cartouche-gold"] },
      note: "测试",
      sources: ["测试"],
    });
    const withPack = normalizeTheme({ ornament: "test-egypt", ending: "lotus", plaque: "cartouche-gold" });
    expect(withPack.ending).toBe("lotus");
    expect(withPack.plaque).toBe("cartouche-gold");
    expect(ThemeSpecSchema.safeParse(withPack).success).toBe(true);

    const withoutPack = normalizeTheme({ ending: "lotus", ornament: "missing-pack" });
    expect(withoutPack.ending).toBe("medallion");
    expect(withoutPack).not.toHaveProperty("ornament");
    expect(ThemeSpecSchema.safeParse({ ...withPack, ornament: undefined }).success).toBe(false);
  });

  it("ornamentIssue:未填或已注册无问题,未知 id 给出可用列表", () => {
    expect(ornamentIssue({})).toBeNull();
    expect(ornamentIssue({ ornament: "" })).toBeNull();
    expect(ornamentIssue({ ornament: "steampunk" })).toBeNull();
    const msg = ornamentIssue({ ornament: "steampunk-brass" });
    expect(msg).toContain("steampunk-brass");
    expect(msg).toContain("steampunk");
  });

  it("归一化是幂等的", () => {
    for (const { theme } of PRESETS) expect(normalizeTheme(theme)).toEqual(theme);
  });
});

describe("预设", () => {
  it("四套基础预设都通过严格 schema", () => {
    expect(PRESETS.filter((p) => p.group === "base").map((p) => p.id)).toEqual(["lingbo", "gilt", "ink", "neon"]);
    for (const { theme } of PRESETS) expect(ThemeSpecSchema.safeParse(theme).success).toBe(true);
  });
});

/** 规格 §4.2 / §6：文字对比 ≥ 4.5:1 */
function expectReadable(theme: ThemeSpec) {
  const { scroll, ambient } = resolveTheme(theme);
  const pairs: [string, string][] = [
    ["--sc-ink", "--sc-stage-bg"],
    ["--sc-ink-dim", "--sc-stage-bg"],
    ["--sc-label", "--sc-stage-bg"],
    ["--sc-label-idle", "--sc-stage-bg"],
    ["--sc-gate-ink", "--sc-stage-bg"],
    ["--sc-plaque-ink", "--sc-plaque-bg"],
    ["--sc-on-primary", "--sc-primary"],
    ["--sc-on-accent", "--sc-accent"],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(scroll[fg as `--${string}`]!, scroll[bg as `--${string}`]!);
    expect(ratio, `${theme.name}: ${fg} 对 ${bg}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(ambient["--wave"]!, "#ffffff"), `${theme.name}: --wave 对白底`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(ambient["--on-wave"]!, ambient["--wave"]!), `${theme.name}: --on-wave`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(ambient["--wave-ink"]!, ambient["--wave-tint"]!), `${theme.name}: --wave-ink`).toBeGreaterThanOrEqual(4.5);
  expect(toOklch(ambient["--bg-abyss"]!).l).toBeGreaterThanOrEqual(0.96);
}

describe("resolveTheme", () => {
  it("所有预设的文字对比都 ≥ 4.5:1", () => {
    for (const { theme } of PRESETS) expectReadable(theme);
  });

  it("极端主题（低对比、亮主色、红主色）修正后仍可读", () => {
    const extreme: ThemeSpec[] = [
      normalizeTheme({ mode: "light", palette: { bg: "#ffffff", ink: "#eeeeee", primary: "#ffee00", exit: "#ffffaa", idle: "#fafafa", accent: "#f0f0f0" } }),
      normalizeTheme({ mode: "dark", palette: { bg: "#000000", ink: "#111111", primary: "#101010", exit: "#202020", idle: "#050505", accent: "#0a0a0a" } }),
      normalizeTheme({ mode: "light", palette: { bg: "#888888", ink: "#7a7a7a", primary: "#e11d2e", exit: "#999999", idle: "#8a8a8a", accent: "#909090" } }),
    ];
    for (const theme of extreme) expectReadable(theme);
    expect(resolveTheme(extreme[0]!).corrections.some((c) => c.reason === "contrast")).toBe(true);
  });

  it("主色避让平台错误红；低彩度主色（水墨）不动", () => {
    const red = avoidDanger("#d42a3a");
    expect(hueDistance(toOklch(red).h, toOklch(PLATFORM_DANGER).h)).toBeGreaterThanOrEqual(27.5);
    expect(avoidDanger("#2b2622")).toBe("#2b2622");
    expect(avoidDanger("#1765dc")).toBe("#1765dc");
    const theme = normalizeTheme({ palette: { primary: "#d42a3a" } });
    expect(resolveTheme(theme).corrections.map((c) => c.reason)).toContain("danger-hue");
  });

  it("凌波推导出的平台主色一组与 tokens.css 现值几乎相同（无主题作品外观不变）", () => {
    const { ambient, scroll } = resolveTheme(DEFAULT_THEME);
    const current: Record<string, string> = {
      "--wave": "#1765dc",
      "--action": "#1765dc",
      "--wave-deep": "#1057c5",
      "--wave-tint": "#eaf2ff",
      "--wave-line": "#a8c8f0",
      "--wave-line-strong": "#97bdf2",
      "--wave-ink": "#3566ac",
      "--wave-glint": "#22d3ee",
      "--bg-abyss": "#f6f8fc",
    };
    for (const [token, value] of Object.entries(current)) {
      expect(deltaE(ambient[token as `--${string}`]!, value), token).toBeLessThan(0.04);
    }
    expect(ambient["--on-wave"]).toBe("#ffffff");
    // 现值 #5786c1 在浅蓝底上只有约 3.5:1，推导值按 4.5:1 加深，属于修正
    expect(contrast(ambient["--wave-ink-soft"]!, ambient["--wave-tint"]!)).toBeGreaterThanOrEqual(4.5);
    // 规格 §3.2 的凌波取值
    expect(deltaE(scroll["--sc-frame-b"]!, "#08a8d4")).toBeLessThan(0.04);
    expect(deltaE(scroll["--sc-plaque-ink"]!, "#10356f")).toBeLessThan(0.04);
    expect(deltaE(scroll["--sc-plaque-line"]!, "#b8d0f2")).toBeLessThan(0.04);
    expect(deltaE(scroll["--sc-ending-petal"]!, "#c4dbf8")).toBeLessThan(0.04);
    expect(deltaE(scroll["--sc-ending-petal-line"]!, "#8fb6ec")).toBeLessThan(0.04);
    expect(deltaE(scroll["--sc-gate-fill"]!, "#f3efff")).toBeLessThan(0.04);
  });

  it("推导结果稳定（快照）", () => {
    for (const { id, theme } of PRESETS) expect(resolveTheme(theme)).toMatchSnapshot(id);
  });
});

describe("endingToneVars(结局基调,ADR-063)", () => {
  it("好结局与不设用主题原色", () => {
    expect(endingToneVars(DEFAULT_THEME, undefined)).toEqual({});
    expect(endingToneVars(DEFAULT_THEME, "good")).toEqual({});
  });

  it("每个预设:普通、坏结局与原色都分得开,章上文字对比度够", () => {
    for (const preset of PRESETS) {
      const theme = normalizeTheme(preset.theme);
      const base = resolveTheme(theme).scroll;
      const neutral = endingToneVars(theme, "neutral");
      const bad = endingToneVars(theme, "bad");
      for (const vars of [neutral, bad]) {
        expect(contrast(vars["--sc-on-accent"]!, vars["--sc-accent"]!), preset.id).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vars["--sc-on-primary"]!, vars["--sc-primary"]!), preset.id).toBeGreaterThanOrEqual(4.5);
      }
      expect(deltaE(bad["--sc-accent"]!, base["--sc-accent"]!), `${preset.id} 坏结局 vs 原强调色`).toBeGreaterThan(0.05);
      expect(deltaE(neutral["--sc-ending-core-a"]!, base["--sc-ending-core-a"]!), `${preset.id} 普通结局 vs 原主色`).toBeGreaterThan(0.03);
    }
  });
});
