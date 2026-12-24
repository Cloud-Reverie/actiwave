import { describe, expect, it } from "vitest";
import { varKeyOf, type Beat, type ChoiceCard, type GraphEdge } from "@actiwave/dsl";
import { analyzePaths, type PathReport } from "./paths";
import { bundleProblems, routePlayProblems, routeSummary, spanPhrase } from "./play-check";
import type { PlayBundle, PlayRoute, PlayShot, PlayStoryline } from "./engine";

const beat = (id: string): Beat => ({
  id, durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "",
});
const shot = (id: string, choices: ChoiceCard[] = []): PlayShot => ({ id, title: id, beats: [beat(`${id}_b`)], choices, effects: [] });
const line = (id: string, shots: string[], endings: string[], edges: GraphEdge[]): PlayStoryline => ({
  id,
  graph: {
    nodes: [
      { id: "start", kind: "start" },
      ...shots.map((s) => ({ id: `n_${s}`, kind: "shot" as const, shot: s })),
      ...endings.map((s) => ({ id: `n_${s}`, kind: "ending" as const, shot: s })),
    ],
    edges,
  },
});

/**
 * start → s1「拿手稿 / 离开」
 *   s1 → endA(有手稿)| s2
 *   s2「出示手稿(要有手稿,永远不成立)/ 等待 / 再看一遍(回到 s2,循环)」
 *   s2 → endC(信任 ≥ 99,走不到)| endB
 */
function story(): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "路径表" },
    variables: [
      { key: "has", type: "boolean", initial: false },
      { key: "trust", type: "number", initial: 0 },
    ],
    codex: [],
    storylines: [
      line("main", ["s1", "s2"], ["endA", "endB", "endC"], [
        { from: "start", to: "n_s1" },
        { from: "n_s1", to: "n_endA", guard: { var: "has", op: "eq", value: true } },
        { from: "n_s1", to: "n_s2" },
        { from: "n_s2", to: "n_endC", guard: { var: "trust", op: "gte", value: 99 } },
        { from: "n_s2", to: "n_endB" },
      ]),
    ],
    shots: {
      s1: shot("s1", [{ id: "c1", anchorBeat: "s1_b", narration: "", options: [
        { id: "take", label: "拿手稿", effects: [{ key: "has", op: "set", value: true }] },
        { id: "leave", label: "离开", effects: [{ key: "trust", op: "add", value: 1 }] },
      ] }]),
      s2: shot("s2", [{ id: "c2", anchorBeat: "s2_b", narration: "", options: [
        { id: "show", label: "出示手稿", effects: [], condition: { var: "has", op: "eq", value: true } },
        { id: "wait", label: "等待", effects: [] },
        { id: "again", label: "再看一遍", effects: [], goto: "s2" },
      ] }]),
      endA: shot("endA"),
      endB: shot("endB"),
      endC: shot("endC"),
    },
  };
}

/** 每种选法一行:选了什么、去向、停在哪 */
const flat = (r: PathReport) => r.rows.flatMap((row) => row.samples.map((x) => [x.choices.map((c) => c.label).join(" → "), x.outcome, x.shot]));

describe("路径表 analyzePaths(整改计划 3.1;ADR-097 换算法)", () => {
  it("每种选法都走到:带选法、变量终值与去向;绕圈的停在绕回处", () => {
    const r = analyzePaths(story());
    expect(r.truncated).toBe(false);
    expect(r.ways).toBe(3);
    expect(flat(r)).toEqual([
      ["拿手稿", "ending", "endA"],
      ["离开 → 再看一遍", "loop", "s2"],
      ["离开 → 等待", "ending", "endB"],
    ]);
    expect(r.rows.map((x) => [x.by, x.steps, x.ways])).toEqual([
      ["shot", ["s1", "endA"], 1],
      ["shot", ["s1", "s2"], 1],
      ["shot", ["s1", "s2", "endB"], 1],
    ]);
    expect(r.rows[0]!.samples[0]!.vars).toEqual({ [varKeyOf(undefined, "has")]: true, [varKeyOf(undefined, "trust")]: 0 });
    expect(r.rows[2]!.samples[0]!.vars).toEqual({ [varKeyOf(undefined, "has")]: false, [varKeyOf(undefined, "trust")]: 1 });
    expect(r.outcomes).toMatchObject({ ending: 2, loop: 1, dead_end: 0, stuck: 0, error: 0 });
  });

  it("覆盖:走不到的结局、没走过的连线、条件从不成立的选项", () => {
    const r = analyzePaths(story());
    expect(r.endings.map((e) => [e.shot, e.reached])).toEqual([["endA", 1], ["endB", 1], ["endC", 0]]);
    const untaken = r.edges.filter((e) => e.taken === 0);
    expect(untaken).toEqual([expect.objectContaining({ fromShot: "s2", toShot: "endC", guarded: true })]);
    const neverOpen = r.options.filter((o) => o.conditional && o.shown > 0 && o.open === 0);
    expect(neverOpen.map((o) => o.label)).toEqual(["出示手稿"]);
    expect(r.nodes.filter((n) => n.visits === 0).map((n) => n.nodeId)).toEqual(["n_endC"]);
    expect(r.nodes.find((n) => n.nodeId === "n_s2")!.visits).toBe(1);
    expect(r.optionReach.map((o) => [o.label, o.endings])).toEqual([
      ["拿手稿", ["endA"]],
      ["离开", ["endB"]],
      ["等待", ["endB"]],
      ["再看一遍", ["endB"]],
    ]);
  });

  it("所有选项都被锁住判为卡住;非结局分镜没有出路判为死胡同", () => {
    const b = story();
    b.shots.s1!.choices[0]!.options = b.shots.s1!.choices[0]!.options.map((o) => ({ ...o, condition: { var: "trust", op: "gt", value: 5 } }));
    expect(flat(analyzePaths(b))).toEqual([["", "stuck", "s1"]]);

    const d = story();
    d.shots.s1!.choices = [];
    d.storylines[0]!.graph.edges = [{ from: "start", to: "n_s1" }];
    expect(flat(analyzePaths(d))).toEqual([["", "dead_end", "s1"]]);
  });

  /** n 张选择卡接成一串,每张两个选项;read 决定末尾分不分结局 */
  const chain = (n: number, read: boolean): PlayBundle => {
    const ids = Array.from({ length: n }, (_, i) => `q${i}`);
    return {
      schemaVersion: 1,
      meta: { title: "一串选择" },
      variables: [{ key: "trust", type: "number", initial: 0 }],
      codex: [],
      storylines: [
        line("main", ids, ["good", "bad"], [
          { from: "start", to: "n_q0" },
          ...ids.slice(1).map((id, i) => ({ from: `n_${ids[i]}`, to: `n_${id}` })),
          ...(read ? [{ from: `n_${ids[n - 1]}`, to: "n_good", guard: { var: "trust", op: "gte" as const, value: n } }] : []),
          { from: `n_${ids[n - 1]}`, to: "n_bad" },
        ]),
      ],
      shots: {
        ...Object.fromEntries(
          ids.map((id) => [id, shot(id, [{ id: "c", anchorBeat: `${id}_b`, narration: "", options: [
            { id: "y", label: "帮", effects: [{ key: "trust", op: "add", value: 1 }] },
            { id: "n", label: "不帮", effects: [] },
          ] }])]),
        ),
        good: shot("good"),
        bad: shot("bad"),
      },
    };
  };

  it("合并状态:画面一样的选法合成一行,选法数、结局次数、变量范围都算准", () => {
    // 2^40 种选法,状态只随「第几张卡 × 目前几分」增长
    const r = analyzePaths(chain(40, true));
    expect(r.truncated).toBe(false);
    expect(r.ways).toBe(2 ** 40);
    expect(r.states).toBeLessThan(2000);
    expect(r.rows.map((x) => [x.steps.at(-1), x.ways])).toEqual([["good", 1], ["bad", 2 ** 40 - 1]]);
    const trust = varKeyOf(undefined, "trust");
    expect(r.rows[0]!.vars[trust]).toEqual({ values: [40], min: 40, max: 40 });
    expect(r.rows[1]!.vars[trust]).toMatchObject({ min: 0 });
    expect(r.rows[1]!.samples).toHaveLength(24);
    // 举的例子按各自的选择重放,变量是真的
    for (const s of r.rows[1]!.samples) expect(s.vars[trust]).toBe(s.choices.filter((c) => c.optionId === "y").length);

    // 后面不再读的变量不分状态
    expect(analyzePaths(chain(40, false)).states).toBeLessThan(100);
  });

  it("状态太多时停下并标记;走法太多时只列前面的", () => {
    expect(analyzePaths(story(), { maxStates: 3 }).truncated).toBe(true);
    const r = analyzePaths(story(), { maxRows: 2 });
    expect(r.rows).toHaveLength(2);
    expect(r.moreRows).toBe(true);
    expect(r.ways).toBe(3);
  });

  it("章节结算页(ADR-064)不打断:跨章停在结算页时照常进下一章,去向与覆盖和没写结算时一样", () => {
    const plain = analyzePaths(story());
    const b = story();
    b.chapters = [
      { id: "c1", title: "一", recap: { event: "拿定主意", quotes: [] } },
      { id: "c2", title: "二", recap: { event: "收场", quotes: [] } },
    ];
    for (const [id, s] of Object.entries(b.shots)) b.shots[id] = { ...s, chapter: id === "s1" ? "c1" : "c2" };
    const r = analyzePaths(b);
    expect(flat(r)).toEqual(flat(plain));
    expect(r.edges.map((e) => e.taken)).toEqual(plain.edges.map((e) => e.taken));
    expect(r.nodes.map((n) => n.visits)).toEqual(plain.nodes.map((n) => n.visits));

    // 选项直接跳进后面的章(goto)也一样停在结算页
    b.shots.s1!.choices[0]!.options[1] = { ...b.shots.s1!.choices[0]!.options[1]!, goto: "s2" };
    expect(flat(analyzePaths(b))).toEqual(flat(plain));
  });

  it("有选角卡时每条线各自展开,第一步是选的人物", () => {
    const b = story();
    b.storylines.push(line("side", [], ["endB"], [{ from: "start", to: "n_endB" }]));
    b.selection = {
      candidates: [
        { storylineId: "main", character: "a", name: "甲", intro: "" },
        { storylineId: "side", character: "b", name: "乙", intro: "" },
      ],
    };
    const r = analyzePaths(b);
    expect(r.rows.map((x) => [x.storylineId, x.samples[0]!.choices[0]!.label, x.ends[0]!.outcome])).toEqual([
      ["main", "甲", "ending"],
      ["main", "甲", "loop"],
      ["main", "甲", "ending"],
      ["side", "乙", "ending"],
    ]);
    expect(r.endings.find((e) => e.storylineId === "side")!.reached).toBe(1);
  });
});

/**
 * 设计稿的例子:A 启航 →(B 海底森林 → C 沉船 | D 珍珠岛 | F 藏书室,要信任 ≥ 2)→ E 南极;
 * B、C、D 里各有一次选择,选对信任 +1。
 */
function voyage(route?: Partial<PlayRoute>, trustNeeded = 2): PlayBundle {
  const ask = (id: string) =>
    ({ ...shot(id, [{ id: "c", anchorBeat: `${id}_b`, narration: "", options: [
      { id: "y", label: "帮他", effects: [{ key: "trust", op: "add", value: 1 }] },
      { id: "n", label: "不帮", effects: [] },
    ] }]) });
  const chapter = (id: string, s: PlayShot): PlayShot => ({ ...s, chapter: id });
  return {
    schemaVersion: 1,
    meta: { title: "航线" },
    variables: [{ key: "trust", type: "number", initial: 0 }],
    codex: [],
    chapters: ["a", "b", "c", "d", "f", "e"].map((id) => ({ id, title: id.toUpperCase() })),
    storylines: [
      {
        ...line("main", ["a1", "b1", "c1", "d1", "f1"], ["e1"], [{ from: "start", to: "n_a1" }]),
        route: {
          stops: [
            { chapter: "a", entry: "a1" },
            { chapter: "b", entry: "b1" },
            { chapter: "c", entry: "c1" },
            { chapter: "d", entry: "d1" },
            { chapter: "f", entry: "f1", condition: { var: "trust", op: "gte", value: trustNeeded } },
            { chapter: "e", entry: "e1" },
          ],
          links: [["a", "b"], ["b", "c"], ["a", "d"], ["a", "f"], ["c", "e"], ["d", "e"], ["f", "e"]].map(([from, to]) => ({ from: from!, to: to! })),
          ...route,
        },
      },
    ],
    shots: {
      a1: chapter("a", shot("a1")),
      b1: chapter("b", ask("b1")),
      c1: chapter("c", ask("c1")),
      d1: chapter("d", ask("d1")),
      f1: chapter("f", shot("f1")),
      e1: chapter("e", shot("e1")),
    },
  };
}

describe("路径表:章节路线", () => {
  it("按去过的章排:16 种先后顺序、59 种选法,错过的章一并给出", () => {
    const r = analyzePaths(voyage());
    expect(r.rows).toHaveLength(16);
    expect(r.ways).toBe(59 + r.rows.length - 16);
    expect(r.rows.every((x) => x.by === "chapter" && x.ends.every((e) => e.outcome === "ending"))).toBe(true);
    const row = r.rows.find((x) => x.steps.join("") === "ade")!;
    expect(row).toMatchObject({ ways: 2, missed: ["b", "c", "f"] });
    expect(row.vars["$global.trust"]).toEqual({ values: [0, 1], min: 0, max: 1 });
    expect(row.samples[0]!.choices.map((c) => [c.kind, c.label])).toEqual([["chapter", "D"], ["option", "帮他"], ["chapter", "E"]]);
    expect(r.stalls).toEqual([]);
  });

  it("开启条件:轮到它时条件用到的变量可能是多少、有没有机会开", () => {
    const f = (b: PlayBundle) => analyzePaths(b).stops.find((x) => x.chapter === "f")!;
    const ok = f(voyage());
    expect(ok.vars["$global.trust"]).toEqual({ values: [0, 1, 2, 3], min: 0, max: 3 });
    expect(ok.open).toBeGreaterThan(0);
    expect(ok.ready).toBeGreaterThan(ok.open);
    // 最多 3 分,要 4 分:从来不开
    const never = f(voyage({}, 4));
    expect(never.ready).toBeGreaterThan(0);
    expect([never.open, never.entered]).toEqual([0, 0]);
  });

  it("画布上接到下一章的连线交给路线以后不走:单独标出来,不算没人走过", () => {
    const b = voyage();
    b.storylines[0]!.graph.edges.push({ from: "n_a1", to: "n_d1" }, { from: "n_b1", to: "n_f1", guard: { var: "trust", op: "gte", value: 9 } });
    const r = analyzePaths(b);
    expect(r.edges.map((e) => [`${e.fromShot ?? "s"}>${e.toShot}`, !!e.byRoute, e.taken > 0])).toEqual([["s>a1", false, true], ["a1>d1", true, false], ["b1>f1", false, false]]);
  });

  it("走完一章却哪儿都去不了:停在哪一章、差哪几处、当时的变量", () => {
    // E 也要信任 ≥ 1,而 B、C、D 可以一次都不帮
    const b = voyage();
    const e = b.storylines[0]!.route!.stops.find((s) => s.chapter === "e")!;
    e.condition = { var: "trust", op: "gte", value: 1 };
    const r = analyzePaths(b);
    expect(r.outcomes.dead_end).toBeGreaterThan(0);
    expect(r.stalls.map((s) => [s.chapter, s.locked])).toContainEqual(["c", ["f", "e"]]);
    expect(r.stalls[0]!.vars["$global.trust"]).toMatchObject({ min: 0, max: 0 });
  });

  it("变量在玩家那里可能是多少的说法", () => {
    expect(spanPhrase("信任", { values: [0, 1, 3], min: 0, max: 3 })).toBe("信任可能是 0 到 3");
    expect(spanPhrase("信任", { values: [0], min: 0, max: 0 })).toBe("信任只能是 0");
    expect(spanPhrase("信任", { values: [0, 1], min: 0, max: 1 }, true)).toBe("信任 0 到 1");
    expect([spanPhrase("救过人", { values: [true] }), spanPhrase("救过人", { values: [false] }), spanPhrase("救过人", { values: [true, false] })]).toEqual(["救过人", "没有救过人", null]);
  });

  it("发布前说人话:够不到的条件、可能哪儿都去不了;都没问题时没有话", () => {
    const say = (b: PlayBundle) => routePlayProblems(b, analyzePaths(b)).map((p) => [p.title, p.detail, p.action, p.target]);
    expect(say(voyage())).toEqual([]);
    expect(routeSummary(analyzePaths(voyage()), "main")).toEqual({ orders: 16, more: false, allEnd: true });

    const far = voyage({}, 4);
    far.variables[0]!.description = "信任（船长）";
    expect(say(far)).toEqual([["「F」永远打不开", "要信任 ≥ 4，玩家走到这里最多只能拿到 3。", "去改条件", { kind: "route", storyline: "main", chapter: "f" }]]);

    const shut = voyage();
    shut.storylines[0]!.route!.stops.find((s) => s.chapter === "e")!.condition = { var: "trust", op: "gte", value: 1 };
    expect(bundleProblems(shut)).toEqual({ loose: [], route: [] });
    const cut = voyage({ links: [{ from: "a", to: "d" }, { from: "d", to: "e" }] });
    expect(bundleProblems(cut).route.map((p) => p.title)).toEqual(["「B」谁也进不去", "「C」谁也进不去", "「F」谁也进不去"]);
    expect(say(shut)[0]).toEqual(["走完「C」可能一章都打不开", "「F」「E」都有条件，trust 0 的玩家哪儿都去不了。至少留一处不带条件。", "去放开一处", { kind: "route", storyline: "main", chapter: "f" }]);
  });
});
