import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyProgress, newGame, parkVoyage, recordProgress, transition, type EngineEvent, type PlayProgress } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import { labRouteBundle } from "../../lab/fixture-route";
import { GalleryScreen } from "../gallery";
import { LocaleContext } from "../i18n";
import { layeredSpots } from "../route-map";
import { stringsFor } from "../strings";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { PlayerKitContext } from "./registry";

const plain = labRouteBundle();
const charted = labRouteBundle({ map: "/chart.webp" });
const noop = () => undefined;
const A = { type: "ADVANCE" } as const;
const C = { type: "CONTINUE" } as const;
const go = (chapter: string) => ({ type: "SELECT_CHAPTER", chapter }) as const;

function play(run: string, events: EngineEvent[], bundle = charted, from: PlayProgress = emptyProgress()) {
  let { state } = newGame(bundle, run);
  let progress = recordProgress(from, null, { type: "START" }, state, bundle);
  for (const e of events) {
    const next = transition(state, e, bundle).state;
    progress = recordProgress(progress, state, e, next, bundle);
    state = next;
  }
  return { state, progress };
}

function render(progress: PlayProgress, over: { bundle?: typeof plain; run?: string; theme?: string; portrait?: boolean } = {}) {
  const theme = normalizeTheme(getPreset(over.theme ?? "tang")!.theme);
  const tokens = derivePlayerTokens(theme);
  const styles = makePlayerStyles(tokens);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor("zh")}>
      <StylesContext.Provider value={styles}>
        <PlayerKitContext.Provider value={BASE_PLAYER_KIT}>
          <SkinContext.Provider value={{ tokens, ornament: theme.ornament, theme }}>
            <GalleryScreen bundle={over.bundle ?? charted} progress={progress} styles={styles} current={over.run ? { run: over.run } : undefined} canContinue portrait={over.portrait ?? false} onBack={noop} onContinue={noop} onRewatch={noop} onReplay={noop} />
          </SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
  );
}
const stops = (html: string) => [...html.matchAll(/data-gallery-stop="(\w+)"/g)].map((m) => m[1]);
const lines = (html: string) => [...html.matchAll(/data-chart-line="(\w+)"/g)].map((m) => m[1]);

describe("剧情回廊的路线图（ADR-097）", () => {
  it("没走过的作品先看章节列表，路线图是旁边一页", () => {
    const html = render(emptyProgress());
    expect(html).toContain('data-gallery-tab="route"');
    expect(html).toContain("data-chapter-card");
    expect(html).not.toContain("data-gallery-route");
  });

  it("走过一局以后先开路线图：去过的写探索，没去过的只画问号；这一局的路是实线", () => {
    const { progress } = play("r1", [A, C, go("d"), A, { type: "SELECT_OPTION", optionId: "jump" }, A, C]);
    const html = render(progress, { run: "r1" });
    expect(html).toContain('data-gallery-route="map"');
    expect(stops(html).filter((x) => x !== "locked")).toEqual(["a", "d"]);
    expect(html).toContain("锡兰采珠场 · 100%");
    expect(html).not.toContain("亚特兰蒂斯");
    expect(lines(html)).toEqual(["walked"]);
    expect(html).toContain("这一局　走到锡兰采珠场");
    expect(html).toContain("走过的路线");
    expect(render(progress, { run: "r1", theme: "nautilus" })).toContain("走过的航线");
  });

  it("几局：玩着的叫这一局，前一局叫上一局，走到结局的写结局；别的几局的路是虚线", () => {
    const first = play("r1", [A, C, go("d"), A, { type: "SELECT_OPTION", optionId: "hold" }, A, C, go("e"), A, A]);
    expect(first.state.phase === "ended" || first.state.endingShot).toBeTruthy();
    const second = play("r2", [A, C, go("b"), A, C], charted, { ...first.progress, voyages: parkVoyage(first.progress.voyages, first.state) });
    const html = render(second.progress, { run: "r2" });
    expect(html).toMatch(/这一局　走到克雷斯波海底森林.*上一局　结局：留下的人/);
    expect(lines(html)).toEqual(["other", "other", "walked"]);
  });

  it("作者没配地图：按先后排成示意图，画在回廊自己的背景上", () => {
    const { progress } = play("r1", [A, C, go("d"), A, { type: "SELECT_OPTION", optionId: "jump" }, A, C], plain);
    const html = render(progress, { bundle: plain, run: "r1" });
    expect(html).toContain('data-gallery-route="plain"');
    expect(html).not.toContain("data-route-chart");
    expect(lines(html)).toContain("walked");
  });

  it("竖屏手机：地图在上，走过的几局在下", () => {
    const { progress } = play("r1", [A, C, go("b"), A, C]);
    const html = render(progress, { run: "r1", portrait: true });
    expect(stops(html).filter((x) => x !== "locked")).toEqual(["a", "b"]);
    expect(html).toContain("走过的路线");
  });
});

describe("示意图的位置", () => {
  it("按连线一层一层从左到右，同层上下分开；连成圈也停得下来", () => {
    const at = layeredSpots(["a", "b", "c", "d", "e"], [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "d" }, { from: "c", to: "e" }, { from: "d", to: "e" }]);
    const x = (id: string) => at.get(id)!.x;
    expect(x("a")).toBeLessThan(x("b"));
    expect(x("b")).toBe(x("d"));
    expect(x("b")).toBeLessThan(x("c"));
    expect(x("c")).toBeLessThan(x("e"));
    expect(at.get("b")!.y).not.toBe(at.get("d")!.y);
    const ring = layeredSpots(["a", "b", "c"], [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "b" }]);
    expect(ring.size).toBe(3);
    for (const p of ring.values()) expect(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).toBe(true);
    expect(layeredSpots(["a"], []).get("a")).toEqual({ x: 0.5, y: 0.5 });
  });
});
