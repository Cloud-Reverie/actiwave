import { describe, expect, it } from "vitest";
import { CLASSIC_PLAYER, PRESETS, contrast, derivePaperTokens, derivePlayerTokens, endingToneInk, mix, normalizeTheme, overlayAlphaFor } from "./index";

describe("derivePlayerTokens", () => {
  it("无主题沿用经典深色播放器", () => {
    expect(derivePlayerTokens(null)).toBe(CLASSIC_PLAYER);
    expect(derivePlayerTokens(undefined)).toBe(CLASSIC_PLAYER);
  });

  for (const preset of PRESETS) {
    it(`${preset.theme.name}：文字与强调色对面板、舞台底 ≥ 4.5:1`, () => {
      const t = derivePlayerTokens(preset.theme);
      expect(t.mode).toBe(preset.theme.mode);
      for (const fg of [t.ink, t.inkSoft, t.hl]) expect(contrast(fg, t.surface)).toBeGreaterThanOrEqual(4.5);
      for (const fg of [t.ink, t.inkMute]) expect(contrast(fg, t.bg)).toBeGreaterThanOrEqual(4.5);
      // 形状按钮与无框字幕（ADR-061）
      expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.captionInk, t.captionEdge)).toBeGreaterThanOrEqual(7);
    });
  }

  it("无框字幕：描边色压在视频暗场与亮场上都与字色拉开（描边包住每个字，字的实际底色是描边色）", () => {
    for (const preset of [null, ...PRESETS.map((p) => p.theme)]) {
      const t = derivePlayerTokens(preset);
      expect(contrast(t.captionInk, t.captionEdge), preset?.name ?? "经典").toBeGreaterThanOrEqual(7);
      // 描边与字至少有一方和纯黑、纯白画面拉开，最坏的画面上也有轮廓
      for (const scene of ["#000000", "#ffffff"]) {
        expect(Math.max(contrast(t.captionInk, scene), contrast(t.captionEdge, scene)), `${preset?.name ?? "经典"} ${scene}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("压在画面上的底板：按 overlayAlpha 叠在纯白、纯黑画面上，正文仍 ≥ 4.5:1，且没有多加", () => {
    for (const [name, t] of [["经典", CLASSIC_PLAYER] as const, ...PRESETS.flatMap((p) => [[p.id, derivePlayerTokens(p.theme)] as const, [`${p.id} 纸面`, derivePaperTokens(p.theme)] as const])]) {
      expect(t.overlayAlpha, name).toBeGreaterThan(0);
      expect(t.overlayAlpha, name).toBeLessThanOrEqual(1);
      for (const scene of ["#000000", "#ffffff"]) {
        expect(contrast(t.ink, mix(scene, t.surface, t.overlayAlpha)), `${name} ${scene}`).toBeGreaterThanOrEqual(4.5);
      }
      // 少两个百分点就至少有一种画面不达标：推导给的是下限，不是随手取的大数
      const thinner = Math.max(0, t.overlayAlpha - 0.02);
      expect(Math.min(...["#000000", "#ffffff"].map((scene) => contrast(t.ink, mix(scene, t.surface, thinner)))), `${name} 下限`).toBeLessThan(4.5);
    }
  });

  it("overlayAlphaFor：字与画面本来就拉得开的一侧不需要底板，另一侧决定取值", () => {
    // 浅字深底：黑画面不需要，白画面需要
    const a = overlayAlphaFor("#e8ecf1", "#080a10");
    expect(a).toBeGreaterThan(0.5);
    expect(a).toBeLessThan(0.8);
    expect(contrast("#e8ecf1", mix("#ffffff", "#080a10", a))).toBeGreaterThanOrEqual(4.5);
    // 字色对底板本身都不够时只能取满
    expect(overlayAlphaFor("#777777", "#808080")).toBe(1);
  });

  it("彩度很低的主色改用强调色（水墨用朱红）", () => {
    const ink = PRESETS.find((p) => p.id === "ink")!.theme;
    const t = derivePlayerTokens(ink);
    expect(contrast(t.hl, ink.palette.accent)).toBeLessThan(1.5);
  });

  it("浅色主题面板比舞台更亮、深色主题更暗", () => {
    const light = derivePlayerTokens(PRESETS.find((p) => p.id === "ink")!.theme);
    const dark = derivePlayerTokens(PRESETS.find((p) => p.id === "gilt")!.theme);
    expect(contrast(light.surface, "#ffffff")).toBeLessThan(contrast(light.bg, "#ffffff"));
    expect(contrast(dark.surface, "#000000")).toBeLessThan(contrast(dark.bg, "#000000"));
    expect(light.surfaceBoost).toBeGreaterThan(0);
  });

  it("极端配色也能读：文字与底色几乎同色时自动拉开", () => {
    const theme = normalizeTheme({ ...PRESETS[1]!.theme, source: "custom", palette: { ...PRESETS[1]!.theme.palette, ink: mix("#0a1620", "#ffffff", 0.05) } });
    const t = derivePlayerTokens(theme);
    expect(contrast(t.ink, t.surface)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("derivePaperTokens", () => {
  it("无主题返回经典配色；浅色主题与面板配色相同", () => {
    expect(derivePaperTokens(null)).toBe(CLASSIC_PLAYER);
    const ink = PRESETS.find((p) => p.id === "ink")!.theme;
    expect(derivePaperTokens(ink)).toEqual(derivePlayerTokens(ink));
  });

  for (const preset of PRESETS) {
    it(`${preset.theme.name}：纸面是浅底深字，文字与强调色对纸 ≥ 4.5:1`, () => {
      const t = derivePaperTokens(preset.theme);
      expect(t.mode).toBe("light");
      for (const fg of [t.ink, t.inkSoft, t.hl]) expect(contrast(fg, t.surface)).toBeGreaterThanOrEqual(4.5);
      for (const fg of [t.ink, t.inkMute]) expect(contrast(fg, t.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("endingToneInk（经典结局页的基调字色，ADR-063 补充一）", () => {
  it("不设基调保持现状", () => {
    expect(endingToneInk(null, CLASSIC_PLAYER, undefined)).toBeUndefined();
  });

  for (const theme of [null, ...PRESETS.map((p) => normalizeTheme(p.theme))]) {
    it(`${theme?.name ?? "无主题"}：三档字色对底色 ≥ 4.5:1，且彼此不同`, () => {
      const t = derivePlayerTokens(theme);
      const inks = (["good", "neutral", "bad"] as const).map((tone) => endingToneInk(theme, t, tone)!);
      for (const ink of inks) expect(contrast(ink, t.bg)).toBeGreaterThanOrEqual(4.5);
      expect(new Set(inks).size).toBe(3);
    });
  }
});
