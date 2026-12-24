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
import { checkpointFor, emptyProgress, recordProgress } from "./progress";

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

describe("章节路线(ADR-097)", () => {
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
    const shown = applyBundleLocalization(bundle(voyage({ title: "接下来去哪" })), (key) => en[key]);
    const view = routeOf(last(play(shown, [A, A, C])));
    expect(view.title).toBe("Where next");
    expect(view.stops.find((s) => s.chapter === "b")).toMatchObject({ title: "Forest", teaser: "Hunt with him" });
    expect(view.stops.find((s) => s.chapter === "lib")).toMatchObject({ hint: "Nemo does not trust you yet" });
  });
});
