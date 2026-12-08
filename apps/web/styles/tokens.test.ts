import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_THEME, resolveTheme } from "@actiwave/theme";
import { describe, expect, it } from "vitest";

describe("tokens.css 内容层默认值", () => {
  it("--sc-* 与凌波主题的推导结果一致", () => {
    const css = readFileSync(join(__dirname, "tokens.css"), "utf8");
    const declared = Object.fromEntries([...css.matchAll(/(--sc-[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]));
    expect(declared).toEqual(resolveTheme(DEFAULT_THEME).scroll);
  });
});

/** WCAG 相对亮度对比度（只认 #rrggbb / #rrggbbaa，后者按不透明计） */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

describe("画布浮岛（ADR-071）文字对比度", () => {
  const css = readFileSync(join(__dirname, "tokens.css"), "utf8");
  const block = (selector: string) => {
    const start = css.indexOf(selector);
    const body = css.slice(start, css.indexOf("}", start));
    return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6,8});/g)].map((m) => [m[1], m[2]!.slice(0, 7)]));
  };
  const pairs: [string, string][] = [
    ["--isl-ink", "--isl-solid"],
    ["--isl-ink-muted", "--isl-solid"],
    ["--isl-on-ink", "--isl-on-bg"],
    ["--isl-save-ink", "--isl-save-bg"],
    ["--isl-ok", "--isl-solid"],
    ["--isl-warn", "--isl-solid"],
  ];
  for (const [stage, selector] of [
    ["日", ':root,\n[data-stage="day"]'],
    ["夜", '[data-stage="night"]'],
  ] as const)
    it(`${stage}间一套不低于 4.5:1`, () => {
      const v = block(selector);
      for (const [fg, bg] of pairs) expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
  it("潮域胶囊白字不低于 4.5:1", () => {
    const v = block(":root {\n  --isl-pad");
    for (const realm of ["--realm-hub", "--realm-codex", "--realm-shot"]) expect(contrast(v[realm]!, v["--on-realm"] ?? "#ffffff"), realm).toBeGreaterThanOrEqual(4.5);
  });
});
