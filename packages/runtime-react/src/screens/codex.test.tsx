import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { codexNewIds, codexState, type PlayProgress } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme, type PlayerKit } from "@actiwave/theme";
import { LAB_CODEX_LABELS, labBundle } from "../../lab/fixture";
import { LocaleContext, stringsFor, withCodexLabels } from "../i18n";
import type { PlayerStrings } from "../strings";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { CodexScreen, type CodexScreenProps } from "./codex";
import { PlayerKitContext } from "./registry";
import { TitleScreen } from "./title";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
/** 示例作品看过宫门与灯楼两幕：人物、地点都收录，物品与词条没出现 */
const seen: Pick<PlayProgress, "seenBeats" | "codexViewed"> = { seenBeats: ["s1#0", "s1#1", "s2#0"], codexViewed: ["su"] };

function render(kit: Partial<PlayerKit>, props: Partial<CodexScreenProps> = {}, progress = seen, t: PlayerStrings = stringsFor("zh"), noImages = false) {
  const tokens = derivePlayerTokens(tang);
  const bundle = labBundle({ codex: true });
  // 没配图的作品：实体只有名字与资料（图鉴条目可以不配图）
  if (noImages) bundle.codex = bundle.codex?.map(({ portraitUrl: _p, fullFrontUrl: _f, ...rest }) => rest);
  const state = codexState(bundle, progress);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={t}>
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>
            <CodexScreen state={state} fresh={codexNewIds(state, progress)} spoiler="hidden" onView={noop} onClose={noop} {...props} />
          </SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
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
      expect(html.replace(/<[^>]+>/g, "")).toContain("又名：林大人");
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

  it("大图画进主题的画框：图片按画框形状裁切，角花来自纹样包", () => {
    const figure = /<figure[\s\S]*?<\/figure>/.exec(render({ codex: "sidebar" }))![0];
    expect(figure).toContain('role="img"');
    expect(figure).toContain('aria-label="林照"');
    expect(figure).toContain("<image");
    expect(figure).toContain("clip-path");
    // 唐·宫阙：四角角花各 4 笔 + 上沿中饰，远多于画框自己的 4 层
    expect(figure.match(/<path/g)!.length).toBeGreaterThan(12);
  });

  it("大图：没配图的已知条目画名字的首字，看不到详情的画成未解锁、不露名字", () => {
    const figure = /<figure[\s\S]*?<\/figure>/.exec(render({ codex: "sidebar" }, {}, seen, stringsFor("zh"), true))![0];
    expect(figure).toMatch(/<text[^>]*>林<\/text>/);
    expect(figure).not.toContain("<image");
    const hidden = render({ codex: "sidebar" }, { focus: "token", spoiler: "hidden" });
    const locked = /<figure[\s\S]*?<\/figure>/.exec(hidden)![0];
    expect(locked).toContain('aria-label="？？？"');
    expect(locked).not.toContain("<text");
    expect(locked).not.toContain("<image");
  });

  it("列表缩略图：已知但没配图的写首字，问号剪影只给还没收录的", () => {
    const html = render({ codex: "sidebar" }, {}, seen, stringsFor("zh"), true);
    // 人物分类两条都已收录
    expect(html.match(/<span aria-hidden="true"[^>]*>[林苏]<\/span>/g)).toHaveLength(2);
    const hidden = render({ codex: "sidebar" }, { focus: "token", spoiler: "hidden" }, seen, stringsFor("zh"), true);
    expect(hidden).toMatch(/<svg aria-hidden="true" viewBox="0 0 40 40"/);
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

const tokens = derivePlayerTokens(tang);
const title = (kit: Partial<PlayerKit>, withCodex: boolean, t: PlayerStrings = stringsFor("zh")) =>
  renderToStaticMarkup(
    <LocaleContext.Provider value={t}>
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament }}>
            <TitleScreen meta={{ title: "灯下来信" }} hasSave={false} onStart={noop} onLoad={noop} onGallery={noop} {...(withCodex ? { onCodex: noop, codexCount: { collected: 4, total: 6 }, codexNew: true } : {})} />
          </SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
  );

describe("主菜单的图鉴入口（ADR-063 补充一：三种标题页都有）", () => {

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

describe("图鉴的自定义名称（ADR-063 C3）", () => {
  const zh = stringsFor("zh");
  const en = stringsFor("en");
  const named = withCodexLabels(zh, LAB_CODEX_LABELS);
  const tabs = (html: string) => [...html.matchAll(/role="tab"[^>]*>([^<]+)/g)].map((m) => m[1]);

  it("一项都没填：原样返回同一份文案（改版前的包零差异）", () => {
    expect(withCodexLabels(zh, undefined)).toBe(zh);
    expect(withCodexLabels(zh, null)).toBe(zh);
    expect(withCodexLabels(zh, {})).toBe(zh);
  });

  for (const codex of ["sidebar", "book"] as const) {
    it(`${codex}：没填时用默认名`, () => {
      expect(tabs(render({ codex }))).toEqual(["人物", "物品", "地点", "词条"]);
    });

    it(`${codex}：图鉴名与分类用自定义名，没填的分类仍是默认名`, () => {
      const html = render({ codex }, {}, seen, named);
      expect(tabs(html)).toEqual(["城中往来人物列传", "物品", "地点", "典故"]);
      expect(html).toContain('aria-label="上元灯市风物图志"');
      expect(html).not.toContain('aria-label="图鉴"');
    });
  }

  it("sidebar 页标题写自定义图鉴名", () => {
    expect(render({ codex: "sidebar" }, {}, seen, named)).toMatch(/<h2[^>]*>上元灯市风物图志<\/h2>/);
  });

  it("英文界面：没填的项用英文默认名", () => {
    const html = render({ codex: "sidebar" }, {}, seen, withCodexLabels(en, LAB_CODEX_LABELS));
    expect(tabs(html)).toEqual(["城中往来人物列传", "Items", "Places", "典故"]);
    expect(withCodexLabels(en, { title: "Chronicle" }).codexOpen).toBe("Open Chronicle");
  });

  it("主菜单入口、HUD 按钮与词条收录提示跟着改名", () => {
    for (const layout of ["panel", "menu", "poster"] as const) {
      const html = title({ title: layout }, true, named);
      expect(html).toContain("上元灯市风物图志");
      expect(html).not.toContain("图鉴");
    }
    expect(named.codexOpen).toBe("打开上元灯市风物图志");
    expect(named.codexTermLabel).toBe("典故");
    expect(withCodexLabels(zh, { custom: "" }).codexTermLabel).toBe("词条");
  });
});
