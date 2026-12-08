import { describe, expect, it } from "vitest";
import { contrast } from "./color";
import { PRESETS } from "./presets";
import { deriveWorkspaceTokens, workspaceIsDark } from "./workspace";

describe("deriveWorkspaceTokens(作品工作区跟主题,ADR-053 修订)", () => {
  it("每套预设的文字对面板与底色都 ≥ 4.5:1,正文 ≥ 7:1", () => {
    for (const { id, theme } of PRESETS) {
      const t = deriveWorkspaceTokens(theme);
      const surfaces = ["--bg-abyss", "--paper", "--bg-island-2", "--surface-muted"] as const;
      expect(contrast(t["--ink"]!, t["--paper"]!), `${id} ink/paper`).toBeGreaterThanOrEqual(7);
      const texts = workspaceIsDark(theme)
        ? (["--ink-dim", "--ink-faint", "--wave-ink", "--success", "--danger", "--warning", "--mist-ink", "--dream"] as const)
        : (["--ink-dim", "--ink-faint", "--wave-ink", "--mist-ink", "--mist-ink-faint"] as const);
      for (const s of surfaces)
        for (const k of texts)
          expect(contrast(t[k]!, t[s]!), `${id} ${k}/${s}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--on-wave"]!, t["--action"]!), `${id} on-wave`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--wave-ink"]!, t["--wave-tint"]!), `${id} selected`).toBeGreaterThanOrEqual(4.5);
      if (workspaceIsDark(theme)) expect(contrast(t["--note-ink"]!, t["--note-bg"]!), `${id} note`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("深色主题的工作区够暗、浅色主题够亮", () => {
    for (const { id, theme } of PRESETS) {
      const t = deriveWorkspaceTokens(theme);
      const vsWhite = contrast(t["--bg-abyss"]!, "#ffffff");
      if (workspaceIsDark(theme)) expect(vsWhite, id).toBeGreaterThanOrEqual(12);
      else expect(vsWhite, id).toBeLessThan(1.3);
    }
  });

  it("推导结果快照", () => {
    for (const { id, theme } of PRESETS) expect(deriveWorkspaceTokens(theme)).toMatchSnapshot(id);
  });
});
