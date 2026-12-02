import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getOrnament, getPreset, normalizeTheme } from "@actiwave/theme";
import type { ScrollNode } from "@actiwave/story-map";
import { ScrollThemeScope, ScrollZoomContext, type ScrollNodeStatus } from "./parts";
import { DecorLayer, SceneryNodeGlyph } from "./scenery";

const tang = normalizeTheme(getPreset("tang")!.theme);
const art = getOrnament(tang.ornament)!.player!.scenery!;
const node: ScrollNode<unknown> = {
  id: "n1",
  kind: "shot",
  shotId: "s1",
  rect: { x: 0, y: 0, w: 160, h: 100 },
  center: { x: 80, y: 50 },
  outline: { x: 0, y: 0, w: 160, h: 130 },
  focus: false,
  onRoute: true,
  reachable: true,
};

function render(role: "key" | "minor" | "ending", status: ScrollNodeStatus) {
  return renderToStaticMarkup(
    <ScrollThemeScope theme={tang}>
      <svg>
        <SceneryNodeGlyph node={node} role={role} status={status} art={art} />
      </svg>
    </ScrollThemeScope>,
  );
}

describe("回廊中层造型（B2a）", () => {
  it("关键幕：看过的门窗里嵌首帧，名牌写幕名", () => {
    const html = render("key", { title: "宫门夜叩", thumbUrl: "https://cdn/x.webp", state: "seen" });
    expect(html).toContain('href="https://cdn/x.webp"');
    expect(html).toContain("宫门夜叩");
  });

  it("关键幕：未解锁不露首帧、画锁；未体验首帧虚化并打问号", () => {
    const locked = render("key", { title: "未解锁", thumbUrl: "https://cdn/x.webp", state: "locked", plaqueText: "未解锁" });
    expect(locked).not.toContain("<image");
    const unseen = render("key", { title: "未体验", thumbUrl: "https://cdn/x.webp", state: "unseen", plaqueText: "未体验" });
    expect(unseen).toContain("blur(4px)");
    expect(unseen).toContain("？");
  });

  it("过场幕：走过的团扇亮，没走过的暗（不画暖光）", () => {
    const lit = render("minor", { title: "灯楼", state: "seen" });
    const dark = render("minor", { title: "未体验", state: "unseen", plaqueText: "未体验" });
    expect(lit).toContain("var(--sc-primary-bright)");
    expect(dark).not.toContain("var(--sc-primary-bright)");
    expect(dark).toContain("未体验");
  });

  it("过场幕带小窗（深海舷窗）：窗里嵌这一幕的首帧，圆窗；纹样包没给小窗时不嵌图", () => {
    const deepsea = normalizeTheme(getPreset("deepsea")!.theme);
    const sea = getOrnament(deepsea.ornament)!.player!.scenery!;
    expect(sea.minorWindow?.round).toBe(true);
    const seen = renderToStaticMarkup(
      <ScrollThemeScope theme={deepsea}>
        <svg>
          <SceneryNodeGlyph node={node} role="minor" status={{ title: "灯楼", thumbUrl: "https://cdn/m.webp", state: "seen" }} art={sea} />
        </svg>
      </ScrollThemeScope>,
    );
    expect(seen).toContain('href="https://cdn/m.webp"');
    expect(seen).toContain('data-window="round"');
    expect(seen).toContain("灯楼");
    const noWindow = renderToStaticMarkup(
      <ScrollThemeScope theme={tang}>
        <svg>
          <SceneryNodeGlyph node={node} role="minor" status={{ title: "灯楼", thumbUrl: "https://cdn/m.webp", state: "seen" }} art={{ ...art, minorWindow: undefined }} />
        </svg>
      </ScrollThemeScope>,
    );
    expect(noWindow).not.toContain("<image");
  });

  it("名牌文字随缩放反向放大：缩小到 0.8 时放大 1.25 倍，最多 1.5 倍，1 倍以上不变", () => {
    const at = (k: number) =>
      renderToStaticMarkup(
        <ScrollZoomContext.Provider value={k}>
          <ScrollThemeScope theme={tang}>
            <svg>
              <SceneryNodeGlyph node={node} role="minor" status={{ title: "灯楼", state: "seen" }} art={art} />
            </svg>
          </ScrollThemeScope>
        </ScrollZoomContext.Provider>,
      );
    expect(at(0.8)).toContain("scale(1.250)");
    expect(at(0.3)).toContain("scale(1.500)");
    expect(at(1.2)).not.toContain("scale(");
  });

  it("结局殿宇：达成的殿门嵌首帧，没达成打问号，名牌下写「结局」", () => {
    const seen = render("ending", { title: "灯火可亲", thumbUrl: "https://cdn/e.webp", state: "seen" });
    expect(seen).toContain('href="https://cdn/e.webp"');
    expect(seen).toContain("灯火可亲");
    expect(seen).toContain("结局");
    const hidden = render("ending", { title: "？", state: "unseen" });
    expect(hidden).not.toContain("<image");
    expect(hidden).toContain("？");
  });
});

describe("回廊点缀（B2b）", () => {
  it("按散布结果画纹样包点缀，不接收指针；未知种类跳过", () => {
    const html = renderToStaticMarkup(
      <ScrollThemeScope theme={tang}>
        <svg>
          <DecorLayer placed={[{ id: "pine", layer: "ground", x: 10, y: 20 }, { id: "nope", layer: "sky", x: 0, y: 0 }]} art={art} />
        </svg>
      </ScrollThemeScope>,
    );
    expect(html).toContain("data-decor");
    expect(html).toContain("pointer-events:none");
    expect(html).toContain("translate(10,20)");
    expect(html.match(/translate\(/g)?.length).toBe(1);
  });
});
