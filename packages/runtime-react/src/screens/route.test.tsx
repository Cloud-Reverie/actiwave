import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { deserialize, newGame, peekRoute, serialize, transition, type EngineEvent, type RouteCommand } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import { labRouteBundle } from "../../lab/fixture-route";
import { chapterScroll, lineChaptered, lineChapters } from "../chapters";
import { exploration } from "../exploration";
import { LayoutContext } from "../layout";
import { LocaleContext } from "../i18n";
import { stringsFor } from "../strings";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { screenOfPhase, viewOf } from "../view";
import { emptyProgress } from "@actiwave/runtime-core";
import { PlayerKitContext } from "./registry";
import { RouteScreen, type RouteScreenProps } from "./route";

const bundle = labRouteBundle();
const noop = () => undefined;
const A = { type: "ADVANCE" } as const;
const C = { type: "CONTINUE" } as const;
const go = (chapter: string) => ({ type: "SELECT_CHAPTER", chapter }) as const;

function play(events: EngineEvent[]) {
  let step = newGame(bundle);
  for (const e of events) step = transition(step.state, e, bundle);
  return step;
}
const routeAt = (events: EngineEvent[]) => play(events).commands[0] as RouteCommand;

function render(props: Partial<RouteScreenProps> & { cmd: RouteCommand }, over: { theme?: string; locale?: "zh" | "en"; compact?: boolean } = {}) {
  const theme = normalizeTheme(getPreset(over.theme ?? "tang")!.theme);
  const tokens = derivePlayerTokens(theme);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor(over.locale ?? "zh")}>
      <LayoutContext.Provider value={{ compact: over.compact ?? false, portraitPhone: false }}>
        <StylesContext.Provider value={makePlayerStyles(tokens)}>
          <PlayerKitContext.Provider value={BASE_PLAYER_KIT}>
            <SkinContext.Provider value={{ tokens, ornament: theme.ornament, theme }}>
              <RouteScreen onPick={noop} onMenu={noop} onGallery={noop} onSettings={noop} {...props} />
            </SkinContext.Provider>
          </PlayerKitContext.Provider>
        </StylesContext.Provider>
      </LayoutContext.Provider>
    </LocaleContext.Provider>,
  );
}
const cards = (html: string) => [...html.matchAll(/data-route-stop="(\w+)" data-route-state="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`);

describe("选路页（ADR-097）", () => {
  it("能去的在前、锁着的在后；没露面的不画；锁着的写作者的提示，没有按钮", () => {
    const html = render({ cmd: routeAt([A, C]) });
    expect(cards(html)).toEqual(["b:open", "d:open", "lib:locked"]);
    expect(html).toContain("接下来去哪");
    expect(html).toContain("离开「登上鹦鹉螺」之后");
    expect(html).toContain("尼莫还不够信任你");
    expect(html).not.toContain("瓦尼科罗沉船");
    expect(html.match(/去这里<|>去这里/g)).toHaveLength(2);
    // 按钮给读屏带上去哪
    expect(html).toContain('aria-label="去这里：克雷斯波海底森林"');
  });

  it("去了会错过别处的标「去了就不能回头」；底部是走过的路", () => {
    const cmd = routeAt([A, C, go("d"), A, { type: "SELECT_OPTION", optionId: "jump" }, A, C]);
    const html = render({ cmd });
    expect(cards(html)).toEqual(["b:open", "e:open", "lib:locked"]);
    expect(html.match(/data-route-oneway/g)).toHaveLength(1);
    expect(html).toMatch(/data-route-walked.*登上鹦鹉螺.*锡兰采珠场/);
    // 手机横屏不留底部一行
    expect(render({ cmd }, { compact: true })).not.toContain("data-route-walked");
  });

  it("作者的标题、坐船的主题、英文界面", () => {
    const cmd = routeAt([A, C]);
    expect(render({ cmd: { ...cmd, title: "子时之前，去哪一处" } })).toContain("子时之前，去哪一处");
    expect(render({ cmd }, { theme: "nautilus" })).toContain("启航");
    const en = render({ cmd }, { locale: "en" });
    expect(en).toContain("Where to next?");
    expect(en).toContain("Go here");
  });

  it("没写提示的锁着的站：说还差几处，或者只说还去不了", () => {
    const base = routeAt([A, C]);
    const lib = base.stops.find((s) => s.chapter === "lib")!;
    const { hint: _h, ...bare } = lib;
    expect(render({ cmd: { ...base, stops: [{ ...bare, short: 2 }] } })).toContain("再走完 2 处才能去");
    expect(render({ cmd: { ...base, stops: [bare] } })).toContain("现在还去不了");
  });

  it("引擎停在选路页时是单独的画面；读档回来还是这一页；能去的各章第一拍可以先载", () => {
    const step = play([A, C]);
    expect(screenOfPhase(step.state.phase)).toBe("route");
    expect(viewOf(step.commands)?.kind).toBe("route");
    expect(viewOf(deserialize(serialize(step.state), bundle)!.commands)?.kind).toBe("route");
    expect(peekRoute(step.state, bundle).map((b) => b.shotId)).toEqual(["b1", "d1"]);
  });
});

describe("回廊与探索度算上选路页能去的章（ADR-097）", () => {
  const line = bundle.storylines[0]!;
  it("每一章都走得到，按章分卷；卷尾出口是接下来能去的各章", () => {
    expect(lineChaptered(bundle, line)).toBe(true);
    expect(exploration(emptyProgress(), bundle)).toMatchObject({ shotsTotal: 7, endingsTotal: 1 });
    expect(lineChapters(bundle, line, { visitedShots: ["a1"], choices: [] }).map((c) => c.id)).toEqual(["a", "b", "c", "d", "lib", "e"]);
    const scroll = chapterScroll(bundle, line, 0, () => true);
    expect(scroll.exits.map((x) => x.chapterId)).toEqual(["b", "d", "lib"]);
    // 出口连线对应走过的连线键（回放点、进度里记的就是它）
    expect([...scroll.origin.values()].flat()).toContain("n_a1->n_b1");
  });
});
