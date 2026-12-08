import { describe, expect, it } from "vitest";
import { contrast } from "./color";
import { PRESETS } from "./presets";
import { ISLAND_PLATFORM_INK, deriveIslandTokens, islandStageOf } from "./island";

const opaque = (hex: string) => hex.slice(0, 7);

describe("deriveIslandTokens(浮岛跟主题,ADR-071)", () => {
  it("每套预设的浮岛文字对底色都 ≥ 4.5:1", () => {
    for (const { id, theme } of PRESETS) {
      for (const stage of [islandStageOf(theme), "day"] as const) {
        const t = deriveIslandTokens(theme, stage);
        const pairs: Array<[string, string, string]> = [
          ["ink/solid", t["--isl-ink"]!, t["--isl-solid"]!],
          ["ink/hover", t["--isl-ink"]!, t["--isl-hover"]!],
          ["muted/hover", t["--isl-ink-muted"]!, t["--isl-hover"]!],
          ["on", t["--isl-on-ink"]!, t["--isl-on-bg"]!],
          ["save", t["--isl-save-ink"]!, t["--isl-save-bg"]!],
          ["ok", t["--isl-ok"]!, t["--isl-solid"]!],
          ["warn", t["--isl-warn"]!, t["--isl-solid"]!],
          ["ball", t["--isl-ball-ink"]!, t["--isl-ball-bg"]!],
        ];
        for (const [name, fg, bg] of pairs)
          expect(contrast(opaque(fg), opaque(bg)), `${id} ${stage} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("夜间表面够暗、日间表面够亮", () => {
    for (const { id, theme } of PRESETS) {
      const t = deriveIslandTokens(theme);
      const ink = ISLAND_PLATFORM_INK[islandStageOf(theme)].ink;
      expect(contrast(ink, t["--isl-solid"]!), id).toBeGreaterThanOrEqual(7);
    }
  });

  it("推导结果快照", () => {
    for (const { id, theme } of PRESETS) expect(deriveIslandTokens(theme)).toMatchSnapshot(id);
  });
});
