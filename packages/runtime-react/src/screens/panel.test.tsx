import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BASE_PLAYER_KIT, derivePaperTokens, derivePlayerTokens, getPreset, normalizeTheme, type ThemeSpec } from "@actiwave/theme";
import { makePlayerStyles, type Styles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { PlayerPanel, decorRoom, type PanelVariant } from "./panel";
import { PlayerKitContext } from "./registry";

const tang = normalizeTheme(getPreset("tang")!.theme);
const lingbo = normalizeTheme(getPreset("lingbo")!.theme);

function render(panel: string, { variant, theme = tang }: { variant?: PanelVariant; theme?: ThemeSpec } = {}) {
  const tokens = derivePlayerTokens(theme);
  let inner: Styles | null = null;
  const html = renderToStaticMarkup(
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, panel }}>
        <SkinContext.Provider value={{ tokens, ornament: theme.ornament, theme }}>
          <PlayerPanel variant={variant} style={{ width: 400 }} glassStyle={{ borderRadius: 16 }} bodyStyle={{ padding: 20 }}>
            {(s) => {
              inner = s;
              return <p>正文</p>;
            }}
          </PlayerPanel>
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>,
  );
  return { html, inner: inner as Styles | null };
}

describe("PlayerPanel（player.panel，B1）", () => {
  it("glass：一个元素，三份样式合并，即改版前的样子；内容拿到原样式表", () => {
    const { html, inner } = render("glass");
    expect(html).toBe('<div style="width:400px;border-radius:16px;padding:20px"><p>正文</p></div>');
    expect(inner?.settingsTitle).toEqual(makePlayerStyles(derivePlayerTokens(tang)).settingsTitle);
  });

  it("paper：深色主题换成纸面配色，内容拿到纸面样式表；不画卷轴", () => {
    const { html, inner } = render("paper");
    const paper = derivePaperTokens(tang);
    expect(paper.mode).toBe("light");
    expect(inner?.settingsLabel?.color).toBe(paper.inkSoft);
    expect(html).not.toContain("<pattern");
    expect(html).toContain("<p>正文</p>");
  });

  it("scroll：两根卷轴用纹样包的轴身与轴头；外层宽度扣掉轴身", () => {
    const { html } = render("scroll");
    expect(html.match(/<pattern/g)).toHaveLength(2);
    expect(html).toContain("width:calc(400px - 60px)");
  });

  it("scroll 在卡片上退为纸笺（不画轴）", () => {
    const { html } = render("scroll", { variant: "card" });
    expect(html).not.toContain("<pattern");
    expect(html).not.toContain("calc(400px");
  });

  it("scroll 没有纹样包轴身时画素色木轴", () => {
    const { html } = render("scroll", { theme: lingbo });
    expect(html).not.toContain("<pattern");
    expect(html.match(/<linearGradient/g)).toHaveLength(2);
  });

  it("frame：保持主题配色，四角角花", () => {
    const { html, inner } = render("frame");
    expect(inner?.settingsLabel?.color).toBe(derivePlayerTokens(tang).inkSoft);
    expect(html.match(/<svg/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it("带装饰线的面板先让出装饰线那一圈，内容不贴线；glass 不加", () => {
    // 纸笺内圈细线在 10 + 5 处，让到 16，内容自己的内边距从这里往里算
    expect(decorRoom("paper", false)).toBe(16);
    expect(decorRoom("scroll", false)).toBe(16);
    expect(decorRoom("paper", true)).toBe(10);
    expect(decorRoom("frame", false)).toBe(6);
    for (const [panel, room] of [["paper", 16], ["scroll", 16], ["frame", 6]] as const) {
      expect(render(panel).html, panel).toContain(`padding:${room}px`);
    }
    expect(render("glass").html).not.toContain("padding:16px");
  });
});
