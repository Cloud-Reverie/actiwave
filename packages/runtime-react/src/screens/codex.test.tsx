import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { codexNewIds, codexState, type PlayProgress } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme, type PlayerKit } from "@actiwave/theme";
import { labBundle } from "../../lab/fixture";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { CodexScreen, type CodexScreenProps } from "./codex";
import { PlayerKitContext } from "./registry";
import { TitleScreen } from "./title";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
/** 示例作品看过宫门与灯楼两幕：人物、地点都收录，物品与词条没出现 */
const seen: Pick<PlayProgress, "seenBeats" | "codexViewed"> = { seenBeats: ["s1#0", "s1#1", "s2#0"], codexViewed: ["su"] };

function render(kit: Partial<PlayerKit>, props: Partial<CodexScreenProps> = {}, progress = seen) {
  const tokens = derivePlayerTokens(tang);
  const state = codexState(labBundle({ codex: true }), progress);
  return renderToStaticMarkup(
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
        <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>
          <CodexScreen state={state} fresh={codexNewIds(state, progress)} spoiler="hidden" onView={noop} onClose={noop} {...props} />
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>,
  );
}

describe("图鉴页（ADR-063 C2a）", () => {
  for (const codex of ["sidebar", "book"] as const) {
    it(`${codex}：分类按人物、物品、地点、词条，打开时选中第一个已收录的人物并显示图鉴资料`, () => {
      const html = render({ codex });
      const order = ["人物", "物品", "地点", "词条"].map((label) => html.indexOf(`>${label}`));
      expect(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1]!))).toBe(true);
      expect(html).toContain("林照");
      expect(html).toContain("金吾卫中郎将");
      expect(html).toContain("又名：林大人");
      expect(html).toContain("奉命巡夜，却收到一封没有署名的信。");
      expect(html).toContain('role="dialog"');
    });
  }

  it("sidebar：标题旁写已收录数，分类写各自的收录数", () => {
    const html = render({ codex: "sidebar" });
    expect(html).toContain("已收录 4 / 6");
    expect(html).toContain("2 / 2");
    expect(html).toContain("0 / 1");
  });

  it("没看过的新条目所在分类显示新内容角标（苏绾已看过、林照选中即看过，所以只剩地点）", () => {
    const html = render({ codex: "sidebar" }, {}, { seenBeats: seen.seenBeats, codexViewed: ["su", "lin"] });
    expect(html.match(/aria-label="有新内容"/g)?.length).toBe(1);
  });

  it("未收录条目：hidden 只有剪影与问号，不露名字与资料；names 露名字；open 露资料", () => {
    const hidden = render({ codex: "sidebar" }, { focus: "token", spoiler: "hidden" });
    expect(hidden).toContain("？？？");
    expect(hidden).toContain("尚未收录");
    expect(hidden).not.toContain("金吾卫腰牌");
    expect(hidden).not.toContain("金吾卫出入皇城的凭证");
    const names = render({ codex: "sidebar" }, { focus: "token", spoiler: "names" });
    expect(names).toContain("金吾卫腰牌");
    expect(names).not.toContain("金吾卫出入皇城的凭证");
    const open = render({ codex: "sidebar" }, { focus: "token", spoiler: "open" });
    expect(open).toContain("金吾卫出入皇城的凭证");
    expect(open).toContain("尚未收录");
  });

  it("相关条目：未收录的按剧透档位显示名字", () => {
    const html = render({ codex: "sidebar" }, { focus: "lin", spoiler: "hidden" });
    expect(html).toContain("相关条目");
    expect(html).toContain(">苏绾</button>");
    expect(html).toContain(">？？？</button>");
  });

  it("book：书签、页码", () => {
    const html = render({ codex: "book" });
    expect(html).toContain('role="tab"');
    expect(html).toContain("— 1 / 2 —");
  });
});

describe("主菜单的图鉴入口（ADR-063 补充一：三种标题页都有）", () => {
  const tokens = derivePlayerTokens(tang);
  const title = (kit: Partial<PlayerKit>, withCodex: boolean) =>
    renderToStaticMarkup(
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament }}>
            <TitleScreen meta={{ title: "灯下来信" }} hasSave={false} onStart={noop} onLoad={noop} onGallery={noop} {...(withCodex ? { onCodex: noop, codexCount: { collected: 4, total: 6 }, codexNew: true } : {})} />
          </SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>,
    );

  for (const layout of ["panel", "menu", "poster"] as const) {
    it(`${layout}：有图鉴时多一个入口并带新内容角标；没有时不显示`, () => {
      const html = title({ title: layout }, true);
      expect(html).toContain("图鉴");
      expect(html).toContain('aria-label="有新内容"');
      if (layout !== "panel") expect(html).toContain("4 / 6");
      expect(title({ title: layout }, false)).not.toContain("图鉴");
    });
  }
});
