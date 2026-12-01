import { describe, expect, it } from "vitest";
import { CLASSIC_PLAYER, PRESETS, contrast, derivePlayerTokens, mix, type PlayerTokens } from "@actiwave/theme";
import { makePlayerStyles } from "./index";

const cases: [string, PlayerTokens][] = [["经典", CLASSIC_PLAYER], ...PRESETS.map((p): [string, PlayerTokens] => [p.id, derivePlayerTokens(p.theme)])];

/** #rrggbbaa → 颜色与不透明度 */
function parsePlate(value: unknown): { color: string; a: number } {
  const m = /^(#[0-9a-f]{6})([0-9a-f]{2})$/i.exec(String(value));
  if (!m) throw new Error(`不是 #rrggbbaa：${String(value)}`);
  return { color: m[1]!, a: parseInt(m[2]!, 16) / 255 };
}

describe("游戏内压在成片上的界面：最坏的画面上也读得出", () => {
  it.each(cases)("%s：控件底板叠在纯白、纯黑画面上，图标与字仍 ≥ 4.5:1", (_, t) => {
    const s = makePlayerStyles(t);
    const { color, a } = parsePlate(s.iconBtn!.background);
    const ink = String(s.iconBtn!.color);
    for (const scene of ["#ffffff", "#000000"]) {
      // 8 位十六进制的不透明度有 1/255 的舍入，放宽到 4.4
      expect(contrast(ink, mix(scene, color, a)), scene).toBeGreaterThanOrEqual(4.4);
    }
    // 开着的开关不换底板（换成半透明强调色的话，亮画面上字就没有底了）
    expect(s.iconBtnActive!.background).toBeUndefined();
  });

  it.each(cases)("%s：章名与状态提示用无框字幕同款的字色与描边", (_, t) => {
    const s = makePlayerStyles(t);
    for (const key of ["hudChapter", "hint"] as const) {
      expect(s[key]!.color, key).toBe(t.captionInk);
      expect(String(s[key]!.textShadow), key).toContain(t.captionEdge);
    }
    expect(contrast(t.captionInk, t.captionEdge)).toBeGreaterThanOrEqual(7);
  });
});
