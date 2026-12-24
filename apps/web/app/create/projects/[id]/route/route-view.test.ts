import { describe, expect, it } from "vitest";
import type { Chapter, ChapterRoute, Graph } from "@actiwave/dsl";
import type { ShotSummary } from "@actiwave/api";
import type { StopCoverage } from "@actiwave/runtime-core";
import {
  autoPlace,
  conditionBadge,
  conditionRows,
  freeSpot,
  jumpLines,
  linkProblem,
  openText,
  openedRoute,
  patchStop,
  reachText,
  rowsCondition,
  stopCards,
  stopNote,
  stopPositions,
  varTitles,
  withoutStop,
  type RouteContext,
} from "./route-view";

const links = (...pairs: string[]) => pairs.map((p) => ({ from: p[0]!, to: p[1]! }));
const route = (over: Partial<ChapterRoute> = {}): ChapterRoute => ({ on: true, stops: ["a", "b", "c", "d", "e"].map((chapter) => ({ chapter })), links: links("ab", "bc", "ad", "ce", "de"), ...over });
const titleOf = (c: string) => c.toUpperCase();

const shot = (id: string, chapter: string, over: Partial<ShotSummary> = {}): ShotSummary => ({ id, revision: 1, title: id, intent: null, chapter, ...over });
const graph: Graph = {
  nodes: [{ id: "s", kind: "start" }, ...["a1", "a2", "b1", "c1", "d1", "e1"].map((x) => ({ id: `n_${x}`, kind: "shot" as const, shot: x })), { id: "n_fin", kind: "ending", shot: "fin" }],
  edges: [{ from: "s", to: "n_a1" }, { from: "n_a1", to: "n_a2" }, { from: "n_a2", to: "n_b1" }, { from: "n_b1", to: "n_c1" }, { from: "n_e1", to: "n_fin" }],
};
const chapters = ["a", "b", "c", "d", "e"].map((id): Chapter => ({ id, title: titleOf(id), ...(id === "c" ? { cover: { assetId: "cover_c" } } : {}) }));
const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({
  graph,
  shots: [shot("a1", "a", { thumbUrl: "/a1.jpg" }), shot("a2", "a"), shot("b1", "b", { thumbUrl: "/b1.jpg" }), shot("c1", "c", { thumbUrl: "/c1.jpg" }), shot("d1", "d"), shot("e1", "e"), shot("fin", "e")],
  chapters,
  pictures: { cover_c: "/cover.jpg", mine: "/mine.jpg" },
  ...over,
});

describe("路线图的位置", () => {
  it("自动排列:按要走完几章分列,同一列上下排开;没接上的放最下面", () => {
    const at = autoPlace(route({ stops: [...route().stops, { chapter: "x" }] }));
    expect([...at].map(([c, p]) => [c, p.x])).toEqual([["a", 0], ["b", 236], ["c", 472], ["d", 236], ["e", 708], ["x", 0]]);
    expect(at.get("b")!.y).toBeLessThan(at.get("d")!.y);
    expect(at.get("x")!.y).toBeGreaterThan(at.get("d")!.y);
    const boxes = [...at.values()].map((p) => `${p.x},${p.y}`);
    expect(new Set(boxes).size).toBe(boxes.length);
  });

  it("绕成圈的也排得出来,不会卡住", () => {
    expect([...autoPlace(route({ links: links("ab", "bc", "cb", "ce") })).values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it("摆过的照作者的;新加的一站不压着别的", () => {
    const r = route({ stops: route().stops.map((s) => (s.chapter === "d" ? { ...s, at: { x: 300, y: 500 } } : s)) });
    expect(stopPositions(r).get("d")).toEqual({ x: 300, y: 500 });
    const spot = freeSpot(r);
    expect([...stopPositions(r).values()].some((p) => Math.abs(p.x - spot.x) < 152 && Math.abs(p.y - spot.y) < 128)).toBe(false);
    expect(freeSpot({ stops: [], links: [] })).toEqual({ x: 0, y: 0 });
  });
});

describe("开启条件", () => {
  const names = varTitles([{ entity: "nemo", key: "trust", description: "尼莫的信任（0 到 5）" }, { key: "saved", description: "救过采珠人" }], (id) => (id === "nemo" ? "尼莫" : undefined));
  const trust = { entity: "nemo", var: "trust", op: "gte" as const, value: 2 };
  const saved = { var: "saved", op: "eq" as const, value: true };

  it("一条、几条都要、满足一条,都能逐条改;更复杂的只能看", () => {
    expect(conditionRows(undefined)).toEqual({ mode: "all", rows: [] });
    expect(conditionRows(trust)).toEqual({ mode: "all", rows: [trust] });
    expect(conditionRows({ any: [trust, saved] })).toEqual({ mode: "any", rows: [trust, saved] });
    expect(conditionRows({ all: [trust, { not: saved }] })).toBeNull();
    expect(rowsCondition("all", [])).toBeUndefined();
    expect(rowsCondition("all", [trust])).toEqual(trust);
    expect(rowsCondition("any", [trust, saved])).toEqual({ any: [trust, saved] });
  });

  it("卡片上的读法", () => {
    expect(conditionBadge(trust, names)).toBe("要尼莫的信任 ≥ 2");
    expect(conditionBadge(saved, names)).toBe("要救过采珠人");
    expect(conditionBadge({ ...saved, value: false }, names)).toBe("要没有救过采珠人");
    expect(conditionBadge({ all: [trust, saved] }, names)).toBe("要满足 2 个条件");
    expect(conditionBadge({ any: [trust, saved] }, names)).toBe("要满足任意 1 个条件");
    expect(conditionBadge({ not: trust }, names)).toBe("有开启条件");
  });

  it("「去过某章」和变量一样逐条改,读法写章名", () => {
    const been = { visited: "wreck", value: true };
    expect(conditionRows({ all: [trust, been] })).toEqual({ mode: "all", rows: [trust, been] });
    const read = varTitles([{ entity: "nemo", key: "trust", description: "信任" }], () => "尼莫", [{ id: "wreck", title: "瓦尼科罗沉船" }]);
    expect(conditionBadge(been, read)).toBe("要去过「瓦尼科罗沉船」");
    expect(conditionBadge({ ...been, value: false }, read)).toBe("要没去过「瓦尼科罗沉船」");
  });

  it("走完几处才开:前面只有一章时不用说", () => {
    expect(openText(undefined, 1)).toBeNull();
    expect(openText(undefined, 3)).toBe("走完任意 1 处就开");
    expect(openText(2, 3)).toBe("走完任意 2 处就开");
    expect([openText("all", 3), openText(9, 3)]).toEqual(["走完全部 3 处才开", "走完全部 3 处才开"]);
  });

  it("够不够得到", () => {
    const cover = (over: Partial<StopCoverage>): StopCoverage => ({ storylineId: "main", chapter: "d", conditional: true, ready: 10, open: 4, entered: 2, vars: { "nemo.trust": { values: [0, 1, 2, 3], min: 0, max: 3 } }, ...over });
    expect(reachText(cover({}), names)).toEqual({ tone: "ok", text: "够得到：玩家走到这里之前，尼莫的信任可能是 0 到 3。每次回到选路页都会重新看一遍。" });
    expect(reachText(cover({ open: 0 }), names)).toMatchObject({ tone: "bad" });
    expect(reachText(cover({ open: 10 }), names)).toMatchObject({ tone: "info", text: expect.stringContaining("加不加都一样") });
    expect(reachText(cover({ ready: 0, open: 0 }), names)).toMatchObject({ tone: "info", text: expect.stringContaining("接好前面的线") });
    expect(reachText(undefined, names)).toBeNull();
  });
});

describe("站", () => {
  it("卡片:幕数、开头、有几种走完的方式、图取自己挑的、卷首图、首帧", () => {
    const cards = stopCards(route({ stops: route().stops.map((s) => (s.chapter === "d" ? { ...s, picture: { assetId: "mine" } } : s)) }), ctx());
    expect(cards.map((c) => [c.title, stopNote(c).text, c.exits, c.pictureUrl])).toEqual([
      ["A", "2 幕 · 故事从这里开始", 1, "/a1.jpg"],
      ["B", "1 幕", 1, "/b1.jpg"],
      ["C", "1 幕", 1, "/cover.jpg"],
      ["D", "1 幕", 1, "/mine.jpg"],
      ["E", "2 幕 · 通向结局", 0, undefined],
    ]);
    expect(cards[4]).toMatchObject({ before: ["c", "d"], after: [], entry: "e1" });
  });

  it("没有分镜、定不下开头的说清楚", () => {
    const more = ctx({ shots: [...ctx().shots, shot("d2", "d")], graph: { ...graph, nodes: [...graph.nodes, { id: "n_d2", kind: "shot", shot: "d2" }] } });
    const d = stopCards(route(), more).find((c) => c.chapter === "d")!;
    expect(stopNote(d)).toEqual({ text: "2 幕 · 没选开头", warn: true });
    expect(stopNote({ ...d, scenes: 0 })).toEqual({ text: "还没有分镜", warn: true });
  });

  it("接线:重复、接回开头、绕成圈的不让接,说清原因", () => {
    const at = (from: string, to: string) => linkProblem(route(), from, to, "a", titleOf);
    expect(at("b", "d")).toBeNull();
    expect(at("a", "b")).toContain("已经接上了");
    expect(at("b", "b")).toContain("自己");
    expect(at("d", "a")).toContain("故事从「A」开始");
    expect(at("c", "b")).toContain("绕成圈");
  });

  it("移出一站连线一起去掉;改一站时去掉的项不留空值", () => {
    expect(withoutStop(route(), "b").links).toEqual(links("ad", "ce", "de"));
    const r = patchStop(route(), "d", { teaser: "去看采珠", lockedHint: undefined });
    expect(r.stops[3]).toEqual({ chapter: "d", teaser: "去看采珠" });
    expect(patchStop(r, "d", { teaser: undefined }).stops[3]).toEqual({ chapter: "d" });
  });

  it("剧情里直接跳去别的章的:同一对章合成一条", () => {
    const c = ctx({ graph: { ...graph, edges: [...graph.edges, { from: "n_a1", to: "n_d1", guard: { var: "t", op: "eq", value: 1 } }, { from: "n_a2", to: "n_d1", guard: { var: "t", op: "eq", value: 1 } }] } });
    expect(jumpLines(route(), c)).toEqual([{ from: "a", to: "d", shots: ["a1", "a2"] }]);
  });

  it("打开路线:第一次按现在的走法连好;关过再开,接过的线还在", () => {
    expect(openedRoute(null, ctx()).links).toEqual(links("ab", "bc", "cd", "de"));
    const off = route({ on: false });
    expect(openedRoute(off, ctx())).toEqual({ ...off, on: true });
  });
});
