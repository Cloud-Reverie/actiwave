import { describe, expect, it } from "vitest";
import { varKeyOf, type Beat, type GraphEdge } from "@actiwave/dsl";
import {
  deserialize,
  newGame,
  peekNextBeat,
  peekRoute,
  serialize,
  transition,
  type EngineEvent,
  type PlayBundle,
  type PlayRoute,
  type PlayShot,
  type RouteCommand,
  type StepResult,
} from "./engine";
import { applyBundleLocalization } from "./localize";
import { checkpointFor, emptyProgress, mergeProgress, normalizeProgress, recordProgress, type PlayProgress } from "./progress";
import { choiceBefore, forkVoyage, MAX_VOYAGES, parkVoyage, resumeVoyage } from "./voyage";

const beat = (id: string, videoUrl?: string): Beat & { videoUrl?: string } => ({
  id, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "", ...(videoUrl ? { videoUrl } : {}),
});

/** 登船 a - (森林 b - 沉船 c, 采珠场 d) - 亚特兰蒂斯 e;图书室 lib 要信任 ≥ 2;b、d 里各能攒 1 点信任 */
const voyage = (over: Partial<PlayRoute> = {}): PlayRoute => ({
  stops: [
    { chapter: "a", entry: "a1" },
    { chapter: "b", entry: "b1", teaser: "去他的猎场" },
    { chapter: "c", entry: "c1" },
    { chapter: "d", entry: "d1" },
    { chapter: "lib", entry: "lib1", condition: { var: "trust", op: "gte", value: 2 }, lockedHint: "尼莫还不够信任你" },
    { chapter: "e", entry: "e1" },
  ],
  links: [
    { from: "a", to: "b" }, { from: "a", to: "d" }, { from: "a", to: "lib" }, { from: "b", to: "c" },
    { from: "c", to: "e" }, { from: "d", to: "e" }, { from: "lib", to: "e" },
  ],
  ...over,
});

function bundle(route: PlayRoute | null = voyage(), edges: GraphEdge[] = []): PlayBundle {
  const shot = (id: string, chapter: string, extra: Partial<PlayShot> = {}): PlayShot => ({ id, title: id, chapter, beats: [beat(`${id}_b`, `/v/${id}.mp4`)], choices: [], effects: [], ...extra });
  const trust = [{ key: "trust", op: "add" as const, value: 1 }];
  const ids = ["a1", "a2", "b1", "c1", "d1", "lib1", "e1"];
  return {
    schemaVersion: 1,
    meta: { title: "海底两万里" },
    variables: [{ key: "trust", type: "number", initial: 0 }],
    codex: [{ id: "nemo", name: "尼莫", type: "character" }],
    storylines: [{
      id: "main",
      graph: {
        nodes: [{ id: "s", kind: "start" }, ...ids.map((x) => ({ id: `n_${x}`, kind: "shot" as const, shot: x })), { id: "n_fin", kind: "ending", shot: "fin" }],
        edges: [{ from: "s", to: "n_a1" }, { from: "n_a1", to: "n_a2" }, { from: "n_e1", to: "n_fin" }, ...edges],
      },
      ...(route ? { route } : {}),
    }],
    shots: {
      a1: shot("a1", "a"), a2: shot("a2", "a"), b1: shot("b1", "b", { effects: trust }), c1: shot("c1", "c"), d1: shot("d1", "d", { effects: trust }),
      lib1: shot("lib1", "lib"), e1: shot("e1", "e"), fin: shot("fin", "e"),
    },
    chapters: [
      { id: "a", title: "登船", coverUrl: "/c/a.jpg", recap: { event: "上了船", quotes: [{ speaker: "nemo", text: "欢迎。" }] } },
      { id: "b", title: "森林" }, { id: "c", title: "沉船" }, { id: "d", title: "采珠场" }, { id: "lib", title: "图书室" }, { id: "e", title: "亚特兰蒂斯" },
    ],
  };
}

const A = { type: "ADVANCE" } as const;
const C = { type: "CONTINUE" } as const;
const go = (chapter: string) => ({ type: "SELECT_CHAPTER", chapter }) as const;
function play(b: PlayBundle, events: EngineEvent[], from: StepResult = newGame(b)): StepResult[] {
  const out = [from];
  for (const e of events) out.push(transition(out[out.length - 1]!.state, e, b));
  return out;
}
const last = (steps: StepResult[]) => steps[steps.length - 1]!;
const kinds = (steps: StepResult[]) =>
  steps.map((s) => s.commands.map((c) => (c.type === "RENDER_BEAT" ? `beat:${c.shot}` : c.type === "SHOW_RECAP" ? `recap:${c.chapter}:${c.after}` : c.type)).join(","));
const routeOf = (s: StepResult) => s.commands[0] as RouteCommand;
const states = (s: StepResult) => Object.fromEntries(routeOf(s).stops.map((x) => [x.chapter, x.state]));

describe("章节路线(ADR-095)", () => {
  it("一章走完:先出本章结算,再到选路页;没连到的不带章名,锁着的带提示,已说出会错过什么", () => {
    const b = bundle();
    const steps = play(b, [A, A, C]);
    expect(kinds(steps)).toEqual(["beat:a1", "beat:a2", "recap:a:route", "SHOW_ROUTE"]);
    expect(steps[2]!.commands[0]).not.toHaveProperty("nextChapter");
    expect(last(steps).state).toMatchObject({ phase: "route", position: { shot: "a2", beatIndex: 0 }, visitedChapters: ["a"], settledChapters: ["a"] });
    expect(last(steps).commands).toEqual([{
      type: "SHOW_ROUTE", storylineId: "main", from: "a", walked: [{ chapter: "a", title: "登船" }],
      stops: [
        { chapter: "a", state: "visited", title: "登船", pictureUrl: "/c/a.jpg" },
        { chapter: "b", state: "open", title: "森林", teaser: "去他的猎场" },
        { chapter: "c", state: "ahead" },
        { chapter: "d", state: "open", title: "采珠场" },
        { chapter: "lib", state: "locked", title: "图书室", hint: "尼莫还不够信任你" },
        { chapter: "e", state: "ahead" },
      ],
    }]);
  });

  it("走完采珠场:森林和亚特兰蒂斯都能去;去亚特兰蒂斯会错过森林、图书室和一处没露面的;去了以后这几处关上", () => {
    const b = bundle();
    const at = last(play(b, [A, A, C, go("d"), A]));
    expect(states(at)).toEqual({ a: "visited", b: "open", c: "ahead", d: "visited", lib: "locked", e: "open" });
    expect(routeOf(at).stops.find((s) => s.chapter === "e")!.closes).toEqual({ chapters: ["b", "lib"], hidden: 1 });
    expect(routeOf(at).stops.find((s) => s.chapter === "b")).not.toHaveProperty("closes");
    expect(kinds(play(b, [go("e"), A, A], at)).slice(1)).toEqual(["beat:e1", "beat:fin", "END"]);
  });

  it("开启条件每次到选路页重新看:攒够信任图书室就开了;锁着、去过、没露面的都选不了", () => {
    const b = bundle();
    const first = last(play(b, [A, A, C]));
    for (const c of ["lib", "a", "c", "e", "nope"]) expect(transition(first.state, go(c), b)).toEqual({ state: first.state, commands: [] });
    const at = last(play(b, [go("d"), A, go("b"), A], first));
    expect(states(at)).toMatchObject({ lib: "open", c: "open", e: "open" });
    expect(at.state.vars[varKeyOf(undefined, "trust")]).toBe(2);
  });

  it("结算页提一句新开的去处:原来能去的还在时才提,读档回来一样", () => {
    const base = bundle();
    const b: PlayBundle = { ...base, chapters: base.chapters!.map((c) => ({ ...c, recap: { event: c.id, quotes: [] } })) };
    const steps = play(b, [A, A, C, go("d"), A]);
    expect(steps[2]!.commands[0]).not.toHaveProperty("opened");
    expect(last(steps).commands[0]).toMatchObject({ type: "SHOW_RECAP", chapter: "d", after: "route", opened: [{ chapter: "e", title: "亚特兰蒂斯" }] });
    expect(deserialize(serialize(last(steps).state), b)!.commands).toEqual(last(steps).commands);
  });

  it("完全不显示的特殊章节:条件没到时不下发,也不会因为它停在选路页;提醒里只算处数", () => {
    const route = voyage();
    route.stops[4] = { ...route.stops[4]!, lockedDisplay: "hide" };
    const b = bundle(route);
    const at = last(play(b, [A, A, C, go("d"), A]));
    expect(states(at)).not.toHaveProperty("lib");
    expect(routeOf(at).stops.find((s) => s.chapter === "e")!.closes).toEqual({ chapters: ["b"], hidden: 2 });
  });

  it("只有一章可去、也没有锁着给人看的:直接进,不停在选路页", () => {
    const chain = bundle({ stops: ["a", "b", "c", "d", "e"].map((chapter) => ({ chapter, entry: `${chapter}1` })), links: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }, { from: "d", to: "e" }] });
    const steps = play(chain, [A, A, C, A, A, A, A, A]);
    expect(kinds(steps)).toEqual(["beat:a1", "beat:a2", "recap:a:next", "beat:b1", "beat:c1", "beat:d1", "beat:e1", "beat:fin", "END"]);
    expect(steps[2]!.commands[0]).toMatchObject({ nextChapter: "b" });
  });

  it("要全部走完才开的章:走了一处还不够时锁着,说还差几处", () => {
    const route = voyage();
    route.stops[5] = { ...route.stops[5]!, open: 2 };
    const at = last(play(bundle(route), [A, A, C, go("d"), A]));
    expect(routeOf(at).stops.find((s) => s.chapter === "e")).toMatchObject({ state: "locked", short: 1 });
  });

  it("画布上无条件接到下一章开头的连线就是本章结束;带守卫的、选项跳走的照旧直接走", () => {
    const plain = bundle(voyage(), [{ from: "n_a2", to: "n_b1" }]);
    expect(kinds(play(plain, [A, A, C])).at(-1)).toBe("SHOW_ROUTE");
    const guarded = bundle(voyage(), [{ from: "n_a2", to: "n_b1", guard: { var: "trust", op: "eq", value: 0 } }]);
    expect(kinds(play(guarded, [A, A, C])).slice(2)).toEqual(["recap:a:next", "beat:b1"]);
    const jump = bundle();
    jump.shots.a2!.choices = [{ id: "c", anchorBeat: "a2_b", narration: "", options: [{ id: "o", label: "直奔采珠场", effects: [], goto: "d1" }] }];
    expect(kinds(play(jump, [A, A, { type: "SELECT_OPTION", optionId: "o" }, C])).slice(2)).toEqual(["SHOW_CHOICES", "recap:a:next", "beat:d1"]);
  });

  it("留着的老连线不会让人又玩一遍去过的章:先去采珠场,再走森林、沉船,走完沉船去的是亚特兰蒂斯", () => {
    const old = bundle(voyage(), [{ from: "n_a2", to: "n_b1" }, { from: "n_b1", to: "n_c1" }, { from: "n_c1", to: "n_d1" }, { from: "n_d1", to: "n_lib1" }]);
    const steps = play(old, [A, A, C, go("d"), A, go("b"), A]);
    expect(states(last(play(old, [A, A, C, go("d"), A])))).toMatchObject({ b: "open", d: "visited", e: "open" });
    // 走完森林:沉船、亚特兰蒂斯、图书室(攒够 2 点信任)都能去
    expect(states(last(steps))).toMatchObject({ c: "open", lib: "open", e: "open" });
    const wreck = last(play(old, [go("c"), A], last(steps)));
    expect(wreck.commands[0]!.type).toBe("SHOW_ROUTE");
    expect(states(wreck)).toMatchObject({ d: "visited", e: "open" });
  });

  it("一章都去不了:草稿里按断头路处理,不会卡在空的选路页;没定开头的章不出现", () => {
    expect(kinds(play(bundle(voyage({ links: [] })), [A, A])).at(-1)).toBe("END");
    const route = voyage();
    delete route.stops[1]!.entry;
    expect(states(last(play(bundle(route), [A, A, C])))).toMatchObject({ d: "open" });
    expect(states(last(play(bundle(route), [A, A, C])))).not.toHaveProperty("b");
  });

  it("存档能停在选路页:读回来是同一页;路线关掉以后回到刚走完的那一幕,接着往下走", () => {
    const b = bundle();
    const at = last(play(b, [A, A, C, go("d"), A]));
    const save = JSON.parse(JSON.stringify(serialize(at.state)));
    expect(deserialize(save, b)).toEqual(at);
    const recap = last(play(b, [A, A]));
    expect(deserialize(JSON.parse(JSON.stringify(serialize(recap.state))), b)).toEqual(recap);
    const off = bundle(null, [{ from: "n_d1", to: "n_e1" }]);
    expect(deserialize(save, off)!.commands[0]).toMatchObject({ type: "RENDER_BEAT", shot: "d1" });
  });

  it("预取:要玩家选的给各章的开头,只有一章可去的就是下一拍", () => {
    const b = bundle();
    const at = last(play(b, [A]));
    expect(peekNextBeat(at.state, b)).toBeNull();
    expect(peekRoute(at.state, b).map((x) => x.videoUrl)).toEqual(["/v/b1.mp4", "/v/d1.mp4"]);
    const only = bundle({ stops: [{ chapter: "a", entry: "a1" }, { chapter: "b", entry: "b1" }], links: [{ from: "a", to: "b" }] });
    expect(peekNextBeat(last(play(only, [A])).state, only)).toMatchObject({ shotId: "b1", videoUrl: "/v/b1.mp4" });
    expect(peekRoute(at.state, bundle(null))).toEqual([]);
  });

  it("没有路线的作品零差异:走完没有下一幕按结局处理", () => {
    expect(kinds(play(bundle(null), [A, A]))).toEqual(["beat:a1", "beat:a2", "END"]);
  });

  it("进度:从选路页走的那一步也记下来;从某一幕重来,选路页还是当时的样子", () => {
    const b = bundle();
    let cur = newGame(b);
    let progress = recordProgress(emptyProgress(), null, { type: "START" }, cur.state, b);
    for (const e of [A, A, C, go("d"), A, go("b"), A] as EngineEvent[]) {
      const next = transition(cur.state, e, b);
      progress = recordProgress(progress, cur.state, e, next.state, b);
      cur = next;
    }
    expect(progress.takenLinks).toEqual(["main|s->n_a1", "main|n_a1->n_a2", "main|n_a2->n_d1", "main|n_d1->n_b1"]);
    expect(progress.recaps).toHaveProperty("a");
    const replay = checkpointFor(progress, b, "d1")!;
    expect(states(last(play(b, [A], { state: replay, commands: [] })))).toMatchObject({ a: "visited", d: "visited", b: "open", lib: "locked" });
  });

  it("换语言:标题、一句话、锁着时的提示跟着换", () => {
    const en: Record<string, string> = {
      "storyline/main/route/title": "Where next",
      "storyline/main/route/b/teaser": "Hunt with him",
      "storyline/main/route/lib/hint": "Nemo does not trust you yet",
      "chapter/b/title": "Forest",
    };
    Object.assign(en, { "storyline/main/route-map/here": "The Nautilus", "storyline/main/route-map/aside": "On board" });
    const shown = applyBundleLocalization(bundle(voyage({ title: "接下来去哪", map: { here: "鹦鹉螺号在这里", aside: "就在船上" } })), (key) => en[key]);
    const view = routeOf(last(play(shown, [A, A, C])));
    expect(view.title).toBe("Where next");
    expect(view.map).toEqual({ here: "The Nautilus", aside: "On board" });
    expect(view.stops.find((s) => s.chapter === "b")).toMatchObject({ title: "Forest", teaser: "Hunt with him" });
    expect(view.stops.find((s) => s.chapter === "lib")).toMatchObject({ hint: "Nemo does not trust you yet" });
  });
});

describe("地图式选路页(ADR-095)", () => {
  const spots: Record<string, { x: number; y: number }> = { a: { x: 0.7, y: 0.36 }, b: { x: 0.9, y: 0.33 }, c: { x: 0.8, y: 0.65 } };
  const mapped = (over: Partial<PlayRoute> = {}) => {
    const base = voyage({ map: { pictureUrl: "/m.webp", here: "鹦鹉螺号在这里" }, ...over });
    return bundle({ ...base, stops: base.stops.map((s) => ({ ...s, ...(spots[s.chapter] ? { spot: spots[s.chapter]! } : {}) })) });
  };

  it("地图上的位置随指令下发;没露面的只有位置,不带章名;选了卡片时一样都不带", () => {
    const view = routeOf(last(play(mapped(), [A, A, C])));
    expect(view.map).toEqual({ pictureUrl: "/m.webp", here: "鹦鹉螺号在这里" });
    expect(view.stops.find((s) => s.chapter === "b")).toMatchObject({ state: "open", spot: spots.b });
    expect(view.stops.find((s) => s.chapter === "c")).toEqual({ chapter: "c", state: "ahead", spot: spots.c });
    expect(view.stops.find((s) => s.chapter === "d")).not.toHaveProperty("spot");
    const cards = routeOf(last(play(mapped({ map: undefined }), [A, A, C])));
    expect(cards).not.toHaveProperty("map");
    expect(cards.stops.some((s) => "spot" in s)).toBe(false);
  });

  it("作者关掉「要错过别处时先提醒」:照样能去,不再说会错过什么", () => {
    const at = last(play(mapped({ warn: false }), [A, A, C, go("d"), A]));
    expect(routeOf(at).stops.find((s) => s.chapter === "e")).toMatchObject({ state: "open" });
    expect(routeOf(at).stops.some((s) => s.closes)).toBe(false);
  });
});

describe("走过的路线(ADR-095)", () => {
  /** 边玩边记进度,时间每步走一分钟 */
  function sail(b: PlayBundle, run: string, events: EngineEvent[], progress: PlayProgress = emptyProgress(), from: StepResult = newGame(b, run)) {
    let clock = Date.parse(progress.voyages?.[0]?.at ?? "2026-01-01T00:00:00.000Z");
    const now = () => new Date((clock += 60_000)).toISOString();
    let cur = from;
    let p = recordProgress(progress, null, { type: "START" }, cur.state, b, now);
    for (const e of events) {
      const next = transition(cur.state, e, b);
      p = recordProgress(p, cur.state, e, next.state, b, now);
      cur = next;
    }
    return { progress: p, at: cur, now };
  }
  const toE = [A, A, C, go("d"), A, go("e"), A, A] as EngineEvent[];

  it("一局一条:按先后记去过的章、每次选路时的样子、到了哪个结局;同一处来回看不多记", () => {
    const b = bundle();
    const { progress } = sail(b, "r1", toE);
    expect(progress.voyages).toHaveLength(1);
    expect(progress.voyages![0]).toMatchObject({ run: "r1", line: "main", chapters: ["a", "d", "e"], ending: "fin" });
    expect(Object.keys(progress.voyages![0]!.leaves)).toEqual(["a", "d"]);
    const mid = sail(b, "r1", [A, A, C]);
    const again = transition(mid.at.state, { type: "ADVANCE" }, b);
    expect(recordProgress(mid.progress, mid.at.state, A, again.state, b).voyages).toBe(mid.progress.voyages);
    // 没有路线的作品、没有编号的旧存档不记
    expect(sail(bundle(null), "r1", [A, A]).progress).not.toHaveProperty("voyages");
    expect(recordProgress(emptyProgress(), null, { type: "START" }, newGame(b).state, b)).not.toHaveProperty("voyages");
  });

  it("从那次选路重来:回到当时的选路页,变量是当时的;另开的一局带着之前的路,原来那局不动、能接着玩", () => {
    const b = bundle();
    const first = sail(b, "r1", [A, A, C, go("d"), A, go("e")]);
    const old = first.progress.voyages![0]!;
    // e 之前那次选路(刚走完采珠场,信任 1):图书室还锁着,森林还能去
    const back = choiceBefore(old, "e", b)!;
    expect(back.state).toMatchObject({ phase: "route", vars: { [varKeyOf(undefined, "trust")]: 1 }, visitedChapters: ["a", "d"] });
    expect(states(back)).toMatchObject({ b: "open", e: "open", lib: "locked" });
    const parked = parkVoyage(first.progress.voyages, first.at.state);
    const fork = forkVoyage(parked, back.state, "r2", b, first.now);
    expect(fork.state.run).toBe("r2");
    expect(fork.voyages!.map((v) => [v.run, v.chapters.join("-"), Boolean(v.parked)])).toEqual([["r2", "a-d", false], ["r1", "a-d-e", true]]);
    // 新的一局去森林:信任攒到 2,图书室开了;原来那局的记录没变
    const second = sail(b, "r2", [go("b"), A], { ...first.progress, voyages: fork.voyages }, { state: fork.state, commands: [] });
    expect(states(second.at)).toMatchObject({ lib: "open", c: "open" });
    expect(second.progress.voyages!.map((v) => [v.run, v.chapters.join("-")])).toEqual([["r2", "a-d-b"], ["r1", "a-d-e"]]);
    expect(Object.keys(second.progress.voyages![0]!.leaves)).toEqual(["a", "d", "b"]);
    // 接着玩原来那局:回到亚特兰蒂斯开头
    expect(resumeVoyage(second.progress.voyages![1]!, b)!.state).toMatchObject({ run: "r1", position: { shot: "e1", beatIndex: 0 } });
    // 开头那一章前面没有选路
    expect(choiceBefore(old, "a", b)).toBeNull();
  });

  it("从某一幕重来也另开一局:还没走完的这一章,选路时的记录不带过去;到了结局的一局没有停着的地方", () => {
    const b = bundle();
    const { progress, at, now } = sail(b, "r1", toE);
    const cp = checkpointFor(progress, b, "d1")!;
    expect(cp.run).toBe("r1");
    expect(parkVoyage(progress.voyages, at.state)).toBe(progress.voyages);
    const fork = forkVoyage(progress.voyages, cp, "r2", b, now);
    expect(fork.voyages![0]).toMatchObject({ run: "r2", chapters: ["a", "d"] });
    expect(Object.keys(fork.voyages![0]!.leaves)).toEqual(["a"]);
    expect(forkVoyage(undefined, cp, "r2", bundle(null)).state.run).toBe("r1");
  });

  it("内容改到回不去了:变量改了类型、去处都删光了,就不给这个入口", () => {
    const b = bundle();
    const v = sail(b, "r1", toE).progress.voyages![0]!;
    expect(choiceBefore(v, "d", { ...b, variables: [{ key: "trust", type: "boolean", initial: false }] })).toBeNull();
    expect(choiceBefore(v, "d", bundle(voyage({ links: [] })))).toBeNull();
    expect(choiceBefore(v, "d", bundle(null))).toBeNull();
  });

  it("存取与合并:坏数据丢掉,同一局取较晚的,最近的在前,最多留几局", () => {
    const b = bundle();
    const early = sail(b, "r1", [A, A, C]).progress;
    const late = sail(b, "r1", toE).progress;
    expect(normalizeProgress(JSON.parse(JSON.stringify(late))).voyages).toEqual(late.voyages);
    expect(normalizeProgress({ voyages: [{ run: 1 }, "x"] })).not.toHaveProperty("voyages");
    expect(mergeProgress(early, late).voyages![0]!.chapters).toEqual(["a", "d", "e"]);
    let p = emptyProgress();
    for (let i = 0; i < MAX_VOYAGES + 3; i++) p = sail(b, `r${i}`, [A], p).progress;
    expect(p.voyages!.map((v) => v.run)).toEqual(Array.from({ length: MAX_VOYAGES }, (_, i) => `r${MAX_VOYAGES + 2 - i}`));
  });
});
