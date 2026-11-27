import { describe, expect, it } from "vitest";
import { CLASSIC_PLAYER, PRESETS, contrast, derivePlayerTokens, mix, normalizeTheme } from "./index";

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
