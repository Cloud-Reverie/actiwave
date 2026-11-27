import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { EngineCommand } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, CLASSIC_PLAYER, derivePlayerTokens, getPreset, normalizeTheme, type PlayerKit } from "@actiwave/theme";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { Choices } from "./choices";
import { PlayerKitContext } from "./registry";

type Cmd = Extract<EngineCommand, { type: "SHOW_CHOICES" }>;

const cmdWith = (n: number, locked = false): Cmd => ({
  type: "SHOW_CHOICES",
  shot: "s1",
  cardId: "c1",
  narration: "要不要跟上去？",
  options: Array.from({ length: n }, (_, i) => ({
    id: `o${i}`,
    label: `选项${i + 1}`,
    ...(locked && i === n - 1 ? { locked: true, hint: "需线索≥2" } : {}),
  })) as Cmd["options"],
});

const tang = normalizeTheme(getPreset("tang")!.theme);

function render(cmd: Cmd, kit: Partial<PlayerKit>) {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
        <SkinContext.Provider value={{ tokens, ornament: tang.ornament }}>
          <Choices cmd={cmd} onSelect={() => undefined} />
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>,
  );
}

const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];

describe("选项版式（A5）", () => {
  for (const choices of ["card", "row", "grid"] as const) {
    for (const n of [2, 3, 4]) {
      it(`${choices}：${n} 个选项都渲染为按钮，叙述只出现一次`, () => {
        const html = render(cmdWith(n), { choices, button: choices === "card" ? "rounded" : "tang-cloud" });
        expect(buttons(html)).toHaveLength(n);
        for (let i = 1; i <= n; i++) expect(html).toContain(`选项${i}`);
        expect(html.split("要不要跟上去？").length - 1).toBe(choices === "card" ? 1 : 2); // row/grid 另作 aria-label
      });
    }

    it(`${choices}：带锁选项禁用并显示提示，其余可点`, () => {
      const html = render(cmdWith(3, true), { choices, button: "tang-cloud" });
      const all = buttons(html);
      expect(all.filter((b) => b.includes("disabled"))).toHaveLength(1);
      expect(all[2]).toContain("disabled");
      expect(html).toContain("需线索≥2");
    });
  }

  it("rounded 按钮在整卡里与改版前完全相同（无形状层）", () => {
    const html = render(cmdWith(2), { choices: "card", button: "rounded" });
    expect(html).not.toContain("<svg");
  });

  it("形状按钮：触控目标不小于 40 px（紧凑模式的最小高度）", async () => {
    const { compactOverrides } = await import("../styles");
    for (const key of ["rowPlate", "gridPlate", "cardPlate"]) expect(Number(compactOverrides[key]!.minHeight)).toBeGreaterThanOrEqual(40);
  });

  it("没有主题时 SkinContext 默认经典配色也能渲染形状按钮", () => {
    const html = renderToStaticMarkup(
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, choices: "row", button: "capsule" }}>
        <SkinContext.Provider value={{ tokens: CLASSIC_PLAYER }}>
          <Choices cmd={cmdWith(2)} onSelect={() => undefined} />
        </SkinContext.Provider>
      </PlayerKitContext.Provider>,
    );
    expect(buttons(html)).toHaveLength(2);
  });
});
