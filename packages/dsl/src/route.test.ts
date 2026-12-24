import { describe, expect, it } from "vitest";
import {
  chapterExits,
  cleanRoute,
  closedByGoing,
  defaultRoute,
  directJumps,
  missedStops,
  routeArrivals,
  routeCycles,
  routeEntries,
  routeGraph,
  routeHops,
  routePictures,
  stopProgress,
  type RouteShape,
  type RouteShot,
} from "./route";
import { describeIssue, routeProblems, deadEnds } from "./play-problems";
import { chapterCoverageIssues, validateRoute, validateShotChoices } from "./validate";
import { Condition, Shot, type ChapterRoute, type Graph, type Project } from "./types";

/** 她给的例子:A - (B - C, D) - E */
const voyage: RouteShape = {
  stops: ["a", "b", "c", "d", "e"].map((chapter) => ({ chapter })),
  links: [
    { from: "a", to: "b" },
    { from: "a", to: "d" },
    { from: "b", to: "c" },
    { from: "c", to: "e" },
    { from: "d", to: "e" },
  ],
};
const ready = (route: RouteShape, visited: string[]) => [...stopProgress(route, new Set(visited))].filter(([, p]) => p.stage === "ready").map(([c]) => c);

describe("章节路线:开放、去过、错过", () => {
  it("A - (B - C, D) - E:走完哪些,接下来能去哪些", () => {
    expect(ready(voyage, ["a"])).toEqual(["b", "d"]);
    expect(ready(voyage, ["a", "d"])).toEqual(["b", "e"]);
    expect(ready(voyage, ["a", "b"])).toEqual(["c", "d"]);
    expect(ready(voyage, ["a", "b", "d"])).toEqual(["c", "e"]);
    expect(ready(voyage, ["a", "b", "c", "d"])).toEqual(["e"]);
    expect(ready(voyage, ["a", "d", "e"])).toEqual([]);
  });

  it("进了 E,排在前面还没去的就错过;去 E 之前能说出会关掉哪几处", () => {
    expect([...missedStops(voyage, new Set(["a", "d", "e"]))].sort()).toEqual(["b", "c"]);
    expect(closedByGoing(voyage, new Set(["a", "d"]), "e")).toEqual(["b", "c"]);
    expect(closedByGoing(voyage, new Set(["a", "d"]), "b")).toEqual([]);
  });

  it("全部走完才开、至少走完几处才开;走了几处还不够时说得出还差几处", () => {
    const all: RouteShape = { ...voyage, stops: voyage.stops.map((s) => (s.chapter === "e" ? { ...s, open: "all" as const } : s)) };
    expect(ready(all, ["a", "d"])).toEqual(["b"]);
    expect(stopProgress(all, new Set(["a", "d"])).get("e")).toEqual({ stage: "partial", short: 1 });
    expect(ready(all, ["a", "b", "c", "d"])).toEqual(["e"]);
    const two: RouteShape = { stops: [{ chapter: "a" }, { chapter: "b" }, { chapter: "c" }, { chapter: "d" }, { chapter: "e", open: 2 }], links: ["b", "c", "d"].flatMap((c) => [{ from: "a", to: c }, { from: c, to: "e" }]) };
    expect(ready(two, ["a", "b"])).toEqual(["c", "d"]);
    expect(ready(two, ["a", "b", "d"])).toEqual(["c", "e"]);
    // 要的处数比前面的章还多:按前面的章数算,不会永远打不开
    expect(ready({ stops: [{ chapter: "a" }, { chapter: "b", open: 5 }], links: [{ from: "a", to: "b" }] }, ["a"])).toEqual(["b"]);
  });

  it("到一章时的来路:并排的几处能换先后,所以不只从直接接着的那章过来;哪些一定去过、哪些不一定", () => {
    const at = routeArrivals(voyage, "a");
    expect(at.get("a")).toEqual({ from: [], sure: [], maybe: [] });
    expect(at.get("d")).toEqual({ from: ["a", "b", "c"], sure: ["a"], maybe: ["b", "c"] });
    expect(at.get("c")).toEqual({ from: ["b", "d"], sure: ["a", "b"], maybe: ["d"] });
    expect(at.get("e")).toEqual({ from: ["c", "d", "b"].sort(), sure: ["a"], maybe: ["b", "c", "d"] });
    const all: RouteShape = { ...voyage, stops: voyage.stops.map((s) => (s.chapter === "e" ? { ...s, open: "all" as const } : s)) };
    expect(routeArrivals(all, "a").get("e")).toEqual({ from: ["c", "d"], sure: ["a", "b", "c", "d"], maybe: [] });
    expect(routeArrivals(voyage, undefined).size).toBe(0);
  });

  it("并排的章很多、先后算不完时:不在它后面的都算可能去过,一秒内算完", () => {
    const many = Array.from({ length: 28 }, (_, i) => `p${i}`);
    const wide: RouteShape = { stops: ["a", ...many, "z"].map((chapter) => ({ chapter, ...(chapter === "z" ? { open: "all" as const } : {}) })), links: many.flatMap((c) => [{ from: "a", to: c }, { from: c, to: "z" }]) };
    const began = Date.now();
    const at = routeArrivals(wide, "a");
    expect(Date.now() - began).toBeLessThan(1000);
    expect(at.get("p3")).toMatchObject({ sure: ["a"], maybe: many.filter((c) => c !== "p3") });
    expect(at.get("z")!.from).toHaveLength(29);
  });

  it("绕成的圈一组一组给", () => {
    expect(routeCycles(voyage)).toEqual([]);
    expect(routeCycles({ stops: voyage.stops, links: [...voyage.links, { from: "c", to: "b" }] })).toEqual([["b", "c"]]);
  });
});

/** 图上每章一到两幕:a1→a2,b1、c1、d1,e1→结局 fin */
const graph: Graph = {
  nodes: [
    { id: "start", kind: "start" },
    ...["a1", "a2", "b1", "c1", "d1", "e1"].map((s) => ({ id: `n_${s}`, kind: "shot" as const, shot: s })),
    { id: "n_fin", kind: "ending", shot: "fin" },
  ],
  edges: [
    { from: "start", to: "n_a1" },
    { from: "n_a1", to: "n_a2" },
    { from: "n_e1", to: "n_fin" },
  ],
};
const shots: Record<string, RouteShot> = {
  a1: { chapter: "a" }, a2: { chapter: "a" }, b1: { chapter: "b" }, c1: { chapter: "c" }, d1: { chapter: "d" }, e1: { chapter: "e" }, fin: { chapter: "e" },
};
const shotOf = (id: string) => shots[id];
const stops = (over: Partial<ChapterRoute> = {}): ChapterRoute => ({ on: true, stops: voyage.stops.map((s) => ({ chapter: s.chapter })), links: [...voyage.links], ...over });

describe("章节路线与分支图的接口", () => {
  it("本章开头:作者选的优先,没选时唯一像开头的那一幕;故事开头所在的章从「开始」接的那一幕进", () => {
    expect([...routeEntries(graph, voyage, shotOf)]).toEqual([["a", "a1"], ["b", "b1"], ["c", "c1"], ["d", "d1"], ["e", "e1"]]);
    const two = { ...graph, nodes: [...graph.nodes, { id: "n_b2", kind: "shot" as const, shot: "b2" }] };
    const of = (id: string) => (id === "b2" ? { chapter: "b" } : shotOf(id));
    expect(routeEntries(two, voyage, of).has("b")).toBe(false);
    expect(routeEntries(two, { ...voyage, stops: [{ chapter: "b", entry: "b2" }] }, of).get("b")).toBe("b2");
    // 选过的那一幕已经不归这一章:当作没选
    expect(routeEntries(graph, { ...voyage, stops: [{ chapter: "b", entry: "c1" }] }, shotOf).get("b")).toBe("b1");
  });

  it("像开头的不止一幕:先看别的章原来接到哪一幕,再放下孤零零的;还分不出就不猜", () => {
    const add = (nodes: string[], edges: Array<[string, string]>): Graph => ({
      nodes: [...graph.nodes, ...nodes.map((s) => ({ id: `n_${s}`, kind: "shot" as const, shot: s }))],
      edges: [...graph.edges, ...edges.map(([from, to]) => ({ from: `n_${from}`, to: `n_${to}` }))],
    });
    const of = (id: string) => (id.startsWith("b") ? { chapter: "b" } : shotOf(id));
    const entry = (g: Graph, look = of) => routeEntries(g, voyage, look).get("b");
    // b1→b2,再加一幕还没接的 b3;b1→b2 改用选项跳也一样
    expect(entry(add(["b2", "b3"], [["b1", "b2"]]))).toBe("b1");
    expect(entry(add(["b2", "b3"], []), (id) => (id === "b2" ? { chapter: "b", choices: [{ options: [{ goto: "b1" }] }] } : of(id)))).toBe("b2");
    // 上一章原来接着谁就是谁:第一幕改成本章结束、后面几幕断开了也不变
    expect(entry(add(["b2", "b3"], [["a2", "b1"], ["b2", "b3"]]))).toBe("b1");
    // 两串都接得好好的
    expect(entry(add(["b2", "b3", "b4"], [["b1", "b2"], ["b3", "b4"]]))).toBeUndefined();
    expect(entry(add(["b2", "b3", "b4"], [["b1", "b2"], ["b3", "b4"], ["a2", "b3"]]))).toBe("b3");
  });

  it("本章结束:走完没有下一幕的,和无条件接到另一章开头的;带守卫的、选项跳走的照旧按剧情走", () => {
    const entries = routeEntries(graph, voyage, shotOf);
    expect(chapterExits(graph, entries, shotOf).map((x) => x.shot)).toEqual(["a2", "b1", "c1", "d1"]);
    const wired: Graph = { ...graph, edges: [...graph.edges, { from: "n_a2", to: "n_b1" }, { from: "n_d1", to: "n_e1", guard: { var: "x", op: "eq", value: true } }, { from: "n_d1", to: "n_c1" }] };
    expect(chapterExits(wired, entries, shotOf).map((x) => x.shot)).toEqual(["a2", "b1", "c1", "d1"]);
    expect(directJumps(wired, shotOf)).toEqual([{ shot: "d1", from: "d", to: "e" }]);
    const jumped = (id: string): RouteShot | undefined => (id === "a2" ? { chapter: "a", choices: [{ options: [{ goto: "b1" }, { goto: "d1" }] }] } : shotOf(id));
    expect(chapterExits(graph, entries, jumped).map((x) => x.shot)).toEqual(["b1", "c1", "d1"]);
    expect(directJumps(graph, jumped)).toEqual([{ shot: "a2", from: "a", to: "b", option: true }, { shot: "a2", from: "a", to: "d", option: true }]);
  });

  it("路线带来的下一幕:本章结束 → 后面各章的开头", () => {
    expect([...routeHops(graph, voyage, shotOf)]).toEqual([["a2", ["b1", "d1"]], ["b1", ["c1"]], ["c1", ["e1"]], ["d1", ["e1"]]]);
    expect(routeHops(graph, undefined, shotOf).size).toBe(0);
  });

  it("画进分支图:接到下一章的连线换成通往后面各站的,带上开启条件;章内的、带守卫的不动", () => {
    const trust = { var: "trust", op: "gte" as const, value: 2 };
    const guard = { var: "seen", op: "eq" as const, value: true };
    const g: Graph = { ...graph, edges: [...graph.edges, { from: "n_a2", to: "n_e1", guard }, { from: "n_a2", to: "n_c1" }] };
    const gated = { ...voyage, stops: voyage.stops.map((s) => (s.chapter === "d" ? { ...s, condition: trust } : s)) };
    const added = routeGraph(g, gated, shotOf).edges.filter((e) => !graph.edges.some((x) => x.from === e.from && x.to === e.to));
    expect(added).toEqual([
      { from: "n_a2", to: "n_e1", guard },
      { from: "n_a2", to: "n_b1" },
      { from: "n_a2", to: "n_d1", guard: trust },
      { from: "n_b1", to: "n_c1" },
      { from: "n_c1", to: "n_e1" },
      { from: "n_d1", to: "n_e1" },
    ]);
    expect(routeGraph(g, undefined, shotOf)).toBe(g);
  });
});

describe("第一次打开与收拾", () => {
  const chain: Graph = { ...graph, edges: [...graph.edges, { from: "n_a2", to: "n_b1" }, { from: "n_b1", to: "n_c1" }] };
  it("按现在的走法连好;往回接的不连;没人接的章接在前一章后面", () => {
    expect(defaultRoute(chain, ["a", "b", "c", "d", "e", "empty"], shotOf)).toEqual({
      on: true,
      stops: ["a", "b", "c", "d", "e"].map((chapter) => ({ chapter })),
      links: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }, { from: "d", to: "e" }],
    });
    const back: Graph = { ...chain, edges: [...chain.edges, { from: "n_c1", to: "n_a1" }] };
    expect(defaultRoute(back, ["a", "b", "c"], shotOf).links).toEqual([{ from: "a", to: "b" }, { from: "b", to: "c" }]);
  });

  it("原来接到下一章中间的一幕:把那一幕写成本章开头,走法不变", () => {
    const g: Graph = { ...graph, nodes: [...graph.nodes, { id: "n_b0", kind: "shot", shot: "b0" }], edges: [...graph.edges, { from: "n_b0", to: "n_b1" }, { from: "n_a2", to: "n_b1" }] };
    const of = (id: string) => (id === "b0" ? { chapter: "b" } : shotOf(id));
    expect(defaultRoute(g, ["a", "b"], of).stops).toEqual([{ chapter: "a" }, { chapter: "b", entry: "b1" }]);
  });

  it("去掉已删的章、断头和重复的连线、不归这一章的开头", () => {
    const dirty: ChapterRoute = {
      on: true,
      stops: [{ chapter: "a" }, { chapter: "b", entry: "c1", teaser: "一句" }, { chapter: "gone" }],
      links: [{ from: "a", to: "b" }, { from: "a", to: "b" }, { from: "b", to: "gone" }, { from: "a", to: "a" }],
    };
    const mapped: ChapterRoute = {
      ...dirty,
      look: "map",
      map: { here: "这里", picture: { assetId: "m1" }, legs: [{ from: "a", to: "b", via: [{ x: 0.5, y: 0.2 }] }, { from: "b", to: "a", via: [{ x: 0.1, y: 0.1 }] }, { from: "a", to: "gone", via: [{ x: 0, y: 0 }] }] },
    };
    expect(cleanRoute(mapped, { chapterIds: new Set(["a", "b"]), graph, shotOf }).map).toEqual({ here: "这里", picture: { assetId: "m1" }, legs: [{ from: "a", to: "b", via: [{ x: 0.5, y: 0.2 }] }] });
    expect(routePictures({ ...mapped, stops: [{ chapter: "a", picture: { assetId: "p1" } }, { chapter: "b" }] })).toEqual(["p1", "m1"]);
    expect(cleanRoute(dirty, { chapterIds: new Set(["a", "b"]), graph, shotOf })).toEqual({ on: true, stops: [{ chapter: "a" }, { chapter: "b", teaser: "一句" }], links: [{ from: "a", to: "b" }] });
  });
});

describe("路线走不通的地方", () => {
  const titles: Record<string, string> = { a: "登船", b: "海底森林", c: "沉船", d: "采珠场", e: "亚特兰蒂斯" };
  const input = (route: ChapterRoute, g: Graph = graph) => ({
    storylines: [{ id: "main", title: "主线", graph: g, route }],
    shots: Object.entries(shots).map(([id, s]) => ({ id, title: id, ...s, choices: [] })),
    chapters: Object.entries(titles).map(([id, title]) => ({ id, title })),
  });
  const brief = (route: ChapterRoute, g?: Graph) => routeProblems(input(route, g)).map((p) => [p.title, p.target]);

  it("接好的没有问题,本章结束不算断头;关着的不查", () => {
    expect(brief(stops())).toEqual([]);
    expect(deadEnds(input(stops()))).toEqual([]);
    expect(deadEnds(input(stops({ on: false }))).map((p) => p.title)).toEqual(["「a2」后面断了"]);
    expect(brief(stops({ on: false, links: [] }))).toEqual([]);
  });

  it("没有开头、没有下一章、绕圈、谁也进不去", () => {
    const two: Graph = { ...graph, nodes: [...graph.nodes, { id: "n_c1b", kind: "shot", shot: "c1b" }] };
    const withTwo = { ...input(stops(), two), shots: [...input(stops()).shots, { id: "c1b", title: "c1b", chapter: "c", choices: [] }] };
    expect(routeProblems(withTwo).map((p) => p.title)).toEqual(["「沉船」没有开头"]);
    expect(brief(stops({ links: voyage.links.filter((l) => l.from !== "d") }))).toEqual([["「采珠场」没有下一章", { kind: "route", storyline: "main", chapter: "d" }]]);
    expect(brief(stops({ links: [...voyage.links, { from: "c", to: "b" }] }))).toEqual([["路线绕成了圈", { kind: "route", storyline: "main", chapter: "b" }]]);
    expect(brief(stops({ links: voyage.links.filter((l) => l.to !== "d") }))).toEqual([["「采珠场」谁也进不去", { kind: "route", storyline: "main", chapter: "d" }]]);
    expect(brief(stops({ stops: voyage.stops.filter((s) => s.chapter !== "a").map((s) => ({ chapter: s.chapter })) }))[0]).toEqual(["「登船」不在路线上", { kind: "route", storyline: "main" }]);
  });

  it("归章检查沿着路线往后走;开启条件引用的变量要声明过", () => {
    const project = {
      storylines: [{ id: "main", graph, route: stops() }],
      shots: Object.keys(shots).map((id) => ({ id, title: id, beats: [], choices: [], effects: [], ...(id === "e1" ? {} : { chapter: shots[id]!.chapter }) })),
      chapters: Object.entries(titles).map(([id, title]) => ({ id, title })),
    } as unknown as Project;
    // e1 没归章:路线走不到它(本章开头定不下来),它后面的 fin 也走不到
    expect(chapterCoverageIssues({ ...project, storylines: [{ id: "main", graph: { ...graph, edges: [...graph.edges, { from: "n_d1", to: "n_e1" }] }, route: stops() }] }).map((i) => i.at)).toEqual(["shots.e1.chapter"]);
    const gated = stops({ stops: [{ chapter: "a" }, { chapter: "b", condition: { var: "trust", op: "gte", value: 2 } }] });
    expect(validateRoute(gated, [])).toHaveLength(1);
    expect(validateRoute(gated, [{ key: "trust", type: "number", initial: 0 }])).toEqual([]);
  });
});

describe("条件里写「去过某章」", () => {
  const shot = (condition: unknown) =>
    Shot.parse({
      id: "s1", beats: [{ id: "beat_1", description: "开场" }],
      choices: [{ id: "card", anchorBeat: "beat_1", options: [{ id: "o1", label: "走开" }, { id: "o2", label: "提起那艘船", condition }] }],
    });

  it("读得进来,要写清去过还是没去过;章删掉了查得出来,不给章的名单就不查", () => {
    const s = shot({ all: [{ visited: "ch_wreck", value: true }, { visited: "ch_gone", value: false }] });
    const ctx = { variables: [], shotIds: new Set(["s1"]) };
    expect(validateShotChoices(s, ctx)).toEqual([]);
    expect(validateShotChoices(s, { ...ctx, chapterIds: new Set(["ch_wreck"]) }).map((i) => i.message)).toEqual(['条件里要去过的章节 "ch_gone" 不存在']);
    expect(Condition.safeParse({ visited: "ch_wreck" }).success).toBe(false);
  });

  it("发布前的说法不露标识", () => {
    const p = describeIssue({ at: "chapters.ch1.recap.quotes[0].condition", message: '条件里要去过的章节 "ch_gone" 不存在' }, { codex: [], storylines: [], shots: [], chapters: [] });
    expect(p).toMatchObject({ title: "章节结算里有个条件要去过一章，那一章已经删掉了", action: "去改这里", target: { kind: "chapters" } });
  });
});
