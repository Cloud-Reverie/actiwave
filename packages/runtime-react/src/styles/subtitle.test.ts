import { describe, expect, it } from "vitest";
import { CLASSIC_PLAYER, PRESETS, contrast, derivePlayerTokens, mix, type PlayerTokens } from "@actiwave/theme";
import { makePlayerStyles } from "./index";
import { subtitleCompact } from "./subtitle";

const cases: [string, PlayerTokens][] = [["经典", CLASSIC_PLAYER], ...PRESETS.map((p): [string, PlayerTokens] => [p.id, derivePlayerTokens(p.theme)])];

/** 渐变里的各个颜色停靠点（#rrggbbaa 或 transparent），按书写顺序 */
const stops = (bg: unknown) => String(bg).match(/#[0-9a-f]{8}|transparent/gi) ?? [];
const split = (c: string) => ({ color: c.slice(0, 7), a: parseInt(c.slice(7), 16) / 255 });

describe("贴底字幕（strip）：行数再多，文字也不落在淡入段上（P-120）", () => {
  it.each(cases)("%s：淡入是固定高度的单独一段，文字底从头到尾够实", (_, t) => {
    const s = makePlayerStyles(t);
    // 外层只负责定位，不画底、不留内边距：底的不透明度不随整条高度变化
    expect(s.stripBox!.background).toBeUndefined();
    expect(s.stripBox!.padding).toBeUndefined();
    // 淡入段：固定像素高，从透明到文字底的起始色
    expect(typeof s.stripFade!.height).toBe("number");
    const fade = stops(s.stripFade!.background);
    const body = stops(s.stripBody!.background);
    expect(fade[0]).toBe("transparent");
    expect(fade[1]).toBe(body[0]);
    // 文字底的每个停靠点叠在纯白、纯黑画面上，正文都 ≥ 4.5:1（8 位十六进制有 1/255 的舍入，放宽到 4.4）
    expect(body).toHaveLength(2);
    for (const stop of body) {
      const { color, a } = split(stop);
      for (const scene of ["#ffffff", "#000000"]) expect(contrast(t.ink, mix(scene, color, a)), `${stop} on ${scene}`).toBeGreaterThanOrEqual(4.4);
    }
  });

  it("紧凑模式：限高与滚动在文字底上，淡入段不跟着滚", () => {
    expect(subtitleCompact.stripBox).toEqual({ maxHeight: "40%" });
    expect(subtitleCompact.stripBody!.overflowY).toBe("auto");
    expect(subtitleCompact.stripFade!.height).toBe(14);
  });
});
