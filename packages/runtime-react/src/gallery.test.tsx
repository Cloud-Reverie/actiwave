import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyProgress, type PlayProgress } from "@actiwave/runtime-core";
import { DEFAULT_THEME, derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import type { ScrollNode } from "@actiwave/story-map";
import { labBundle } from "../lab/fixture";
import { GalleryScreen } from "./gallery";
import { LocaleContext } from "./i18n";
import { ChapterExitGlyph, ScrollThemeScope } from "./scroll";
import { stringsFor } from "./strings";
import { makePlayerStyles } from "./styles";

const noop = () => undefined;
const progress = (p: Partial<PlayProgress>): PlayProgress => ({ ...emptyProgress(), ...p });

function gallery(bundle: ReturnType<typeof labBundle>, p: PlayProgress, current?: { storylineId?: string; shotId?: string }) {
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor("zh")}>
      <GalleryScreen
        bundle={bundle}
        progress={p}
        styles={makePlayerStyles(derivePlayerTokens(DEFAULT_THEME))}
        current={current}
        canContinue={false}
        portrait={false}
        onBack={noop}
        onContinue={noop}
        onRewatch={noop}
        onReplay={noop}
      />
    </LocaleContext.Provider>,
  );
}

describe("剧情回廊一章一卷（ADR-064 E6）", () => {
  it("有章节的作品先看章节列表：开头那一章能点开，没进过的章只写「第 N 章 · 未解锁」；底部是这条线的探索", () => {
    const html = gallery(labBundle({ recap: "text" }), emptyProgress());
    expect(html.match(/data-chapter-card="open"/g)).toHaveLength(1);
    expect(html.match(/data-chapter-card="locked"/g)).toHaveLength(1);
    expect(html).toContain("宫门");
    expect(html).toContain("上元夜，一封没有署名的信。");
    expect(html).toContain("第二章 · 未解锁");
    expect(html).not.toContain("灯楼</span>");
    expect(html).toContain("离开本章后可回看结算");
    expect(html).toContain("灯下来信这条线 · 探索 0%");
    expect(html).toContain("2 幕中走过 0 幕 · 进过 0 章 · 看过 0 章的结算");
    // 列表页没有长卷
    expect(html).not.toContain('aria-label="剧情回廊" tabindex');
  });

  it("从游戏里打开：直接到当前所在的章，顶栏是章名、回看本章结算与全部章节，底部是本章的结局与探索", () => {
    const p = progress({
      visitedShots: ["s1", "s2"],
      choices: ["s1:optA"],
      recaps: { ch2: { quotes: [{ speaker: "lin", text: "三年前我错过了一次，今夜不会了。" }], at: "1" } },
    });
    const html = gallery(labBundle({ recap: "text" }), p, { storylineId: "main", shotId: "s2" });
    expect(html).toContain("第二章　灯楼");
    expect(html).toContain("回看本章结算");
    expect(html).toContain("全部章节");
    expect(html).toContain("1 幕全部走过 · 每张选择卡的选项都试过了");
    expect(html).toContain("灯火可亲");
    expect(html).not.toContain("宫门深似海");
    expect(html).not.toContain("data-chapter-card");
  });

  it("没有章节的作品与以前一致：没有章节列表，顶栏是作品名与整条线的统计", () => {
    const html = gallery(labBundle(), emptyProgress());
    expect(html).not.toContain("data-chapter-card");
    expect(html).not.toContain("全部章节");
    expect(html).toContain("已体验 0 / 4 幕");
    expect(html).toContain("从任一走过的幕重玩");
  });
});

describe("卷尾章节出口", () => {
  const node: ScrollNode<unknown> = {
    id: "exit:ch2",
    kind: "ending",
    shotId: "exit:ch2",
    rect: { x: 0, y: 0, w: 48, h: 48 },
    center: { x: 24, y: 24 },
    outline: { x: -46, y: -48, w: 140, h: 140 },
    focus: false,
    onRoute: false,
    reachable: true,
  };
  const render = (theme: Parameters<typeof ScrollThemeScope>[0]["theme"], open: boolean) =>
    renderToStaticMarkup(
      <ScrollThemeScope theme={theme}>
        <svg>
          <ChapterExitGlyph node={node} exit={{ short: "第二章", label: open ? "前往第二章" : "第二章 · 未解锁", open }} />
        </svg>
      </ScrollThemeScope>,
    );

  it("唐·宫阙画牌坊：解锁的牌匾写章序、下方写去向；没进过的置灰加锁，不写章序", () => {
    const tang = normalizeTheme(getPreset("tang")!.theme);
    const open = render(tang, true);
    expect(open).toContain('data-chapter-exit="open"');
    expect(open).toContain(">第二章<");
    expect(open).toContain("前往第二章");
    const locked = render(tang, false);
    expect(locked).toContain('data-chapter-exit="locked"');
    expect(locked).not.toContain(">第二章<");
    expect(locked).toContain("第二章 · 未解锁");
    expect(locked).toContain("var(--sc-idle)");
  });

  it("没有纹样包：通用胶囊，没进过的虚线描边加锁", () => {
    const open = render(DEFAULT_THEME, true);
    expect(open).toContain('rx="17"');
    expect(open).toContain("前往第二章");
    expect(render(DEFAULT_THEME, false)).toContain("stroke-dasharray:5 4");
  });
});
