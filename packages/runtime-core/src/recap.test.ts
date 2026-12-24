import { describe, expect, it } from "vitest";
import { varKeyOf, type Beat } from "@actiwave/dsl";
import {
  deserialize,
  endingRecapIndex,
  newGame,
  pickRecapQuotes,
  serialize,
  transition,
  visitedChapters,
  type EngineCommand,
  type EngineEvent,
  type EngineState,
  type PlayBundle,
  type PlayShot,
  type StepResult,
} from "./engine";
import { checkpointFor, emptyProgress, mergeProgress, normalizeProgress, recordProgress, type PlayProgress } from "./progress";

const beat = (id: string): Beat => ({ id, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" });
const shot = (id: string, chapter: string | undefined, extra: Partial<PlayShot> = {}): PlayShot => ({
  id,
  title: id,
  beats: [beat(`${id}_b`)],
  choices: [],
  effects: [],
  ...(chapter ? { chapter } : {}),
  ...extra,
});

/**
 * 四章:c1 开场 a1(选择:回到 b 线或跳到 d 线)、a2(倒叙回来的一幕);c2 b1、b2、结局 e1;c3 d1、结局 e3(关掉结算);c4 没写结算。
 * 路线 b:a1 → b1 → a2(倒叙)→ b2 → e1;路线 d:a1 → d1 → e3。
 */
function bundle(): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "章节结算" },
    variables: [
      { key: "trust", type: "number", initial: 0 },
      { key: "route", type: "string", initial: "b" },
    ],
    codex: [
      { id: "su", name: "苏", type: "character" },
      { id: "li", name: "李", type: "character" },
      { id: "wu", name: "吴", type: "character" },
      { id: "zhao", name: "赵", type: "character" },
    ],
    storylines: [
      {
        id: "main",
        graph: {
          nodes: [
            { id: "n0", kind: "start" },
            { id: "na1", kind: "shot", shot: "a1" },
            { id: "na2", kind: "shot", shot: "a2" },
            { id: "nb1", kind: "shot", shot: "b1" },
            { id: "nb2", kind: "shot", shot: "b2" },
            { id: "nd1", kind: "shot", shot: "d1" },
            { id: "ne1", kind: "ending", shot: "e1" },
            { id: "ne3", kind: "ending", shot: "e3" },
          ],
          edges: [
            { from: "n0", to: "na1" },
            { from: "na1", to: "nd1", guard: { var: "route", op: "eq", value: "d" } },
            { from: "na1", to: "nb1" },
            { from: "nb1", to: "na2" },
            { from: "na2", to: "nb2" },
            { from: "nb2", to: "ne1" },
            { from: "nd1", to: "ne3" },
          ],
        },
      },
    ],
    shots: {
      a1: shot("a1", "c1", {
        choices: [
          {
            id: "card",
            anchorBeat: "a1_b",
            narration: "去哪",
            options: [
              { id: "goB", label: "留下", effects: [{ key: "trust", op: "add", value: 1 }] },
              { id: "goD", label: "离开", effects: [{ key: "route", op: "set", value: "d" }] },
            ],
          },
        ],
      }),
      a2: shot("a2", "c1"),
      b1: shot("b1", "c2"),
      b2: shot("b2", "c2"),
      e1: shot("e1", "c2"),
      d1: shot("d1", "c3"),
      e3: shot("e3", "c3", { ending: { recap: false } }),
    },
    chapters: [
      {
        id: "c1",
        title: "灯市",
        epigraph: "那一夜灯火如昼",
        recap: {
          event: "认出了写信的人",
          quotes: [
            { speaker: "su", text: "你还算可靠。" },
            { speaker: "li", text: "走吧。", voice: { url: "/v/li.mp3", ms: 900 } },
            { speaker: "su", text: "我信你。", condition: { var: "trust", op: "gte", value: 1 } },
          ],
        },
      },
      { id: "c2", title: "胡商宅", recap: { event: "守住了秘密", quotes: [{ speaker: "wu", text: "辛苦了。" }] } },
      { id: "c3", title: "城外", recap: { event: "出了城", quotes: [{ speaker: "zhao", text: "后会有期。" }] } },
      { id: "c4", title: "尾声" },
    ],
  };
}

/** 依次发事件,返回每一步的结果 */
function play(b: PlayBundle, events: EngineEvent[], from: StepResult = newGame(b)): StepResult[] {
  const out = [from];
  for (const e of events) out.push(transition(out[out.length - 1]!.state, e, b));
  return out;
}
const last = (steps: StepResult[]) => steps[steps.length - 1]!;
const kinds = (steps: StepResult[]) => steps.map((s) => s.commands.map((c) => (c.type === "RENDER_BEAT" ? `beat:${c.shot}` : c.type === "SHOW_RECAP" ? `recap:${c.chapter}:${c.after}` : c.type)).join(","));
const A = { type: "ADVANCE" } as const;
const C = { type: "CONTINUE" } as const;
const pick = (optionId: string) => ({ type: "SELECT_OPTION", optionId }) as const;

describe("章节结算判定(ADR-064 D7)", () => {
  it("往后跨章:先出刚离开那一章的结算并停住,CONTINUE 后进下一章;评语按当时的变量挑好", () => {
    const b = bundle();
    const steps = play(b, [A, pick("goB")]);
    const recap = last(steps);
    expect(recap.state.phase).toBe("recap");
    expect(recap.state.recap).toEqual({ chapter: "c1", next: "b1" });
    expect(recap.state.pendingCardId).toBeUndefined();
    expect(recap.commands).toEqual<EngineCommand[]>([
      {
        type: "SHOW_RECAP",
        chapter: "c1",
        index: 0,
        title: "灯市",
        epigraph: "那一夜灯火如昼",
        event: "认出了写信的人",
        quotes: [
          { speaker: "li", text: "走吧。", index: 1, voice: { url: "/v/li.mp3", ms: 900 } },
          { speaker: "su", text: "我信你。", index: 2 },
        ],
        after: "next",
        nextChapter: "c2",
      },
    ]);
    // 停在结算页时推进与选择都不响应
    expect(transition(recap.state, A, b)).toEqual({ state: recap.state, commands: [] });
    const next = transition(recap.state, C, b);
    expect(next.commands[0]).toMatchObject({ type: "RENDER_BEAT", shot: "b1", beatIndex: 0 });
    expect(next.state).toMatchObject({ phase: "beat", visitedChapters: ["c1", "c2"], settledChapters: ["c1"] });
    expect(next.state.recap).toBeUndefined();
  });

  it("「他人眼中的你」不出本线主角自己的评语(章节按作品共用;二期验收发现主角线上出现主角本人的评语)", () => {
    const b: PlayBundle = { ...bundle(), selection: { candidates: [{ storylineId: "main", character: "su", name: "苏", intro: "" }] } };
    const steps = play(b, [{ type: "SELECT_STORYLINE", storylineId: "main" }, A, pick("goB")]);
    expect(last(steps).commands[0]).toMatchObject({ type: "SHOW_RECAP", chapter: "c1", quotes: [{ speaker: "li", text: "走吧。" }] });
    // 不经选角(单线、没有选角卡)时与以前一致
    expect(last(play(bundle(), [A, pick("goB")])).commands[0]).toMatchObject({ quotes: [{ speaker: "li" }, { speaker: "su" }] });
  });

  it("倒叙回到前面的章不结算;再回来时那一章本局已到过,也不重复结算;结局后 CONTINUE 出本章结算", () => {
    const b = bundle();
    const steps = play(b, [A, pick("goB"), C, A, A, A, A, C, C]);
    expect(kinds(steps)).toEqual([
      "beat:a1",
      "SHOW_CHOICES",
      "recap:c1:next",
      "beat:b1",
      "beat:a2",
      "beat:b2",
      "beat:e1",
      "END",
      "recap:c2:ending",
      "",
    ]);
    const ending = steps[8]!;
    expect(ending.state).toMatchObject({ phase: "recap", recap: { chapter: "c2" }, endingShot: "e1" });
    expect(ending.commands[0]).toMatchObject({ quotes: [{ speaker: "wu", text: "辛苦了。" }] });
    expect(ending.commands[0]).not.toHaveProperty("nextChapter");
  });

  it("跳章只结算刚离开的那一章;结局关掉结算(ending.recap=false)时 CONTINUE 不响应", () => {
    const b = bundle();
    const steps = play(b, [A, pick("goD"), C, A, A, C]);
    expect(kinds(steps)).toEqual(["beat:a1", "SHOW_CHOICES", "recap:c1:next", "beat:d1", "beat:e3", "END", ""]);
    expect(steps[2]!.commands[0]).toMatchObject({ nextChapter: "c3", quotes: [{ speaker: "su", text: "你还算可靠。" }, { speaker: "li" }] });
    expect(endingRecapIndex(steps[5]!.state, b)).toBe(-1);
    expect(last(steps).state.phase).toBe("ended");
  });

  it("先去后面的章、再回到前面没去过的章,一样结算;每章一局只结算一次(ADR-095)", () => {
    const b = bundle();
    // d 线先到 c3,再接回 c2 的 b1
    b.storylines[0]!.graph.edges = b.storylines[0]!.graph.edges.map((e) => (e.from === "nd1" ? { from: "nd1", to: "nb1" } : e));
    const steps = play(b, [A, pick("goD"), C, A, C, A, A, A, A, C]);
    expect(kinds(steps)).toEqual(["beat:a1", "SHOW_CHOICES", "recap:c1:next", "beat:d1", "recap:c3:next", "beat:b1", "beat:a2", "beat:b2", "beat:e1", "END", "recap:c2:ending"]);
  });

  it("倒叙时去了新的一章:结算还没结算的那一章,不重复结算倒叙回去的那一章", () => {
    const b = bundle();
    b.storylines[0]!.graph.edges = b.storylines[0]!.graph.edges.map((e) => (e.from === "na2" ? { from: "na2", to: "nd1" } : e));
    expect(kinds(play(b, [A, pick("goB"), C, A, A, C]))).toEqual(["beat:a1", "SHOW_CHOICES", "recap:c1:next", "beat:b1", "beat:a2", "recap:c2:next", "beat:d1"]);
  });

  it("刚离开的那一章没写结算:直接进下一章,去过的章照样记下", () => {
    const b = bundle();
    delete b.chapters![0]!.recap;
    const steps = play(b, [A, pick("goB")]);
    expect(kinds(steps).at(-1)).toBe("beat:b1");
    expect(last(steps).state.visitedChapters).toEqual(["c1", "c2"]);
  });

  it("结局所在章没写结算、或分镜没分章:结局后没有结算", () => {
    const b = bundle();
    delete b.chapters![1]!.recap;
    const ended = last(play(b, [A, pick("goB"), C, A, A, A, A]));
    expect(ended.state.phase).toBe("ended");
    expect(endingRecapIndex(ended.state, b)).toBe(-1);
    expect(transition(ended.state, C, b).commands).toEqual([]);
    const loose = bundle();
    delete loose.shots.e1!.chapter;
    expect(endingRecapIndex(last(play(loose, [A, pick("goB"), C, A, A, A, A])).state, loose)).toBe(-1);
  });

  it("读档:停在结算页的存档重发同一条结算;章节的结算被删了就直接进目标分镜或回到结局页", () => {
    const b = bundle();
    const atRecap = last(play(b, [A, pick("goB")]));
    const save = JSON.parse(JSON.stringify(serialize(atRecap.state)));
    expect(deserialize(save, b)).toEqual(atRecap);
    const gone = bundle();
    delete gone.chapters![0]!.recap;
    const resumed = deserialize(save, gone)!;
    expect(resumed.commands[0]).toMatchObject({ type: "RENDER_BEAT", shot: "b1" });
    expect(resumed.state).toMatchObject({ phase: "beat", visitedChapters: ["c1", "c2"] });

    const afterEnding = last(play(b, [A, pick("goB"), C, A, A, A, A, C]));
    const endSave = JSON.parse(JSON.stringify(serialize(afterEnding.state)));
    expect(deserialize(endSave, b)!.commands[0]).toMatchObject({ type: "SHOW_RECAP", chapter: "c2", after: "ending" });
    const noRecap = bundle();
    delete noRecap.chapters![1]!.recap;
    expect(deserialize(endSave, noRecap)).toEqual({ state: { ...afterEnding.state, phase: "ended", recap: undefined }, commands: [{ type: "END", endingShot: "e1", title: "e1" }] });
  });

  it("存档没记去过哪些章:按所在分镜推出;记着的章已删掉时同样推出", () => {
    const b = bundle();
    const atB1 = last(play(b, [A, pick("goB"), C]));
    const { visitedChapters: _v, settledChapters: _s, ...old } = serialize(atB1.state);
    const restored = deserialize(old as ReturnType<typeof serialize>, b)!;
    expect(restored.state.visitedChapters).toBeUndefined();
    expect(visitedChapters(restored.state, b)).toEqual(["c2"]);
    // 从这里接着记:c1 当作没去过,往那边走先结算 c2,回到 c2 不再结算
    const steps = play(b, [A, C, A], restored);
    expect(kinds(steps).slice(1)).toEqual(["recap:c2:next", "beat:a2", "beat:b2"]);
    expect(last(steps).state.visitedChapters).toEqual(["c2", "c1"]);
    expect(visitedChapters({ visitedChapters: ["c_deleted"], position: { shot: "d1", beatIndex: 0 } }, b)).toEqual(["c3"]);
  });

  it("从回廊某处重来:带着当时去过、结算过哪些章,接着往后走只结算还没结算的", () => {
    const b = bundle();
    let progress: PlayProgress = emptyProgress();
    const events: EngineEvent[] = [A, pick("goB"), C, A, A];
    let cur = newGame(b);
    progress = recordProgress(progress, null, { type: "START" }, cur.state, b);
    for (const e of events) {
      const next = transition(cur.state, e, b);
      progress = recordProgress(progress, cur.state, e, next.state, b);
      cur = next;
    }
    const replay = checkpointFor(progress, b, "a2")!;
    expect(replay).toMatchObject({ visitedChapters: ["c1", "c2"], settledChapters: ["c1"] });
    expect(kinds(play(b, [A], { state: replay, commands: [] })).at(-1)).toBe("beat:b2");
    // 从开头重来:什么都还没去过,跨章照样结算
    const first = checkpointFor(progress, b, "a1")!;
    expect(kinds(play(b, [A, pick("goB")], { state: first, commands: [] })).at(-1)).toBe("recap:c1:next");
  });

  it("没有章节的作品零差异:不结算、不记去过哪些章,CONTINUE 一律不响应", () => {
    const b = bundle();
    delete b.chapters;
    const steps = play(b, [A, pick("goB"), A, A, A, A, C]);
    expect(kinds(steps)).toEqual(["beat:a1", "SHOW_CHOICES", "beat:b1", "beat:a2", "beat:b2", "beat:e1", "END", ""]);
    for (const s of steps) {
      expect(s.state).not.toHaveProperty("visitedChapters");
      expect(s.state).not.toHaveProperty("recap");
    }
  });
});

describe("挑评语(ADR-064 D8)", () => {
  const cond = (v: number) => ({ var: "trust", op: "gte" as const, value: v });
  const quotes = [
    { speaker: "a", text: "a 兜底" },
    { speaker: "b", text: "b 兜底" },
    { speaker: "a", text: "a 条件", condition: cond(1) },
    { speaker: "c", text: "c 兜底" },
    { speaker: "d", text: "d 条件", condition: cond(1) },
    { speaker: "e", text: "e 条件不成立", condition: cond(9) },
  ];

  const trust = (n: number) => ({ [varKeyOf(undefined, "trust")]: n });

  it("只挑满足条件的;带条件的优先,同一个人只取一句,最多三句,按作者写的顺序排", () => {
    expect(pickRecapQuotes(quotes, trust(1)).map((q) => q.text)).toEqual(["b 兜底", "a 条件", "d 条件"]);
    expect(pickRecapQuotes(quotes, trust(0)).map((q) => q.text)).toEqual(["a 兜底", "b 兜底", "c 兜底"]);
    expect(pickRecapQuotes(quotes, trust(1), 5).map((q) => q.text)).toEqual(["b 兜底", "a 条件", "c 兜底", "d 条件"]);
    expect(pickRecapQuotes([{ speaker: "e", text: "只有条件", condition: cond(9) }], trust(0))).toEqual([]);
  });
});

describe("结算进度(ADR-064)", () => {
  it("进入结算页时记下这一章挑中的评语;读档与停在结算页上的重复事件不重复记", () => {
    const b = bundle();
    let progress = emptyProgress();
    let cur: StepResult = newGame(b);
    const times = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"];
    for (const e of [A, pick("goB"), A, C, A, A, A, A, C, C] as EngineEvent[]) {
      const next = transition(cur.state, e, b);
      progress = recordProgress(progress, cur.state, e, next.state, b, () => times.shift()!);
      cur = next;
    }
    expect(progress.recaps).toEqual({
      c1: { quotes: [{ speaker: "li", text: "走吧。", index: 1 }, { speaker: "su", text: "我信你。", index: 2 }], at: expect.any(String) },
      c2: { quotes: [{ speaker: "wu", text: "辛苦了。", index: 0 }], at: expect.any(String) },
    });
    const loaded = recordProgress(progress, null, { type: "LOAD", save: serialize(cur.state) }, cur.state as EngineState, b);
    expect(loaded).toBe(progress);
  });

  it("跨章走的连线在进结算页时记:选项跳转记选择线,不会在确认后记成一条不存在的图边;读档停在结算页不记", () => {
    const b = bundle();
    // a1 的选项直接跳到 c2 的 b2(图里没有 na1 → nb2 这条边)
    b.shots.a1!.choices[0]!.options.push({ id: "jump", label: "直奔", effects: [], goto: "b2" });
    let progress = recordProgress(emptyProgress(), null, { type: "START" }, newGame(b).state, b);
    let cur: StepResult = newGame(b);
    for (const e of [A, pick("jump")] as EngineEvent[]) {
      const next = transition(cur.state, e, b);
      progress = recordProgress(progress, cur.state, e, next.state, b);
      cur = next;
    }
    expect(cur.state).toMatchObject({ phase: "recap", recap: { chapter: "c1", next: "b2" } });
    expect(progress.takenLinks).toEqual(["main|n0->na1", "main|choice:jump"]);
    expect(progress.visitedShots).toEqual(["a1"]);
    const loaded = recordProgress(progress, null, { type: "LOAD", save: serialize(cur.state) }, cur.state, b);
    expect(loaded.takenLinks).toEqual(progress.takenLinks);
    const next = transition(cur.state, C, b);
    progress = recordProgress(progress, cur.state, C, next.state, b);
    expect(progress.takenLinks).toEqual(["main|n0->na1", "main|choice:jump"]);
    expect(progress.visitedShots).toEqual(["a1", "b2"]);
    expect(Object.keys(progress.checkpoints)).toEqual(["a1", "b2"]);
    // 沿图边跨章照样记图边
    const edge = play(b, [A, pick("goB")]);
    const viaEdge = recordProgress(emptyProgress(), edge[1]!.state, pick("goB"), edge[2]!.state, b);
    expect(viaEdge.takenLinks).toEqual(["main|na1->nb1"]);
  });

  it("读进度时清掉不合法的记录;合并时同一章取较晚的那次", () => {
    const raw = { recaps: { c1: { quotes: [{ speaker: "su", text: "好", index: 2 }, { speaker: "li", text: "走", index: -1 }, { speaker: 1 }], at: "2026-11-01" }, bad: { quotes: "x", at: "y" } } };
    expect(normalizeProgress(raw).recaps).toEqual({ c1: { quotes: [{ speaker: "su", text: "好", index: 2 }, { speaker: "li", text: "走" }], at: "2026-11-01" } });
    expect(normalizeProgress({}).recaps).toBeUndefined();
    const a = { ...emptyProgress(), recaps: { c1: { quotes: [], at: "2026-11-02" } } };
    const bb = { ...emptyProgress(), recaps: { c1: { quotes: [{ speaker: "su", text: "旧" }], at: "2026-11-01" }, c2: { quotes: [], at: "2026-10-01" } } };
    expect(mergeProgress(a, bb).recaps).toEqual({ c1: { quotes: [], at: "2026-11-02" }, c2: { quotes: [], at: "2026-10-01" } });
    expect(mergeProgress(emptyProgress(), emptyProgress())).not.toHaveProperty("recaps");
  });
});
