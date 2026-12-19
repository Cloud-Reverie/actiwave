import { describe, expect, it } from "vitest";
import type { Project, ShotBoard } from "@actiwave/dsl";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, rebuildWork, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { askUserOutput, codexEditSpec, EDIT_TOOLS, runEdit, shotEditSpec, textReplaceSpec, workEditMetaSpec, type EditState } from "./edit-tools";
import { toJsonSchema, ToolInputError } from "./tools";

const tool = (name: string) => EDIT_TOOLS.find((t) => t.spec.name === name)!;
const base: WorkCopy = { project: DEMO_PROJECT, boards: {} };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
let seq = 0;
const ids = { newContentId: (p: "beat" | "line") => `${p}_t${++seq}`, newEntityId: () => `ent_t${++seq}` };
const edit = (name: string, input: unknown, state: EditState) => runEdit(tool(name), tool(name).spec.input.parse(input), state, ids);
const shot = (w: WorkCopy, id: string) => w.project.shots.find((s) => s.id === id)!;
const line = (w: WorkCopy, shotId: string, lineId: string) => shot(w, shotId).beats.flatMap((b) => b.dialogue).find((l) => l.id === lineId);

/** 把改动集整个应用到 base 上(模拟应用) */
function applyAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of staged) {
    const r = applyChange(w, c);
    expect(r.outcome.status).toBe("applied");
    w = r.work;
  }
  return w;
}

/** 倒着撤销每一项 */
function undoAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of [...staged].reverse()) {
    const r = applyChange(w, invertChange(c));
    expect(r.outcome.status).toBe("applied");
    w = r.work;
  }
  return w;
}

describe("改稿工具:暂存与合并", () => {
  it("shot_edit 改一句台词:只进暂存区,工作副本跟着变,卡片上有原和改", () => {
    const r = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: "顾小姐,你为什么盯上这件案子?" }] }, start());
    expect(r.state.staged).toHaveLength(1);
    expect(line(r.state.work, "s1_shen", "l_demo_3")?.text).toBe("顾小姐,你为什么盯上这件案子?");
    expect(line(base, "s1_shen", "l_demo_3")?.text).toMatch(/案子不说谎/);
    const [view] = describeChanges(base, r.state.work, r.state.staged);
    expect(view).toMatchObject({ id: "c1", group: { res: "shot", id: "s1_shen", title: "雾夜现场·沈砚" }, where: "第 1 拍 · 沈砚", field: "台词", kind: "set" });
    expect(view!.before).toMatch(/案子不说谎/);
    expect(r.output.summary).toMatch(/暂存了 1 处/);
    expect(JSON.parse(r.output.text).reminder).toMatch(/还没有写进作品/);
  });

  it("同一句改两次合成一项;改回原样这一项就去掉", () => {
    let s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: "第一版" }] }, start()).state;
    s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: "第二版" }] }, s).state;
    expect(s.staged).toHaveLength(1);
    const op = s.staged[0]!.ops[0] as { old?: unknown; value?: unknown };
    expect(op.old).toMatch(/案子不说谎/);
    expect(op.value).toBe("第二版");
    const original = line(base, "s1_shen", "l_demo_3")!.text;
    s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: original }] }, s).state;
    expect(s.staged).toHaveLength(0);
  });

  it("加一句再改它:改进「新加」那一项;再删掉它:两项一起去掉", () => {
    let s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "add_line", beat: 2, speaker: "沈砚", text: "退后。" }] }, start()).state;
    const added = shot(s.work, "s1_shen").beats[1]!.dialogue[0]!;
    expect(added.speaker).toBe("沈砚");
    s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: added.id, text: "顾小姐,退后。" }] }, s).state;
    expect(s.staged).toHaveLength(1);
    expect((s.staged[0]!.ops[0] as unknown as { item: { text: string } }).item.text).toBe("顾小姐,退后。");
    s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "remove_line", line: added.id }] }, s).state;
    expect(s.staged).toHaveLength(0);
  });

  it("一次调用里多处修改按顺序拼:改说话人、改原文、调顺序、加一拍", () => {
    const r = edit("shot_edit", {
      shot: "雾夜现场·沈砚",
      edits: [
        { action: "set_line", line: "l_demo_2", speaker: "旁白", text: "雾里传来一声低语。" },
        { action: "move_line", line: "l_demo_3", after: null },
        { action: "add_beat", after: 1, description: "沈砚蹲下,捡起一枚纽扣", lines: [{ speaker: "沈砚", text: "又是这种纽扣。" }] },
        { action: "set_shot", intent: "让玩家意识到案子不简单" },
      ],
    }, start());
    const s1 = shot(r.state.work, "s1_shen");
    expect(s1.beats).toHaveLength(3);
    expect(s1.beats[0]!.dialogue.map((l) => l.id)).toEqual(["l_demo_3", "l_demo_2"]);
    expect(s1.beats[0]!.dialogue[1]).toMatchObject({ speaker: "旁白", text: "雾里传来一声低语。" });
    expect(s1.beats[1]!.description).toBe("沈砚蹲下,捡起一枚纽扣");
    expect(s1.intent).toBe("让玩家意识到案子不简单");
    const kinds = describeChanges(base, r.state.work, r.state.staged).map((v) => `${v.kind}:${v.field}`);
    expect(kinds).toEqual(["set:说话人", "set:台词", "move:调整顺序", "insert:新加一拍", "set:导演意图"]);
  });

  it("应用后逐项撤销,内容逐字还原", () => {
    let s = edit("shot_edit", { shot: "s1_shen", edits: [
      { action: "set_line", line: "l_demo_3", text: "改过的" },
      { action: "remove_line", line: "l_demo_2" },
      { action: "add_beat", after: null, description: "新的开场" },
      { action: "set_beat", beat: "b_s1s_2", sfx: "脚步声" },
    ] }, start()).state;
    s = edit("codex_edit", { edits: [{ action: "update", entity: "沈砚", profile: "新的简介", facts: { 身份: "私家侦探" } }, { action: "create", type: "item", name: "铜纽扣" }] }, s).state;
    s = edit("work_edit_meta", { title: "雾都疑云·改", synopsis: "", variables: [{ variable: "顾晚秋.trust", description: "信任" }] }, s).state;
    const applied = applyAll(base, s.staged);
    expect(applied.project.meta.title).toBe("雾都疑云·改");
    expect(applied.project.meta.synopsis).toBeUndefined();
    expect(applied.project.codex.find((c) => c.name === "铜纽扣")).toBeTruthy();
    expect(applied.project.codex.find((c) => c.id === "shen_yan")?.text).toEqual({ identity: "私家侦探" });
    const undone = undoAll(applied, s.staged);
    // 逐字还原:和原来的作品(补齐缺省值后)一样
    const norm = (p: Project) => JSON.parse(JSON.stringify({ ...p, shots: p.shots.map((x) => applyAll({ project: { ...p, shots: [x] }, boards: {} }, []).project.shots[0]) }));
    expect(norm(undone.project).meta).toEqual(norm(base.project).meta);
    expect(undone.project.codex).toEqual(applyAll(base, []).project.codex);
    expect(shot(undone, "s1_shen").beats.map((b) => [b.id, b.description, b.sfx, b.dialogue.map((l) => [l.id, l.speaker, l.text])]))
      .toEqual(shot(base, "s1_shen").beats.map((b) => [b.id, b.description, b.sfx ?? "", b.dialogue.map((l) => [l.id, l.speaker, l.text])]));
  });

  it("应用之后有人改了同一句:这一项冲突,带上现在的值;改的是别处不受影响", () => {
    const s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: "小秘书改的" }, { action: "set_beat", beat: 2, sfx: "风声" }] }, start()).state;
    const applied = applyAll(base, s.staged);
    // 用户手动改了同一句,又改了第 1 拍的情节
    const manual = applyAll(applied, [
      { id: "m1", res: "shot", shot: "s1_shen", ops: [{ op: "set", target: { kind: "line", beat: "b_s1s_1", line: "l_demo_3" }, field: "text", old: "小秘书改的", value: "我自己改的" }] },
      { id: "m2", res: "shot", shot: "s1_shen", ops: [{ op: "set", target: { kind: "beat", beat: "b_s1s_1" }, field: "description", old: shot(applied, "s1_shen").beats[0]!.description, value: "手改的情节" }] },
    ]);
    const undoLine = applyChange(manual, invertChange(s.staged[0]!));
    expect(undoLine.outcome).toEqual({ status: "conflict", current: "我自己改的" });
    const undoSfx = applyChange(manual, invertChange(s.staged[1]!));
    expect(undoSfx.outcome.status).toBe("applied");
    expect(shot(undoSfx.work, "s1_shen").beats[0]!.description).toBe("手改的情节");
    expect(shot(undoSfx.work, "s1_shen").beats[1]!.sfx).toBe("");
  });

  it("删一拍连带清掉画布板上它的设置,和删拍算同一项", () => {
    const board = { nodes: [], beats: [{ beatId: "b_s1s_1", gen: { modelKey: "minimax-h3" } }] } as unknown as ShotBoard;
    const work: WorkCopy = { project: DEMO_PROJECT, boards: { s1_shen: board } };
    const r = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "remove_beat", beat: 1 }] }, start(work));
    expect(r.state.staged).toHaveLength(1);
    expect(r.state.staged[0]!.ops.length).toBe(2);
    expect(r.state.work.boards.s1_shen!.beats).toEqual([]);
    const [view] = describeChanges(work, r.state.work, r.state.staged);
    expect(view).toMatchObject({ kind: "delete", field: "删去这一拍", where: "第 1 拍" });
    expect(view!.notes.join("")).toMatch(/1 处连线和设置/);
    expect(() => edit("shot_edit", { shot: "s1_shen", edits: [{ action: "remove_beat", beat: 2 }] }, start())).toThrow(/选择卡/);
  });

  it("参数不对给出能照着改的错误,一处不行整个调用都不暂存", () => {
    expect(() => edit("shot_edit", { shot: "没有这镜", edits: [{ action: "remove_line", line: "x" }] }, start())).toThrow(/现有分镜/);
    expect(() => edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", speaker: "路人甲" }] }, start())).toThrow(/不在设定里/);
    expect(() => edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "nope", text: "x" }] }, start())).toThrow(ToolInputError);
    expect(() => edit("codex_edit", { edits: [{ action: "update", entity: "沈砚", facts: { 星座: "天蝎" } }] }, start())).toThrow(/身份、年龄/);
    expect(() => edit("codex_edit", { edits: [{ action: "create", type: "character", name: "沈砚" }] }, start())).toThrow(/已经有/);
    expect(() => edit("work_edit_meta", { variables: [{ variable: "nope", description: "x" }] }, start())).toThrow(/现有变量/);
  });
});

describe("text_replace", () => {
  it("人物改名:台词、说话人、情节、设定都换到,一处一项", () => {
    const r = edit("text_replace", { find: "沈砚", replace: "沈言" }, start());
    const w = r.state.work.project;
    expect(w.codex.find((c) => c.id === "shen_yan")?.name).toBe("沈言");
    const speakers = new Set(w.shots.flatMap((s) => s.beats.flatMap((b) => b.dialogue.map((l) => l.speaker))));
    expect(speakers.has("沈砚")).toBe(false);
    expect(speakers.has("沈言")).toBe(true);
    expect(JSON.stringify(w.shots)).not.toMatch(/沈砚/);
    expect(r.state.staged.every((c) => c.ops.length === 1)).toBe(true);
    expect(JSON.parse(r.output.text).note).toMatch(/共 \d+ 处/);
  });

  it("范围、上限和找不到", () => {
    const only = edit("text_replace", { find: "沈砚", replace: "沈言", kinds: ["codex"] }, start());
    expect(only.state.staged.every((c) => c.res === "codex")).toBe(true);
    expect(() => edit("text_replace", { find: "沈砚", replace: "沈言", maxHits: 1 }, start())).toThrow(/超过上限/);
    expect(() => edit("text_replace", { find: "不存在的词", replace: "x" }, start())).toThrow(/没有找到/);
  });
});

describe("暂存的改动从快照重放", () => {
  it("快照之后有人改了同一处,这一项记为对不上,其余照常", () => {
    const s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: "l_demo_3", text: "A" }, { action: "set_line", line: "l_demo_2", text: "B" }] }, start()).state;
    const fresh = applyAll(base, [{ id: "m", res: "shot", shot: "s1_shen", ops: [{ op: "set", target: { kind: "line", beat: "b_s1s_1", line: "l_demo_3" }, field: "text", old: line(base, "s1_shen", "l_demo_3")!.text, value: "别人改的" }] }]);
    const r = rebuildWork(fresh, s.staged);
    expect(r.stale).toEqual(["c1"]);
    expect(line(r.work, "s1_shen", "l_demo_2")?.text).toBe("B");
  });
});

describe("工具定义", () => {
  it("每个工具都能生成给模型看的 JSON Schema", () => {
    for (const spec of [shotEditSpec, codexEditSpec, workEditMetaSpec, textReplaceSpec]) {
      const schema = toJsonSchema(spec.input);
      expect(schema.type).toBe("object");
      expect(spec.tier).toBe("stage");
    }
  });

  it("ask_user 的结果带上问题和选项", () => {
    const out = askUserOutput({ question: "要改哪条线?", options: ["沈砚线", "顾晚秋线"] });
    expect(out.details).toEqual({ question: "要改哪条线?", options: ["沈砚线", "顾晚秋线"] });
    expect(out.summary).toMatch(/要改哪条线/);
  });
});
