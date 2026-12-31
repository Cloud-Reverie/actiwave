import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BASE_PLAYER_KIT, derivePlayerTokens, getOrnament, getPreset, normalizeTheme, packAssetFiles, type PlayerKit } from "@actiwave/theme";
import type { Exploration } from "../exploration";
import { LocaleContext, stringsFor, type PlayerLocale } from "../i18n";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { PlayerKitContext } from "./registry";
import { TitleScreen, type TitleScreenProps } from "./title";

const tang = normalizeTheme(getPreset("tang")!.theme);
const e: Exploration = { percent: 46, shotsVisited: 9, shotsTotal: 14, endingsReached: 2, endingsTotal: 4, linesWalked: 2, linesTotal: 3 };
const noop = () => undefined;

/** 去掉标签后的可见文字（夹在界面文案里的作品内容带 lang 的 span） */
const textOf = (html: string) => html.replace(/<[^>]+>/g, "");

function render(kit: Partial<PlayerKit>, props: Partial<TitleScreenProps>, skin: { ornament?: string; files?: Record<string, string> } = {}, locale: PlayerLocale = "zh") {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor(locale)}>
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
        <SkinContext.Provider value={{ tokens, ornament: tang.ornament, ...skin }}>
          <TitleScreen meta={{ title: "上元灯楼" }} hasSave={false} onStart={noop} onLoad={noop} {...props} />
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>
    </LocaleContext.Provider>,
  );
}

describe("主菜单（A6）", () => {
  it("平台标识：左下角有探索度的版式排在右上角按钮左边，poster 放左上角，panel 留在左下角（P-150）", () => {
    const branding = <i>LOGO</i>;
    for (const title of ["menu", "framed"] as const) {
      const html = render({ title }, { branding, exploration: e, onSettings: noop, onExit: noop });
      expect(html.split("LOGO").length - 1).toBe(1);
      expect(html).toMatch(/<div style="[^"]*right:[^"]*display:flex[^"]*"><div style="align-self:center[^"]*"><i>LOGO<\/i><\/div><button/);
    }
    expect(render({ title: "poster" }, { branding })).toMatch(/<div style="[^"]*bottom:auto[^"]*"><i>LOGO/);
    expect(render({ title: "panel" }, { branding })).toMatch(/<div style="[^"]*bottom:calc\([^"]*"><i>LOGO/);
    expect(render({ title: "menu" }, { exploration: e })).not.toContain("align-self:center");
  });

  for (const title of ["menu", "poster", "framed"] as const) {
    it(`${title}：有存档时主按钮是「继续」，上方写停在哪，另有「重新开始」；探索度与作品信息`, () => {
      const html = render({ title, button: "tang-cloud", badge: "tang-plum" }, { hasSave: true, resume: { storyline: "裴照线", shot: "灯楼之下" }, exploration: e, storylineCount: 3, onGallery: noop, hasNew: true });
      expect(html).toContain("继续");
      expect(textOf(html)).toContain("上次停在 · 裴照线 · 「灯楼之下」");
      expect(html).toContain("重新开始");
      expect(html).toContain("46%");
      expect(html).toContain("3 条剧情线 · 14 幕 · 4 种结局");
      expect(html).toContain("2 / 4");
      expect(html).toContain('aria-label="有新内容"');
      // 同一个数只出现一次（P-126）：探索度百分比不再写在剧情回廊入口上，结局数在「结局收藏」入口上、探索度下方不重复
      // poster 没有探索度条，百分比仍写在剧情回廊入口上
      expect(textOf(html).split("46%").length - 1).toBe(1);
      expect(textOf(html)).not.toContain("结局 2 / 4");
    });

    it(`${title}：英文界面的引号与标点按英文，作品内容带 lang 保留中文字距（P-126）`, () => {
      const html = render({ title }, { hasSave: true, resume: { storyline: "裴照线", shot: "灯楼之下" }, exploration: e, onGallery: noop }, {}, "en");
      expect(textOf(html)).toContain("Last stopped at · 裴照线 · “灯楼之下”");
      expect(html).toMatch(/<h1[^>]*lang="zh"[^>]*>上元灯楼<\/h1>/);
      expect(html).toMatch(/<span lang="zh" style="letter-spacing:calc\([^"]*var\(--aw-track, 1\)\);margin-inline-end:[^"]*">灯楼之下<\/span>/);
    });

    it(`${title}：没有存档时主按钮是「开始游戏」；没开回廊时不显示入口`, () => {
      const html = render({ title }, { exploration: e });
      expect(html).toContain("开始游戏");
      expect(html).not.toContain("重新开始");
      expect(html).not.toContain("剧情回廊");
    });
  }

  for (const title of ["panel", "menu", "poster", "framed"] as const) {
    it(`${title}：作品给了标题图（ADR-073）就画图，标题文字只做替代文本`, () => {
      const html = render({ title }, { meta: { title: "上元灯楼", titleImageUrl: "/t/title.png" } });
      expect(html).toMatch(/<h1[^>]*><img src="\/t\/title.png" alt="上元灯楼"/);
      expect(render({ title }, {})).toMatch(/<h1[^>]*>上元灯楼<\/h1>/);
    });
  }

  for (const title of ["panel", "menu", "poster", "framed"] as const) {
    it(`${title}：标题画面视频（ADR-102）静音循环、盖在封面上，播起来之前是透明的；没设时只有封面`, () => {
      const html = render({ title }, { meta: { title: "上元灯楼", coverUrl: "/c.jpg", titleVideoUrl: "/v.mp4", titleMusicUrl: "/m.mp3" } });
      const video = html.match(/<video[^>]*>/)?.[0] ?? "";
      expect(video).toContain('src="/v.mp4"');
      for (const attr of ["autoPlay", "loop", "muted", "playsInline"]) expect(video.toLowerCase()).toContain(attr.toLowerCase());
      expect(video).toContain("opacity:0");
      expect(html.indexOf('src="/c.jpg"')).toBeLessThan(html.indexOf("<video"));
      // 配乐由播放器放，不在标题画面里
      expect(html).not.toContain("/m.mp3");
      expect(render({ title }, { meta: { title: "上元灯楼", coverUrl: "/c.jpg" } })).not.toContain("<video");
    });
  }

  it("framed（ADR-072）：入口是名牌；探索度下方用菱形作结局图例（结局数在入口上，没开回廊时才写在图例里）；圆角按钮时退回圆角入口", () => {
    const html = render({ title: "framed", button: "tang-cloud" }, { exploration: e, onGallery: noop, onCodex: noop, codexCount: { collected: 3, total: 8 } });
    expect(html).toContain("剧情回廊");
    expect(html).toContain("3 / 8");
    expect(textOf(html)).toContain("2 / 4");
    expect(textOf(html)).not.toContain("结局 2 / 4");
    expect(textOf(render({ title: "framed" }, { exploration: e, onCodex: noop }))).toContain("结局 2 / 4");
    expect(html).toContain('role="progressbar"');
    // 结局菱形只是标记，不进读屏
    expect(html.match(/aria-hidden="true" style="position:absolute/g)?.length).toBe(4);
    const rounded = render({ title: "framed" }, { onGallery: noop });
    expect(rounded).toContain("border-radius:10px");
  });

  it("framed + 纹样包位图（ADR-072 补充）：入口图标、圆钮、进度条用位图；缺一张就整组退回矢量", () => {
    const pack = getOrnament("nautilus")!;
    const all = Object.fromEntries(packAssetFiles(pack).map((r) => [r, `/f/${r}`]));
    const props = { exploration: e, onGallery: noop, onCodex: noop, onSettings: noop, onExit: noop, codexCount: { collected: 3, total: 8 } };
    const html = render({ title: "framed", button: "nautilus-plate" }, props, { ornament: "nautilus", files: all });
    for (const rel of ["icons/gallery.webp", "icons/codex.webp", "icons/settings.webp", "icons/quit.webp", "round/normal.webp", "progress/track.webp", "progress/fill.webp", "progress/milestone-lit.webp", "progress/milestone.webp"]) expect(html, rel).toContain(`/f/${rel}`);
    const partial = { ...all };
    delete partial["progress/fill.webp"];
    delete partial["round/active.webp"];
    const fallback = render({ title: "framed", button: "nautilus-plate" }, props, { ornament: "nautilus", files: partial });
    expect(fallback).not.toContain("/f/progress/");
    expect(fallback).not.toContain("/f/round/");
    expect(fallback).toContain("/f/icons/gallery.webp");
  });

  it("panel（现状）不显示探索度与角标", () => {
    const html = render({}, { exploration: e, hasNew: true, onGallery: noop });
    expect(html).not.toContain("46%");
    expect(html).not.toContain("有新内容");
  });
});
