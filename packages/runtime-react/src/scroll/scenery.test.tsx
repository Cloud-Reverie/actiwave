import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getOrnament, getPreset, normalizeTheme } from "@actiwave/theme";
import type { ScrollNode } from "@actiwave/story-map";
import { ScrollThemeScope, type ScrollNodeStatus } from "./parts";
import { SceneryNodeGlyph } from "./scenery";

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

function render(role: "key" | "minor", status: ScrollNodeStatus) {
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

  it("过场幕：走过的石灯亮，没走过的暗（不画灯光）", () => {
    const lit = render("minor", { title: "灯楼", state: "seen" });
    const dark = render("minor", { title: "未体验", state: "unseen", plaqueText: "未体验" });
    expect(lit).toContain("var(--sc-primary-bright)");
    expect(dark).not.toContain("var(--sc-primary-bright)");
    expect(dark).toContain("未体验");
  });
});
