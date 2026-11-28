import { describe, expect, it } from "vitest";
import { varKeyOf, type Beat } from "@actiwave/dsl";
import { deserialize, newGame, serialize, transition, type EngineEvent, type EngineState, type PlayBundle } from "./engine";
import { checkpointFor, emptyProgress, hasNewEndings, mergeProgress, normalizeProgress, recordProgress, seenBeatKey, type PlayProgress } from "./progress";

const beat = (id: string): Beat => ({ id, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" });

/** start → s1（第 1 拍后选择卡：optA 跳 s2；optB 继续）→ [hp≥50 → endA | 兜底 → s2] → s2 → endB */
function bundle(): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "测试" },
    variables: [{ key: "hp", type: "number", initial: 100 }],
    codex: [],
    storylines: [
      {
        id: "main",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_s1", kind: "shot", shot: "s1" },
            { id: "n_s2", kind: "shot", shot: "s2" },
            { id: "n_endA", kind: "ending", shot: "endA" },
            { id: "n_endB", kind: "ending", shot: "endB" },
          ],
          edges: [
            { from: "n_start", to: "n_s1" },
            { from: "n_s1", to: "n_endA", guard: { var: "hp", op: "gte", value: 50 } },
            { from: "n_s1", to: "n_s2" },
            { from: "n_s2", to: "n_endB" },
          ],
        },
      },
    ],
    shots: {
      s1: {
        id: "s1",
        beats: [beat("a"), beat("b")],
        choices: [{ id: "c1", anchorBeat: "a", narration: "", options: [
          { id: "optA", label: "冲", effects: [{ key: "hp", op: "add", value: -80 }], goto: "s2" },
          { id: "optB", label: "等", effects: [] },
        ] }],
        effects: [],
      },
      s2: { id: "s2", beats: [beat("c")], choices: [], effects: [{ key: "hp", op: "add", value: -1 }] },
      endA: { id: "endA", title: "结局 A", beats: [beat("d")], choices: [], effects: [] },
      endB: { id: "endB", title: "结局 B", beats: [beat("e")], choices: [], effects: [] },
    },
  };
}

/** 从开局起按事件推进，每步记录进度 */
function play(b: PlayBundle, events: EngineEvent[], progress: PlayProgress = emptyProgress()) {
  let step = newGame(b);
  progress = recordProgress(progress, null, { type: "START" }, step.state, b, () => "t0");
  events.forEach((event, i) => {
    const before = step.state;
    step = transition(before, event, b);
    progress = recordProgress(progress, before, event, step.state, b, () => `t${i + 1}`);
  });
  return { state: step.state, progress };
}

const ADV: EngineEvent = { type: "ADVANCE" };

describe("recordProgress", () => {
  it("记录进入的幕、走过的图边与达成的结局", () => {
    const b = bundle();
    const { state, progress } = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optB" }, ADV, ADV]);
    expect(state.phase).toBe("ended");
    expect(state.endingShot).toBe("endA");
    expect(progress.visitedShots).toEqual(["s1", "endA"]);
    expect(progress.takenLinks).toEqual(["main|n_start->n_s1", "main|n_s1->n_endA"]);
    expect(progress.choices).toEqual(["s1:optB"]);
    expect(progress.endings).toEqual([{ shot: "endA", at: "t4" }]);
    expect(Object.keys(progress.checkpoints).sort()).toEqual(["endA", "s1"]);
  });

  it("选项跳转记为选择线，回放点带上选项效果后的变量", () => {
    const b = bundle();
    const { progress } = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optA" }]);
    expect(progress.takenLinks).toContain("main|choice:optA");
    expect(progress.checkpoints.s2!.vars[varKeyOf(undefined, "hp")]).toBe(19); // 100 - 80（选项）- 1（s2 进镜效果）
  });

  it("同一拍的重复渲染、读档不计入；没有变化时返回原对象", () => {
    const b = bundle();
    const { state, progress } = play(b, []);
    const same = recordProgress(progress, state, { type: "ADVANCE" }, state, b);
    expect(same).toBe(progress);
    const loaded = recordProgress(progress, state, { type: "LOAD", save: serialize(state) }, state, b);
    expect(loaded).toBe(progress);
  });

  it("看完一拍（往下推进）才记为看过；正在看的那拍不算；旧进度缺省为空", () => {
    const b = bundle();
    const started = play(b, []).progress;
    expect(started.seenBeats).toEqual([]);
    const { progress } = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optB" }, ADV, ADV]);
    expect(progress.seenBeats).toContain(seenBeatKey("s1", 0));
    expect(normalizeProgress({ version: 1, visitedShots: ["s1"] }).seenBeats).toEqual([]);
    expect(mergeProgress({ ...emptyProgress(), seenBeats: ["a#0"] }, { ...emptyProgress(), seenBeats: ["b#1"] }).seenBeats.sort()).toEqual(["a#0", "b#1"]);
  });

  it("新结局角标：上次打开回廊之后达成的结局算新；读写与合并保留较晚的打开时间", () => {
    const p = { ...emptyProgress(), endings: [{ shot: "e1", at: "2026-11-27T10:00:00Z" }] };
    expect(hasNewEndings(emptyProgress())).toBe(false);
    expect(hasNewEndings(p)).toBe(true);
    expect(hasNewEndings({ ...p, galleryOpenedAt: "2026-11-27T11:00:00Z" })).toBe(false);
    expect(normalizeProgress({ ...p, galleryOpenedAt: "2026-11-27T11:00:00Z" }).galleryOpenedAt).toBe("2026-11-27T11:00:00Z");
    expect(normalizeProgress({ ...p, galleryOpenedAt: 3 })).not.toHaveProperty("galleryOpenedAt");
    expect(mergeProgress({ ...p, galleryOpenedAt: "2026-11-27T09:00:00Z" }, { ...p, galleryOpenedAt: "2026-11-27T11:00:00Z" }).galleryOpenedAt).toBe("2026-11-27T11:00:00Z");
    expect(mergeProgress(emptyProgress(), emptyProgress())).not.toHaveProperty("galleryOpenedAt");
  });

  it("图鉴看过的条目：读入只留字符串，合并取并集，旧进度缺省（ADR-063）", () => {
    const p = emptyProgress();
    expect(normalizeProgress({ ...p, codexViewed: ["lin", 3, "jade"] }).codexViewed).toEqual(["lin", "jade"]);
    expect(normalizeProgress(p)).not.toHaveProperty("codexViewed");
    expect(mergeProgress({ ...p, codexViewed: ["lin"] }, { ...p, codexViewed: ["jade", "lin"] }).codexViewed).toEqual(["lin", "jade"]);
    expect(mergeProgress({ ...p, codexViewed: ["lin"] }, p).codexViewed).toEqual(["lin"]);
    expect(mergeProgress(p, p)).not.toHaveProperty("codexViewed");
  });

  it("结局只记首次达成时间，重玩累积", () => {
    const b = bundle();
    const first = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optB" }, ADV, ADV]).progress;
    const second = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optA" }, ADV, ADV], first).progress;
    expect(second.endings.map((e) => e.shot)).toEqual(["endA", "endB"]);
    expect(second.endings[0]!.at).toBe("t4");
    expect(second.visitedShots.sort()).toEqual(["endA", "endB", "s1", "s2"]);
    expect(second.choices.sort()).toEqual(["s1:optA", "s1:optB"]);
  });
});

describe("checkpointFor", () => {
  it("从回放点重玩：读档路径可直接恢复，停在该幕第 0 拍", () => {
    const b = bundle();
    const { progress } = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optA" }]);
    const cp = checkpointFor(progress, b, "s2")!;
    expect(cp.position).toEqual({ shot: "s2", beatIndex: 0 });
    const restored = deserialize(serialize(cp), b)!;
    expect(restored.commands[0]).toMatchObject({ type: "RENDER_BEAT", shot: "s2", beatIndex: 0 });
    // 继续玩下去照常走到结局
    const atEnding = transition(restored.state, ADV, b).state;
    expect(transition(atEnding, ADV, b).state.endingShot).toBe("endB");
  });

  it("分镜删除、剧情线删除、变量类型改变时失效；新增变量补初值", () => {
    const b = bundle();
    const { progress } = play(b, [ADV, { type: "SELECT_OPTION", optionId: "optA" }]);
    expect(checkpointFor(progress, b, "endA")).toBeNull(); // 没去过
    const noShot = { ...b, shots: { ...b.shots, s2: undefined } } as unknown as PlayBundle;
    expect(checkpointFor(progress, noShot, "s2")).toBeNull();
    expect(checkpointFor(progress, { ...b, storylines: [{ ...b.storylines[0]!, id: "other" }] }, "s2")).toBeNull();
    const retyped: PlayBundle = { ...b, variables: [{ key: "hp", type: "string", initial: "满" }] };
    expect(checkpointFor(progress, retyped, "s2")).toBeNull();
    const added: PlayBundle = { ...b, variables: [...b.variables, { key: "luck", type: "boolean", initial: true }] };
    expect(checkpointFor(progress, added, "s2")!.vars).toEqual({ [varKeyOf(undefined, "hp")]: 19, [varKeyOf(undefined, "luck")]: true });
  });
});

describe("normalize / merge", () => {
  it("坏数据得到空进度，非法回放点被丢弃", () => {
    expect(normalizeProgress(null)).toEqual(emptyProgress());
    const p = normalizeProgress({ visitedShots: ["s1", 3], checkpoints: { s1: { schemaVersion: 1 } }, endings: [{ shot: "e" }, 5] });
    expect(p.visitedShots).toEqual(["s1"]);
    expect(p.checkpoints).toEqual({});
    expect(p.endings).toHaveLength(1);
  });

  it("合并取并集，结局取较早时间，回放点以 primary 为准", () => {
    const cp = (hp: number) => ({ schemaVersion: 1, vars: { hp }, position: { shot: "s1", beatIndex: 0 }, phase: "beat" }) as EngineState;
    const a: PlayProgress = { ...emptyProgress(), visitedShots: ["s1"], endings: [{ shot: "e", at: "2026-02" }], checkpoints: { s1: cp(1) } };
    const b: PlayProgress = { ...emptyProgress(), visitedShots: ["s2"], endings: [{ shot: "e", at: "2026-01" }], checkpoints: { s1: cp(2) } };
    const m = mergeProgress(a, b);
    expect(m.visitedShots).toEqual(["s1", "s2"]);
    expect(m.endings).toEqual([{ shot: "e", at: "2026-01" }]);
    expect(m.checkpoints.s1!.vars.hp).toBe(1);
  });
});
