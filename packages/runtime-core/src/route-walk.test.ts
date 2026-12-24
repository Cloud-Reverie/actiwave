import { describe, expect, it } from "vitest";
import type { Beat, ChoiceCard, Condition, GraphEdge, VarEffect } from "@actiwave/dsl";
import { outcomeMark, playFrom, routeWalker, type RouteWalk } from "./route-walk";
import { analyzePaths } from "./paths";
import { deserialize, serialize, type PlayBundle, type PlayRoute, type PlayShot } from "./engine";
import { routeOrderNotes, routePlayProblems } from "./play-check";

const beat = (id: string): Beat => ({ id, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" });
const TRUST = "$global.trust";
const NAMES = "$global.names";
const more = (key: string, value = 1): VarEffect => ({ key, op: "add", value });

/** 登船 a - (森林 b - 沉船 c, 采珠场 d) - 亚特兰蒂斯 e;图书室 lib 要信任 ≥ 2。b、c、d 各有一张卡,好好答就 +1 信任 */
const ROUTE: PlayRoute = {
  stops: [
    { chapter: "a", entry: "a1" }, { chapter: "b", entry: "b1" }, { chapter: "c", entry: "c1" }, { chapter: "d", entry: "d1" },
    { chapter: "lib", entry: "lib1", condition: { var: "trust", op: "gte", value: 2 } }, { chapter: "e", entry: "e1" },
  ],
  links: [
    { from: "a", to: "b" }, { from: "a", to: "d" }, { from: "a", to: "lib" }, { from: "b", to: "c" },
    { from: "c", to: "e" }, { from: "d", to: "e" }, { from: "lib", to: "e" },
  ],
};
const ask = (id: string, effects: VarEffect[] = [more("trust")]): ChoiceCard => ({
  id: `${id}_c`, anchorBeat: `${id}_b`, narration: "", options: [{ id: "stay", label: "什么也不说", effects: [] }, { id: "help", label: "帮他", effects }],
});

/** 沉船里的选项记下船名,亚特兰蒂斯里要用:一个选项、一段剧情、一个结局 */
function sea(over: { route?: PlayRoute; shots?: Record<string, Partial<PlayShot>>; edges?: GraphEdge[] } = {}): PlayBundle {
  const shot = (id: string, chapter: string, extra: Partial<PlayShot> = {}): PlayShot => ({ id, title: id, chapter, beats: [beat(`${id}_b`)], choices: [], effects: [], ...extra, ...over.shots?.[id] });
  const shots = [
    shot("a1", "a"), shot("b1", "b", { choices: [ask("b1")] }),
    shot("c1", "c", { choices: [ask("c1", [more("trust"), { key: "names", op: "set", value: true }])] }),
    shot("d1", "d", { choices: [ask("d1")] }), shot("lib1", "lib"),
    shot("e1", "e", { choices: [{ id: "e1_c", anchorBeat: "e1_b", narration: "", options: [
      { id: "silent", label: "看着火光", effects: [] },
      { id: "names", label: "我看见了那两艘船的名字。", effects: [], condition: { var: "names", op: "eq", value: true }, goto: "e2" },
    ] }] }),
    shot("e2", "e"), shot("e3", "e"), shot("fin", "e"), shot("home", "e"),
  ];
  return {
    schemaVersion: 1,
    meta: { title: "海底两万里" },
    variables: [{ key: "trust", type: "number", initial: 0 }, { key: "names", type: "boolean", initial: false }, { key: "mood", type: "number", initial: 5 }],
    codex: [],
    storylines: [{
      id: "main",
      graph: {
        nodes: [{ id: "s", kind: "start" }, ...["a1", "b1", "c1", "d1", "lib1", "e1", "e2", "e3"].map((x) => ({ id: `n_${x}`, kind: "shot" as const, shot: x })), { id: "n_fin", kind: "ending", shot: "fin" }, { id: "n_home", kind: "ending", shot: "home" }],
        edges: [{ from: "s", to: "n_a1" }, { from: "n_e1", to: "n_fin" }, { from: "n_e2", to: "n_e3" }, { from: "n_e3", to: "n_home" }, ...(over.edges ?? [])],
      },
      route: over.route ?? ROUTE,
    }],
    shots: Object.fromEntries(shots.map((s) => [s.id, s])),
    chapters: ["a", "b", "c", "d", "lib", "e"].map((id) => ({ id, title: id })),
  };
}
const states = (w: RouteWalk) => Object.fromEntries(w.stops.map((s) => [s.chapter, s.state]));
/** 走一章,取信任变化是 by 的那种结果 */
const steps = (b: PlayBundle, ...list: Array<string | [string, number]>) => {
  const walker = routeWalker(b, "main")!;
  let done: Array<{ chapter: string; mark?: string }> = [{ chapter: "a" }];
  for (const x of list) {
    const [chapter, by] = typeof x === "string" ? [x, undefined] : x;
    const at = walker.walk([...done, { chapter }]);
    const step = at.steps.at(-1)!;
    const mark = by === undefined ? undefined : step.outcomes.map((o) => outcomeMark(o, step.before, walker.reads, at.steps.length - 1)).find((m) => JSON.parse(m)[0] === by);
    done = [...done, { chapter, ...(mark ? { mark } : {}) }];
  }
  return { walker, walk: walker.walk(done), done };
};

describe("在路线上走一遍(ADR-097)", () => {
  it("从头走:故事开始的那一章算走过了,接着能去的、条件没到的、还没连到的分得清", () => {
    const { walker, walk } = steps(sea());
    expect(walker).toMatchObject({ gates: [TRUST], reads: [TRUST, NAMES] });
    expect(walk.steps.map((s) => [s.chapter, s.outcomes.length])).toEqual([["a", 1]]);
    expect(states(walk)).toEqual({ a: "visited", b: "open", c: "ahead", d: "open", lib: "locked", e: "ahead" });
    expect(walk.state).toMatchObject({ phase: "route", position: { shot: "a1" }, visitedChapters: ["a"], settledChapters: ["a"] });
    expect(walk).not.toHaveProperty("ending");
  });

  it("一章里能把信任变成几种:先取每次都选第一个选项的,换一种以后接着算;去亚特兰蒂斯会错过三章", () => {
    const { walk } = steps(sea(), ["d", 1]);
    expect(walk.steps[1]).toMatchObject({ chapter: "d", chosen: 1, before: { [TRUST]: 0 } });
    expect(walk.steps[1]!.outcomes.map((o) => o.state.vars[TRUST])).toEqual([0, 1]);
    expect(walk.steps[1]!.outcomes[1]!.choices.map((c) => c.label)).toEqual(["帮他"]);
    expect(states(walk)).toEqual({ a: "visited", b: "open", c: "ahead", d: "visited", lib: "locked", e: "open" });
    expect(walk.stops.find((s) => s.chapter === "e")).toMatchObject({ closes: ["b", "c", "lib"] });
    expect(walk.stops.find((s) => s.chapter === "d")).toMatchObject({ order: 2 });
  });

  it("攒够信任图书室就开;前面改成没帮忙,图书室那一步走不成,收回", () => {
    const b = sea();
    const { walker, walk, done } = steps(b, ["b", 1], ["d", 1], "lib");
    expect(walk.steps.map((s) => s.chapter)).toEqual(["a", "b", "d", "lib"]);
    expect(walk.state.vars[TRUST]).toBe(2);
    const again = walker.walk(done.map((s) => (s.chapter === "b" ? { chapter: "b" } : s)));
    expect(again.steps.map((s) => s.chapter)).toEqual(["a", "b", "d"]);
    expect(again.steps[2]!.chosen).toBe(1); // d 还是 +1 那种
    expect(again.dropped).toEqual(["lib"]);
    expect(states(again).lib).toBe("locked");
  });

  it("走到结局:去沉船念出船名,才走得到回家的结局", () => {
    const b = sea();
    const walker = routeWalker(b, "main")!;
    const short = walker.walk([{ chapter: "a" }, { chapter: "d" }, { chapter: "e" }]);
    expect(short.ending).toBe("fin");
    expect(short.steps.at(-1)!.outcomes.map((o) => o.state.endingShot)).toEqual(["fin"]);
    const { walk } = steps(b, "b", ["c", 1], "e");
    expect(walk.steps.at(-1)!.outcomes.map((o) => o.state.endingShot)).toEqual(["fin", "home"]);
    expect(states(walk)).toMatchObject({ d: "missed", e: "visited" });
  });

  it("剧情从一章直接带去另一章:两章都算去过;走到没有路的地方,结局为 null", () => {
    const b = sea({ shots: { d1: { choices: [{ id: "d1_c", anchorBeat: "d1_b", narration: "", options: [{ id: "x", label: "跟他走", effects: [], goto: "lib1" }] }] }, e1: { choices: [] } } });
    b.storylines[0]!.graph.edges = b.storylines[0]!.graph.edges.filter((e) => e.from !== "n_e1");
    const walker = routeWalker(b, "main")!;
    const at = walker.walk([{ chapter: "a" }, { chapter: "d" }]);
    expect(at.steps[1]).toMatchObject({ chapter: "d", carried: ["lib"] });
    expect(at.state.visitedChapters).toEqual(["a", "d", "lib"]);
    expect(walker.walk([{ chapter: "a" }, { chapter: "d" }, { chapter: "e" }]).ending).toBeNull();
  });

  it("没定从哪一幕开始、还要再走几处的分开说;绕圈的一章也停得下来", () => {
    const route: PlayRoute = { ...ROUTE, stops: ROUTE.stops.map((s) => (s.chapter === "b" ? { chapter: "b" } : s.chapter === "e" ? { ...s, open: 2 } : s)) };
    const loop = { id: "d1_c", anchorBeat: "d1_b", narration: "", options: [{ id: "again", label: "再来", effects: [more("trust")], goto: "d1" }, { id: "go", label: "走", effects: [] }] };
    const b = sea({ route, shots: { d1: { choices: [loop] } } });
    b.variables[0] = { key: "trust", type: "number", initial: 0, max: 3 };
    const w = routeWalker(b, "main")!.walk([{ chapter: "a" }, { chapter: "d" }]);
    expect(w.steps[1]!.outcomes.map((o) => o.state.vars[TRUST])).toEqual([3, 2, 1, 0]);
    expect(states(w)).toMatchObject({ b: "unready", e: "partial" });
    expect(w.stops.find((s) => s.chapter === "e")).toMatchObject({ short: 1 });
  });

  it("没有路线、进不了的线为 null", () => {
    const b = sea();
    expect(routeWalker({ ...b, storylines: [{ ...b.storylines[0]!, route: undefined }] }, "main")).toBeNull();
    expect(routeWalker(b, "nope")).toBeNull();
  });
});

describe("从任意一章开始:之前怎么走过来的", () => {
  it("亚特兰蒂斯:最短只去采珠场;能去的都去了是五章;各带到那里时的数值范围", () => {
    const walker = routeWalker(sea(), "main")!;
    const short = walker.shortest("e")!;
    expect(short.chapters).toEqual(["a", "d"]);
    expect(short.vars).toEqual({ [TRUST]: { values: [0, 1], min: 0, max: 1 }, [NAMES]: { values: [false] } });
    expect(short.state).toMatchObject({ phase: "route", visitedChapters: ["a", "d"], vars: { [TRUST]: 0, "$global.mood": 5 } });
    const full = walker.fullest("e")!;
    expect(new Set(full.chapters)).toEqual(new Set(["a", "b", "c", "d", "lib"]));
    expect(full.vars[TRUST]).toMatchObject({ min: 2, max: 3 });
  });

  it("图书室要攒信任:最短也得先去两处,哪怕路线上它紧跟在登船后面", () => {
    const walker = routeWalker(sea(), "main")!;
    expect(walker.shortest("lib")!.chapters).toEqual(["a", "b", "c"]);
    expect(walker.shortest("lib")!.vars[TRUST]).toMatchObject({ min: 2, max: 2 });
    expect(walker.shortest("a")).toBeNull();
  });

  it("自己挑:按挑的先后走,说还能先去哪;走不成的那一步起不算", () => {
    const walker = routeWalker(sea(), "main")!;
    expect(walker.arrive("e", [])).toEqual({ chapters: ["a"], next: ["b", "d"], arrival: null });
    const at = walker.arrive("e", ["d", "b"]);
    expect(at).toMatchObject({ chapters: ["a", "d", "b"], next: ["c", "lib"] });
    expect(at.arrival!.chapters).toEqual(["a", "d", "b"]);
    expect(walker.arrive("lib", ["d"])).toMatchObject({ next: ["b"], arrival: null }); // 去亚特兰蒂斯就错过图书室了,不列
    expect(walker.arrive("e", ["c", "d"])).toMatchObject({ chapters: ["a"] });
  });

  it("从停下的地方开始玩:有得选就停在选路页,只剩一处就直接进", () => {
    const b = sea();
    const walker = routeWalker(b, "main")!;
    expect(playFrom(walker.walk([{ chapter: "a" }]).state, b)).toMatchObject({ phase: "route" });
    const last = walker.fullest("e")!.state;
    expect(playFrom(last, b)).toMatchObject({ phase: "beat", position: { shot: "e1", beatIndex: 0 }, visitedChapters: [...last.visitedChapters!, "e"] });
  });
});

describe("不去一章会少什么", () => {
  const lossOf = (b: PlayBundle, chapter: string) => analyzePaths(b).stops.find((s) => s.chapter === chapter)!.loss;

  it("不去沉船:船名那个选项锁着,回家的结局走不到;由那个选项通过去的几幕不再重复说", () => {
    expect(lossOf(sea(), "c")).toEqual({
      chapters: [],
      options: [{ shot: "e1", cardId: "e1_c", optionId: "names", label: "我看见了那两艘船的名字。" }],
      scenes: [],
      endings: ["home"],
      helps: [TRUST, NAMES],
    });
  });

  it("不去森林连沉船也去不了,信任也攒不够进图书室;不去采珠场什么也不少,但那里能攒信任;谁都要经过的一章标出来", () => {
    const b = sea();
    expect(lossOf(b, "b")).toMatchObject({ chapters: ["c", "lib"], options: [{ optionId: "names" }], endings: ["home"] });
    expect(lossOf(b, "d")).toEqual({ chapters: [], options: [], scenes: [], endings: [], helps: [TRUST] });
    expect(lossOf(b, "a")).toMatchObject({ must: true });
    expect(lossOf(b, "e")).toMatchObject({ must: true });
  });

  it("沿带条件的连线分出去的剧情:说从哪一幕分出去、有几幕", () => {
    const b = sea({ shots: { e1: { choices: [] } }, edges: [] });
    b.storylines[0]!.graph.edges.unshift({ from: "n_e1", to: "n_e2", guard: { var: "names", op: "eq", value: true } });
    expect(lossOf(b, "c")).toMatchObject({ options: [], scenes: [{ from: "e1", shots: ["e2", "e3"] }], endings: ["home"] });
  });

  it("隐藏的选项标出来;没算完时不下结论", () => {
    const b = sea();
    b.shots.e1!.choices[0]!.options[1]!.lockedDisplay = "hide";
    expect(lossOf(b, "c")!.options[0]).toMatchObject({ hidden: true });
    expect(analyzePaths(b, { maxStates: 3 }).stops.every((s) => s.loss === undefined)).toBe(true);
  });
});

describe("条件里写「去过某章」", () => {
  const been = (chapter: string, value = true): Condition => ({ visited: chapter, value });
  /** 船名那个选项改成去过沉船才出现,不再用变量记 */
  const echo = () => {
    const b = sea({ shots: { c1: { choices: [ask("c1")] } } });
    b.shots.e1!.choices[0]!.options[1]!.condition = been("c");
    return b;
  };

  it("去过才满足,没去过的反过来;存档读回来一样,只记有条件读到的章", () => {
    const { walk } = steps(echo(), "b", "c", "e");
    expect(walk.steps.at(-1)!.outcomes.map((o) => o.state.endingShot).sort()).toEqual(["fin", "home"]);
    const skipped = steps(echo(), "d", "e");
    expect(skipped.walk.steps.at(-1)!.outcomes.map((o) => o.state.endingShot)).toEqual(["fin"]);

    const at = steps(echo(), "b", "c").walk.state;
    expect(Object.keys(at.vars).filter((k) => k.startsWith("$visited"))).toEqual(["$visited.c"]);
    expect(deserialize(serialize(at), echo())!.state).toEqual(at);
    // 旧存档里没有这一项:按去过的章补上;说去过、其实没去过的去掉
    const { "$visited.c": _, ...vars } = at.vars;
    expect(deserialize(serialize({ ...at, vars }), echo())!.state.vars["$visited.c"]).toBe(true);
    expect(deserialize(serialize({ ...skipped.walk.steps[1]!.outcomes[0]!.state, vars: at.vars }), echo())!.state.vars).not.toHaveProperty("$visited.c");
    expect(Object.keys(steps(sea(), "b", "c").walk.state.vars).some((k) => k.startsWith("$visited"))).toBe(false);
  });

  it("用在开启条件上:没去过森林才开的图书室,去了森林就锁上;走不到的照样查得出来", () => {
    const gated = (condition: Condition) => sea({ route: { ...ROUTE, stops: ROUTE.stops.map((s) => (s.chapter === "lib" ? { ...s, condition } : s)) } });
    const b = gated(been("b", false));
    expect(states(steps(b).walk).lib).toBe("open");
    expect(states(steps(b, "b").walk).lib).toBe("locked");
    expect(routePlayProblems(b, analyzePaths(b))).toEqual([]);
    // 图书室要去过亚特兰蒂斯,可去了那里它就关上了
    const never = gated(been("e"));
    expect(routePlayProblems(never, analyzePaths(never)).map((p) => p.title)).toEqual(["「lib」永远打不开"]);
  });

  it("不去会少什么、到这里时的数值里不把它当变量列出来", () => {
    const b = echo();
    expect(analyzePaths(b).stops.find((s) => s.chapter === "c")!.loss).toMatchObject({ options: [{ optionId: "names" }], endings: ["home"], helps: [TRUST] });
    expect(routeWalker(b, "main")!.reads).toEqual([TRUST]);
    expect(Object.keys(routeWalker(b, "main")!.shortest("e")!.vars)).toEqual([TRUST]);
  });
});

describe("先后能自己挑的章里把数设死", () => {
  const set = (value: number): VarEffect => ({ key: "trust", op: "set", value });

  it("别的先后随便的章也改这个数时说一声,指到设的那张卡;前后由连线定死的、没人读的数不说", () => {
    const b = sea({ shots: { d1: { choices: [ask("d1", [set(3)])] } } });
    expect(routeOrderNotes(b)).toEqual([{
      storyline: "main",
      chapter: "d",
      title: "「d」把「trust」直接设为 3",
      detail: "玩家先去过「b」「c」的话，在那里攒的「trust」会被盖掉。先后能自己挑的章里，用「增减」更稳。",
      action: "去看看",
      target: { kind: "shot", shot: "d1", storyline: "main", ref: "choice:d1_c" },
    }]);
    // 沉船总在森林后面;采珠场没改信任时,没有谁会被盖掉
    expect(routeOrderNotes(sea({ shots: { d1: { choices: [] }, c1: { choices: [ask("c1", [set(3)])] } } }))).toEqual([]);
    const mood: VarEffect = { key: "mood", op: "set", value: 1 };
    expect(routeOrderNotes(sea({ shots: { d1: { choices: [ask("d1", [mood])] }, b1: { effects: [mood] } } }))).toEqual([]);
    expect(routeOrderNotes(sea())).toEqual([]);
  });
});
