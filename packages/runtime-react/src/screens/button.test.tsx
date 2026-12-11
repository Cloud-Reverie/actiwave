import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { BASE_PLAYER_KIT, PLAQUES, PRESETS, contrast, derivePaperTokens, derivePlayerTokens, normalizeTheme, type PlayerTokens, type ThemeSpec } from "@actiwave/theme";
import { SkinContext } from "../styles-context";
import { PlayerButton, PlayerPlate, type ButtonState } from "./button";
import { PlayerKitContext } from "./registry";

const MIN = 4.5;
const themes = PRESETS.map((p) => ({ id: p.id, theme: normalizeTheme(p.theme) }));

/** 面板外（glass、frame、舞台上）用主题配色；纸面面板（paper / scroll）里换成纸面配色 */
const grounds = [
  ["深色面板配色", derivePlayerTokens],
  ["纸面配色", derivePaperTokens],
] as const;

function render(el: ReactElement, plaque: string, theme: ThemeSpec, tokens: PlayerTokens): string {
  return renderToStaticMarkup(
    <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, button: plaque }}>
      <SkinContext.Provider value={{ tokens, ornament: theme.ornament, theme }}>{el}</SkinContext.Provider>
    </PlayerKitContext.Provider>,
  );
}

/** 形状按钮的字色写在按钮自己的 style 上（形状 SVG 要量出尺寸后才画，静态渲染里没有） */
function inkOf(html: string, tag: "button" | "div"): string {
  const style = new RegExp(`<${tag}[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
  const color = /(?:^|;)color:([^;]+)/.exec(style)?.[1];
  if (!color) throw new Error(`没找到 ${tag} 的字色：${html}`);
  return color;
}

function buttonInk(plaque: string, state: ButtonState, theme: ThemeSpec, tokens: PlayerTokens): string {
  const el = (
    <PlayerButton state={state} roundedStyle={{}} shapedStyle={{ height: 40, padding: "0 24px" }}>
      关闭
    </PlayerButton>
  );
  return inkOf(render(el, plaque, theme, tokens), "button");
}

/** 收集不达标的组合，失败时一次看全 */
function lowContrast(cases: { label: string; ink: string; ground: string }[]): string[] {
  return cases.filter((c) => contrast(c.ink, c.ground) < MIN).map((c) => `${c.label}：${c.ink} 压在 ${c.ground} 上只有 ${contrast(c.ink, c.ground).toFixed(2)}:1`);
}

describe("PlayerButton 字色对它真正压着的底 ≥ 4.5:1", () => {
  it.each(grounds)("bar 只画上下两道线、不填底：主操作（primary / active）的字压在面板底上（%s）", (_, derive) => {
    const cases = themes.flatMap(({ id, theme }) => {
      const t = derive(theme);
      return (["primary", "active"] as const).flatMap((state) => {
        const ink = buttonInk("bar", state, theme, t);
        // 面板底在 surface 与 bg 之间（纸面自上而下渐变到偏 bg 的一侧），两端都要读得出
        return [
          { label: `${id} ${state} 对 surface`, ink, ground: t.surface },
          { label: `${id} ${state} 对 bg`, ink, ground: t.bg },
        ];
      });
    });
    expect(lowContrast(cases)).toEqual([]);
  });

  it.each(grounds)("填底的外形：主操作的字压在强调色底上，常态压在面板底上（%s）", (_, derive) => {
    const cases = themes.flatMap(({ id, theme }) => {
      const t = derive(theme);
      return PLAQUES.filter((p) => p !== "bar").flatMap((plaque) =>
        (["normal", "primary", "active"] as const).map((state) => ({
          label: `${id} ${plaque} ${state}`,
          ink: buttonInk(plaque, state, theme, t),
          ground: state === "normal" ? t.surface : t.accent,
        })),
      );
    });
    expect(lowContrast(cases)).toEqual([]);
  });

  it.each(grounds)("不可点的名牌（PlayerPlate）按常态画，字压在面板底上（%s）", (_, derive) => {
    const cases = themes.flatMap(({ id, theme }) => {
      const t = derive(theme);
      return PLAQUES.map((plaque) => {
        const el = (
          <PlayerPlate roundedStyle={{}} shapedStyle={{ height: 32 }}>
            收录
          </PlayerPlate>
        );
        return { label: `${id} ${plaque}`, ink: inkOf(render(el, plaque, theme, t), "div"), ground: t.surface };
      });
    });
    expect(lowContrast(cases)).toEqual([]);
  });
});

describe("形状按钮里的文字与前面的小标记同排(P-129)", () => {
  const theme = themes.find((x) => x.id === "nautilus")!.theme;
  const html = render(
    <PlayerButton state="normal" roundedStyle={{}} shapedStyle={{ width: 300, padding: "8px 44px" }}>
      <span>▸</span>
      {"Turn around and walk away, leaving her alone at the palace gate"}
    </PlayerButton>,
    "bar",
    theme,
    derivePlayerTokens(theme),
  );
  it("直接写的文字包成从零宽起排、最宽到整句的一段:长句不会整段挤到下一行", () => {
    expect(html).toMatch(/<span style="flex:1 1 0%;min-width:0;max-width:max-content">Turn around and walk away/);
  });
  it("元素子节点(标记)原样,不额外包", () => {
    expect(html).toContain("<span>▸</span>");
  });
});
