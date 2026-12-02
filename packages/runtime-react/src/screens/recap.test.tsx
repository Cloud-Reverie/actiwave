import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RecapCommand } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import { labBundle } from "../../lab/fixture";
import { LocaleContext } from "../i18n";
import { recapQuoteViews } from "../recap";
import { stringsFor } from "../strings";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { EndScreen } from "./end";
import { RecapScreen, type RecapScreenProps } from "./recap";
import { PlayerKitContext } from "./registry";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
const bundle = labBundle({ recap: "voice", codex: "live" });
const next: RecapCommand = {
  type: "SHOW_RECAP",
  chapter: "ch1",
  index: 0,
  title: "宫门",
  epigraph: "上元夜，一封没有署名的信。",
  event: "收到来信",
  quotes: [
    { speaker: "su", text: "你肯来，说明你还记得三年前的事。", voice: { url: "/v.wav", ms: 1800 } },
    { speaker: "lin", text: "她来了。我还没想好第一句话。" },
  ],
  after: "next",
  nextChapter: "ch2",
};
const base: RecapScreenProps = {
  cmd: next,
  quotes: recapQuoteViews(bundle, next.quotes),
  exploration: { visited: 1, total: 2, untried: 2 },
  newCodex: bundle.codex.filter((e) => e.id === "su" || e.id === "token"),
  onNext: noop,
  onRestart: noop,
  onGallery: noop,
  onMenu: noop,
};

function render(node: React.ReactNode, kit: Partial<typeof BASE_PLAYER_KIT> = {}, locale: "zh" | "en" = "zh") {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor(locale)}>
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>{node}</SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
  );
}

const actions = (html: string) => [...html.matchAll(/data-recap-action="([a-z]+)"/g)].map((m) => m[1]);

describe("章节结算页（ADR-064 E5）", () => {
  it("跨章：章名、题记、本章事件、探索、新收入图鉴、他人眼中的你；按钮是主菜单、剧情回廊、下一章", () => {
    const html = render(<RecapScreen {...base} />);
    expect(html).toContain("章节结算");
    expect(html).toContain("第一章　宫门");
    expect(html).toContain("上元夜，一封没有署名的信。");
    expect(html).toContain("收到来信");
    expect(html).toContain("1 / 2 幕　还有 2 个选择没试过");
    expect(html).toContain("人物 · 苏绾");
    expect(html).toContain("物品 · 金吾卫腰牌");
    expect(html).toContain("他人眼中的你");
    expect(html).toContain('data-recap-quote="su"');
    expect(html).toContain('data-recap-quote="lin"');
    // 配音的评语有语音条（复用回响），没配音的只有文字
    expect(html.match(/data-echo-voice/g)).toHaveLength(1);
    expect(html).toContain('aria-label="播放苏绾的语音"');
    expect(actions(html)).toEqual(["menu", "gallery", "next"]);
    expect(html).toContain("下一章");
  });

  it("结局之后：标题上方是结局与「本局到此」，按钮是剧情回廊、重新开始、主菜单", () => {
    const html = render(<RecapScreen {...base} cmd={{ ...next, after: "ending", nextChapter: undefined }} ending={{ title: "灯火可亲", no: 1 }} />);
    expect(html).toContain("结局之一 · 灯火可亲 · 本局到此");
    expect(html).not.toContain("章节结算");
    expect(actions(html)).toEqual(["gallery", "restart", "menu"]);
    // 只有一个结局：不带序号
    expect(render(<RecapScreen {...base} cmd={{ ...next, after: "ending" }} ending={{ title: "灯火可亲" }} />)).toContain("灯火可亲 · 本局到此");
  });

  it("空状态：没有题记、探索、新收入、评语时各块都不显示；回廊关掉时没有剧情回廊", () => {
    const html = render(<RecapScreen {...base} cmd={{ ...next, epigraph: undefined, quotes: [] }} quotes={[]} exploration={null} newCodex={[]} onGallery={undefined} />);
    expect(html).toContain("收到来信");
    expect(html).not.toContain("上元夜");
    expect(html).not.toContain("data-recap-explore");
    expect(html).not.toContain("data-recap-codex");
    expect(html).not.toContain("他人眼中的你");
    expect(actions(html)).toEqual(["menu", "next"]);
    // 全部选项都试过：只写幕数
    expect(render(<RecapScreen {...base} exploration={{ visited: 2, total: 2, untried: 0 }} />)).toContain("2 / 2 幕</span>");
  });

  it("英文界面", () => {
    const html = render(<RecapScreen {...base} />, {}, "en");
    expect(html).toContain("Chapter 1 · 宫门");
    expect(html).toContain("1 of 2 scenes · 2 choices still untried");
    expect(html).toContain("How others see you");
    expect(html).toContain("Next chapter");
  });

  it("scroll（唐·宫阙）：卷轴纸面、标题两侧点缀、评语左右交替，按钮用形状按钮", () => {
    const html = render(<RecapScreen {...base} />, { recap: "scroll", panel: "glass", button: "tang-cloud" });
    // 卷轴：左右两根轴（纹样里的轴身），面板不再是毛玻璃
    expect(html.match(/<pattern/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).not.toContain("backdrop-filter:blur(12px)");
    expect(html.match(/viewBox="0 0 120 14"/g)).toHaveLength(2);
    expect(html).toContain("flex-direction:row-reverse");
    expect(html).not.toContain("border-radius:999px;min-width:140px");
    expect(actions(html)).toEqual(["menu", "gallery", "next"]);
  });

  it("classic 跟随主题的面板底板（这里是纸笺）", () => {
    expect(render(<RecapScreen {...base} />)).toContain("backdrop-filter:blur(12px)");
    const paper = render(<RecapScreen {...base} />, { panel: "paper" });
    expect(paper).not.toContain("backdrop-filter:blur(12px)");
    // 纸笺面板本身不铺纹理（页面背后的主题背景另算，ADR-068）
    const panel = paper.slice(paper.indexOf('role="region"'));
    expect(panel).not.toContain("<pattern");
  });
});

describe("结局页接本章结算（ADR-064 D7）", () => {
  const cmd = { type: "END" as const, endingShot: "endA", title: "灯火可亲" };
  for (const ending of ["classic", "seal"]) {
    it(`${ending}：有本章结算时底部只剩「继续」（有回响时还有聆听回响）`, () => {
      const echoes = [{ speaker: "su", name: "苏绾", text: "那封信是我写的。" }];
      const html = render(<EndScreen cmd={cmd} onRestart={noop} onGallery={noop} onExit={noop} echoes={echoes} onContinue={noop} />, { ending });
      expect(html).toContain("data-end-continue");
      expect(html).toContain(">继续<");
      expect(html).toContain("聆听回响");
      expect(html).not.toContain("重新开始");
      expect(html).not.toContain("剧情回廊");
      expect(html.match(/<button/g)).toHaveLength(2);
      // 没有结算：与以前一致
      const plain = render(<EndScreen cmd={cmd} onRestart={noop} onGallery={noop} />, { ending });
      expect(plain).not.toContain("data-end-continue");
      expect(plain).toContain("重新开始");
    });

    it(`${ending}：有本章结算时「去关键选择处」仍留在结局页、紧挨提示（ADR-063 C1；验收发现结算接管按钮时漏了它）`, () => {
      const endings = [
        { shot: "endA", title: "灯火可亲", reached: false },
        { shot: "endB", title: "各自天涯", reached: false },
      ];
      const html = render(<EndScreen cmd={cmd} onRestart={noop} endings={endings} hint="若当时留在灯楼上" onKeyChoice={noop} onContinue={noop} />, { ending });
      expect(html).toContain("若当时留在灯楼上");
      expect(html).toContain("去关键选择处");
      expect(html).toContain(">继续<");
      expect(html).not.toContain("重新开始");
      expect(html.match(/<button/g)).toHaveLength(2);
    });
  }
});
