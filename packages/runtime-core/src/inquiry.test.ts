import { describe, expect, it } from "vitest";
import type { ChoiceOption } from "@actiwave/dsl";
import { deserialize, newGame, peekNextBeat, serialize, transition, type BundleBeat as Beat, type EngineCommand, type EngineEvent, type EngineState, type PlayBundle } from "./engine";
import { analyzePaths, type PathReport } from "./paths";
import { checkpointFor, emptyProgress, recordProgress } from "./progress";

/** 问询式选择卡(ADR-063 C5) */

const beat = (id: string, description = ""): Beat => ({
  id,
  durationMs: 2000,
  description,
  shotSize: "中景",
  cameraMove: "固定",
  lighting: "",
  dialogue: [],
  sfx: "",
});

const ask = (id: string, label: string, extra: Partial<ChoiceOption> = {}): ChoiceOption => ({ id, label, effects: [], revisit: true, ...extra });

/**
 * start → hub(拍 h0 挂问询卡,h1 收尾)→ [trust≥2 → good | 兜底 → bad]
 * 卡上:问灯谜(问询,跳 qa,trust+1)、问来历(问询,不跳,trust+1)、留下(trust+5)、告辞。
 * qa 是问询分支:在图里但没有连线,两拍。
 */
function inquiryBundle(extraOptions: ChoiceOption[] = []): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "灯市" },
    variables: [{ key: "trust", type: "number", initial: 0 }],
    codex: [],
    storylines: [
      {
        id: "main",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_hub", kind: "shot", shot: "hub" },
            { id: "n_qa", kind: "shot", shot: "qa" },
            { id: "n_good", kind: "ending", shot: "good" },
            { id: "n_bad", kind: "ending", shot: "bad" },
          ],
          edges: [
            { from: "n_start", to: "n_hub" },
            { from: "n_hub", to: "n_good", guard: { var: "trust", op: "gte", value: 2 } },
            { from: "n_hub", to: "n_bad" },
          ],
        },
      },
    ],
    shots: {
      hub: {
        id: "hub",
        title: "灯摊",
        beats: [beat("h0", "灯笼匠看着你"), beat("h1", "夜深了")],
        choices: [
          {
            id: "card",
            anchorBeat: "h0",
            narration: "想问点什么?",
            options: [
              ask("riddle", "问灯谜", { goto: "qa", effects: [{ key: "trust", op: "add", value: 1 }] }),
              ask("origin", "问来历", { effects: [{ key: "trust", op: "add", value: 1 }] }),
              { id: "stay", label: "留下", effects: [{ key: "trust", op: "add", value: 5 }] },
              { id: "leave", label: "告辞", effects: [] },
              ...extraOptions,
            ],
          },
        ],
        effects: [],
      },
      qa: { id: "qa", title: "灯谜", beats: [beat("q0", "灯谜是"), beat("q1", "谜底是")], choices: [], effects: [] },
      good: { id: "good", title: "同游", beats: [beat("g0")], choices: [], effects: [] },
      bad: { id: "bad", title: "独归", beats: [beat("b0")], choices: [], effects: [] },
    },
  };
}

const step = (b: PlayBundle, state: EngineState, ...events: EngineEvent[]) => {
  let out = { state, commands: [] as EngineCommand[] };
  for (const e of events) out = transition(out.state, e, b);
  return out;
};
const pick = (optionId: string): EngineEvent => ({ type: "SELECT_OPTION", optionId });
const ADVANCE: EngineEvent = { type: "ADVANCE" };
const labels = (commands: EngineCommand[]) => {
  const cmd = commands.at(-1);
  if (cmd?.type !== "SHOW_CHOICES") throw new Error(`应停在选择卡,实际 ${cmd?.type}`);
  return cmd.options.map((o) => o.label);
};
/** 开局停在问询卡上 */
const atCard = (b: PlayBundle) => step(b, newGame(b).state, ADVANCE);

describe("问询选项:引擎", () => {
  it("问两次再离开:问询分支播完回到同一张卡,问过的不再显示;离开时清掉问询记录", () => {
    const b = inquiryBundle();
    const card = atCard(b);
    expect(labels(card.commands)).toEqual(["问灯谜", "问来历", "留下", "告辞"]);

    const detour = step(b, card.state, pick("riddle"));
    expect(detour.state.position).toEqual({ shot: "qa", beatIndex: 0 });
    expect(detour.state.returns).toEqual([{ shot: "hub", beatIndex: 0, cardId: "card" }]);
    expect(detour.state.asked).toEqual({ "hub/card": ["riddle"] });

    const back = step(b, detour.state, ADVANCE, ADVANCE); // q0 → q1 → 播完回卡
    expect(back.state.phase).toBe("choices");
    expect(back.state.position).toEqual({ shot: "hub", beatIndex: 0 });
    expect(back.state.returns).toBeUndefined();
    expect(labels(back.commands)).toEqual(["问来历", "留下", "告辞"]);

    const asked = step(b, back.state, pick("origin")); // 不跳转:效果生效,直接回到卡上
    expect(asked.state.phase).toBe("choices");
    expect(labels(asked.commands)).toEqual(["留下", "告辞"]);
    expect(asked.state.vars["$global.trust"]).toBe(2);

    const left = step(b, asked.state, pick("leave"));
    expect(left.state.position).toEqual({ shot: "hub", beatIndex: 1 });
    expect(left.state.asked).toBeUndefined();
    expect(step(b, left.state, ADVANCE, ADVANCE).state.endingShot).toBe("good"); // 问出的 trust 影响去向
  });

  it("问过的问询选项再选 → 忽略,状态不变", () => {
    const b = inquiryBundle();
    const asked = step(b, atCard(b).state, pick("origin"));
    const again = transition(asked.state, pick("origin"), b);
    expect(again.state).toBe(asked.state);
    expect(again.commands).toEqual([]);
  });

  it("存档读回:问询分支里读档播完仍回到卡上;卡上读档不显示问过的选项;旧存档没有问询字段照常读", () => {
    const b = inquiryBundle();
    const detour = step(b, atCard(b).state, pick("riddle"));
    const restored = deserialize(JSON.parse(JSON.stringify(serialize(detour.state))), b)!;
    expect(restored.state.returns).toEqual(detour.state.returns);
    const back = step(b, restored.state, ADVANCE, ADVANCE);
    expect(labels(back.commands)).toEqual(["问来历", "留下", "告辞"]);

    const onCard = deserialize(JSON.parse(JSON.stringify(serialize(back.state))), b)!;
    expect(labels(onCard.commands)).toEqual(["问来历", "留下", "告辞"]);

    const { asked: _a, returns: _r, ...old } = serialize(atCard(b).state);
    expect(labels(deserialize(old, b)!.commands)).toEqual(["问灯谜", "问来历", "留下", "告辞"]);
  });

  it("存档里的问询字段不合法或指向已删的卡:丢掉坏项,照常读档", () => {
    const b = inquiryBundle();
    const save = serialize(step(b, atCard(b).state, pick("riddle")).state);
    const bad = { ...save, asked: { "hub/card": "riddle", "x/y": [1, "ok"] }, returns: [null, { shot: "gone", beatIndex: 0, cardId: "card" }, ...save.returns!] } as unknown as typeof save;
    const restored = deserialize(bad, b)!;
    expect(restored.state.asked).toEqual({ "x/y": ["ok"] });
    expect(restored.state.returns).toEqual([{ shot: "hub", beatIndex: 0, cardId: "card" }]);
  });

  it("问询分支播完前预取不越过去(要回到卡上);问询分支跳到结局照常结束", () => {
    const b = inquiryBundle([ask("doom", "问禁忌", { goto: "bad" })]);
    const lastBeat = step(b, atCard(b).state, pick("riddle"), ADVANCE);
    expect(lastBeat.state.position).toEqual({ shot: "qa", beatIndex: 1 });
    expect(peekNextBeat(lastBeat.state, b)).toBeNull();

    const doom = step(b, atCard(b).state, pick("doom"), ADVANCE);
    expect(doom.state.phase).toBe("ended");
    expect(doom.state.endingShot).toBe("bad");
    expect(doom.state.returns).toBeUndefined();
  });

  it("问询分支里带跳转的普通选项是真正的分支:不再回到问询卡", () => {
    const b = inquiryBundle();
    b.shots.qa!.choices = [
      { id: "qa_card", anchorBeat: "q1", narration: "", options: [{ id: "run", label: "跟上去", effects: [], goto: "good" }, { id: "stay_qa", label: "听完", effects: [] }] },
    ];
    const inQa = step(b, atCard(b).state, pick("riddle"), ADVANCE, ADVANCE);
    expect(labels(inQa.commands)).toEqual(["跟上去", "听完"]);
    const branch = step(b, inQa.state, pick("run"));
    expect(branch.state.returns).toBeUndefined();
    expect(branch.state.position?.shot).toBe("good");
    // 不带跳转的普通选项:播完这一镜仍回到问询卡
    const listen = step(b, inQa.state, pick("stay_qa"));
    expect(labels(listen.commands)).toEqual(["问来历", "留下", "告辞"]);
  });

  it("问询分支又走回了这张卡(跳回本镜):返回栈截掉,不会重复回来", () => {
    const b = inquiryBundle([ask("again", "再看一遍", { goto: "hub" })]);
    const replay = step(b, atCard(b).state, pick("again"));
    expect(replay.state.returns).toHaveLength(1);
    const card = step(b, replay.state, ADVANCE); // 本镜 h0 播完,自然停在卡上
    expect(card.state.returns).toBeUndefined();
    expect(labels(card.commands)).toEqual(["问灯谜", "问来历", "留下", "告辞"]);
    const left = step(b, card.state, pick("leave"), ADVANCE, ADVANCE);
    expect(left.state.endingShot).toBe("bad");
  });
});

describe("问询选项:进度与回放点", () => {
  it("回到卡上不算进入新的一幕(不覆盖回放点);问询分支的回放点带着返回点", () => {
    const b = inquiryBundle();
    let progress = emptyProgress();
    let state: EngineState | null = null;
    const send = (event: EngineEvent) => {
      const next = event.type === "START" ? newGame(b) : transition(state!, event, b);
      progress = recordProgress(progress, state, event, next.state, b, () => "t");
      state = next.state;
    };
    send({ type: "START" });
    send(ADVANCE);
    send(pick("riddle"));
    send(ADVANCE);
    send(ADVANCE); // 回到卡上
    expect(progress.checkpoints.hub!.vars["$global.trust"]).toBe(0);
    const qa = checkpointFor(progress, b, "qa")!;
    expect(qa.returns).toEqual([{ shot: "hub", beatIndex: 0, cardId: "card" }]);
    const fromQa = step(b, qa, ADVANCE, ADVANCE);
    expect(fromQa.state.phase).toBe("choices"); // 从问询分支重来,播完仍回到卡上
  });
});

const waysOf = (r: PathReport) => r.rows.flatMap((row) => row.samples).map((p) => [p.choices.map((c) => c.label).join(">"), p.shot]);

describe("问询选项:路径分析", () => {
  it("问询不影响去向时不重复计数:只按离开的选项分路", () => {
    const b = inquiryBundle();
    for (const o of b.shots.hub!.choices[0]!.options) if (o.revisit) o.effects = [];
    const report = analyzePaths(b);
    expect(waysOf(report)).toEqual([
      ["留下", "good"],
      ["告辞", "bad"],
    ]);
    expect(report.endings.map((e) => [e.shot, e.reached])).toEqual([
      ["good", 1],
      ["bad", 1],
    ]);
  });

  it("问询改变了变量:另走一条「全部问一遍再离开」;问询分支的分镜算走到过", () => {
    const report = analyzePaths(inquiryBundle());
    expect(waysOf(report)).toEqual([
      ["留下", "good"],
      ["告辞", "bad"],
      ["问灯谜>问来历>留下", "good"],
      ["问灯谜>问来历>告辞", "good"],
    ]);
    expect(report.rows.flatMap((x) => x.samples).find((x) => x.choices.length === 3)!.choices.filter((c) => c.revisit).map((c) => c.label)).toEqual(["问灯谜", "问来历"]);
    expect(report.nodes.find((n) => n.shot === "qa")!.visits).toBeGreaterThan(0);
    expect(report.outcomes.ending === report.ways).toBe(true);
  });
});
