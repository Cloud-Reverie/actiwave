import { describe, expect, it } from "vitest";
import { varKeyOf, type Beat, type ChoiceCard, type GraphEdge } from "@actiwave/dsl";
import { enumeratePaths } from "./paths";
import type { PlayBundle, PlayShot, PlayStoryline } from "./engine";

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

describe("路径表 enumeratePaths(整改计划 3.1)", () => {
  it("穷举选法:每条带选法、变量终值与去向", () => {
    const r = enumeratePaths(story());
    expect(r.truncated).toBe(false);
    expect(r.paths.map((p) => [p.choices.map((c) => c.label).join(" → "), p.outcome, p.shot])).toEqual([
      ["拿手稿", "ending", "endA"],
      ["离开 → 等待", "ending", "endB"],
      ["离开 → 再看一遍", "loop", "s2"],
    ]);
    expect(r.paths[0]!.vars).toEqual({ [varKeyOf(undefined, "has")]: true, [varKeyOf(undefined, "trust")]: 0 });
    expect(r.paths[1]!.vars).toEqual({ [varKeyOf(undefined, "has")]: false, [varKeyOf(undefined, "trust")]: 1 });
  });

  it("覆盖:走不到的结局、没走过的连线、条件从不成立的选项", () => {
    const r = enumeratePaths(story());
    expect(r.endings.map((e) => [e.shot, e.reached])).toEqual([["endA", 1], ["endB", 1], ["endC", 0]]);
    const untaken = r.edges.filter((e) => e.taken === 0);
    expect(untaken).toEqual([expect.objectContaining({ fromShot: "s2", toShot: "endC", guarded: true })]);
    const neverOpen = r.options.filter((o) => o.conditional && o.shown > 0 && o.open === 0);
    expect(neverOpen.map((o) => o.label)).toEqual(["出示手稿"]);
    expect(r.nodes.filter((n) => n.visits === 0).map((n) => n.nodeId)).toEqual(["n_endC"]);
    expect(r.nodes.find((n) => n.nodeId === "n_s2")!.visits).toBe(1);
  });

  it("所有选项都被锁住判为卡住;非结局分镜没有出路判为死胡同", () => {
    const b = story();
    b.shots.s1!.choices[0]!.options = b.shots.s1!.choices[0]!.options.map((o) => ({ ...o, condition: { var: "trust", op: "gt", value: 5 } }));
    expect(enumeratePaths(b).paths).toEqual([expect.objectContaining({ outcome: "stuck", shot: "s1" })]);

    const d = story();
    d.shots.s1!.choices = [];
    d.storylines[0]!.graph.edges = [{ from: "start", to: "n_s1" }];
    expect(enumeratePaths(d).paths).toEqual([expect.objectContaining({ outcome: "dead_end", shot: "s1" })]);
  });

  it("超过上限截断并标记", () => {
    const r = enumeratePaths(story(), { maxPaths: 2 });
    expect(r.paths).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });

  it("章节结算页(ADR-064)不打断穷举:跨章停在结算页时照常进下一章,去向与覆盖和没写结算时一样", () => {
    const plain = enumeratePaths(story());
    const b = story();
    b.chapters = [
      { id: "c1", title: "一", recap: { event: "拿定主意", quotes: [] } },
      { id: "c2", title: "二", recap: { event: "收场", quotes: [] } },
    ];
    for (const [id, s] of Object.entries(b.shots)) b.shots[id] = { ...s, chapter: id === "s1" ? "c1" : "c2" };
    const r = enumeratePaths(b);
    const shape = (x: typeof r) => x.paths.map((p) => [p.choices.map((c) => c.label).join(" → "), p.outcome, p.shot]);
    expect(shape(r)).toEqual(shape(plain));
    expect(r.edges.map((e) => e.taken)).toEqual(plain.edges.map((e) => e.taken));
    expect(r.nodes.map((n) => n.visits)).toEqual(plain.nodes.map((n) => n.visits));

    // 选项直接跳进后面的章(goto)也一样停在结算页
    b.shots.s1!.choices[0]!.options[1] = { ...b.shots.s1!.choices[0]!.options[1]!, goto: "s2" };
    expect(enumeratePaths(b).paths.map((p) => [p.choices.map((c) => c.label).join(" → "), p.outcome, p.shot])).toEqual([
      ["拿手稿", "ending", "endA"],
      ["离开 → 等待", "ending", "endB"],
      ["离开 → 再看一遍", "loop", "s2"],
    ]);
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
    const r = enumeratePaths(b);
    expect(r.paths.map((p) => [p.storylineId, p.choices[0]!.label, p.outcome])).toEqual([
      ["main", "甲", "ending"],
      ["main", "甲", "ending"],
      ["main", "甲", "loop"],
      ["side", "乙", "ending"],
    ]);
    expect(r.endings.find((e) => e.storylineId === "side")!.reached).toBe(1);
  });
});
