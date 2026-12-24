import { describe, expect, it } from "vitest";
import type { Condition, VarValue } from "@actiwave/dsl";
import { outcomeMark, type ChapterOutcome, type EngineState, type StopLoss, type WalkedChapter } from "@actiwave/runtime-core";
import { arrivalNote, keepSteps, lockBadge, lockNeed, lossLines, stepDials, turnDial, walkBadge, walkedLinks } from "./walk-view";

const TRUST = "nemo.trust";
const NAMES = "$global.names";
const KEYS = [TRUST, NAMES];
const titleOf = (key: string) => ({ [TRUST]: "尼莫的信任", [NAMES]: "知道船名" })[key] ?? key;
const atLeast = (value: number): Condition => ({ entity: "nemo", var: "trust", op: "gte", value });

const names = { variable: titleOf, shot: (id: string) => ({ fin: "浮上水面" })[id] ?? id, chapter: (id: string) => id.toUpperCase() };
const BEFORE: Record<string, VarValue> = { [TRUST]: 1, [NAMES]: false };
/** 走完一章的一种结果:信任、船名,去了哪 */
const outcome = (trust: number, known: boolean, over: Partial<EngineState> = {}): ChapterOutcome => ({
  state: { schemaVersion: 1, vars: { [TRUST]: trust, [NAMES]: known }, visitedChapters: ["a", "b"], phase: "route", ...over } as EngineState,
  choices: [],
});
const step = (outcomes: ChapterOutcome[], chosen = 0, over: Partial<WalkedChapter> = {}): WalkedChapter => ({ chapter: "b", before: BEFORE, outcomes, chosen, carried: [], ...over });

describe("走一遍怎么写", () => {
  it("锁着的一章:只比一个数时写现在多少、还差多少,别的照写条件", () => {
    expect(lockBadge(atLeast(2), BEFORE, titleOf)).toBe("尼莫的信任 1，要 2");
    expect(lockNeed(atLeast(3), BEFORE, titleOf)).toBe("还差 2 点尼莫的信任");
    expect(lockNeed({ entity: "nemo", var: "trust", op: "lt", value: 1 }, BEFORE, titleOf)).toMatch(/现在是 1$/);
    const known: Condition = { var: "names", op: "eq", value: true };
    expect(lockNeed(known, BEFORE, titleOf)).toBe(lockBadge(known, BEFORE, titleOf));
  });

  it("图上的小标签:能去、锁着、还差几处、错过;去过的不用写", () => {
    expect(walkBadge({ chapter: "b", state: "open", closes: [] }, BEFORE, titleOf)).toEqual({ text: "现在可以去", tone: "open" });
    expect(walkBadge({ chapter: "b", state: "partial", short: 2 }, BEFORE, titleOf)?.text).toBe("还要走完 2 处");
    expect(walkBadge({ chapter: "b", state: "missed" }, BEFORE, titleOf)?.text).toBe("错过了");
    expect(walkBadge({ chapter: "b", state: "visited", order: 1 }, BEFORE, titleOf)).toBeNull();
  });

  it("一章里能拨的几项:只列会变的,数从小到大写成加减", () => {
    const four = step([outcome(2, true), outcome(1, false), outcome(0, false), outcome(1, true)], 1);
    expect(stepDials(four, KEYS, 1, names)).toEqual([
      { key: TRUST, label: "这章里尼莫的信任", value: "0", options: [{ value: "-1", label: "−1" }, { value: "0", label: "不变" }, { value: "1", label: "+1" }] },
      { key: NAMES, label: "这章里知道船名", value: "false", options: [{ value: "true", label: "是" }, { value: "false", label: "否" }] },
    ]);
    expect(stepDials(step([outcome(1, false)]), KEYS, 1, names)).toEqual([]);
  });

  it("走完去的地方不一样时,也能拨:回来选、直接去了哪一章、到了结局", () => {
    const s = step([outcome(1, false), outcome(1, false, { visitedChapters: ["a", "b", "c"] }), outcome(1, false, { phase: "ended", endingShot: "fin" })]);
    expect(stepDials(s, KEYS, 1, names)).toMatchObject([{ label: "走到哪", options: [{ label: "回来选下一章" }, { label: "直接去「C」" }, { label: "「浮上水面」" }] }]);
  });

  it("拨一项:取这一项对得上、别的尽量不变的那种结果", () => {
    const s = step([outcome(2, true), outcome(1, false), outcome(2, false)], 1);
    const picked = turnDial(s, KEYS, 1, TRUST, "1");
    expect(picked).toBe(outcomeMark(s.outcomes[2]!, BEFORE, KEYS, 1));
    // 船名变成「是」只有信任也 +1 的那一种
    expect(turnDial(s, KEYS, 1, NAMES, "true")).toBe(outcomeMark(s.outcomes[0]!, BEFORE, KEYS, 1));
  });

  it("记下走过的几步,线画在相邻两章之间,剧情直接带去的也算", () => {
    const list = [step([outcome(1, false, { visitedChapters: ["a", "x"] })], 0, { chapter: "a", carried: ["x"] }), step([outcome(2, false, { visitedChapters: ["a", "x", "b"] })])];
    expect(keepSteps(list, KEYS).map((s) => s.chapter)).toEqual(["a", "b"]);
    expect(JSON.parse(keepSteps(list, KEYS)[1]!.mark!)).toEqual([1, false, null, []]);
    expect([...walkedLinks(list)]).toEqual(["a>x", "x>b"]);
  });
});

describe("从这一章试玩:到这里时的数值", () => {
  it("写这样走可能是多少", () => {
    expect(arrivalNote({ min: 0, max: 2, values: [] })).toBe("这样走，可能是 0 到 2");
    expect(arrivalNote({ min: 5, max: 5, values: [] })).toBe("这样走，一直是 5");
    expect(arrivalNote({ values: [false] })).toBe("这样走，一直是「否」");
    expect(arrivalNote({ values: [true, false] })).toBe("这样走，「是」「否」都可能");
    expect(arrivalNote(undefined)).toBe("");
  });
});

describe("玩家不来这里会少什么", () => {
  it("同一幕的几个选项并成一行;剧情写几幕;结局、章各一行", () => {
    const loss: StopLoss = {
      chapters: ["lib"],
      options: [{ shot: "e1", cardId: "c", optionId: "x", label: "念出船名" }, { shot: "e1", cardId: "c", optionId: "y", label: "问他" }, { shot: "e2", cardId: "c", optionId: "z", label: "拿出铁盒", hidden: true }],
      scenes: [{ from: "e3", shots: ["s1", "s2"] }],
      endings: ["fin"],
      helps: [],
    };
    expect(lossLines(loss, { shot: names.shot, chapter: names.chapter, chapterOf: () => "e" })).toEqual([
      { icon: "route", target: { chapter: "lib" }, title: "LIB", text: "这一章也去不了" },
      { icon: "lock", target: { shot: "e1" }, title: "E · e1", text: "2 个选项会锁住：「念出船名」「问他」" },
      { icon: "lock", target: { shot: "e2" }, title: "E · e2", text: "1 个选项不会出现：「拿出铁盒」" },
      { icon: "tree", target: { shot: "e3" }, title: "E · e3", text: "1 条剧情走不到：「s1」等 2 幕" },
      { icon: "flag", target: { shot: "fin" }, title: "E · 浮上水面", text: "这个结局走不到" },
    ]);
  });
});
