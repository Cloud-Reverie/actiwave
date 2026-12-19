import { describe, expect, it } from "vitest";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { STRUCTURE_TOOLS } from "./structure-tools";
import { toJsonSchema, ToolInputError } from "./tools";

const ALL = [...EDIT_TOOLS, ...STRUCTURE_TOOLS];
const tool = (name: string) => ALL.find((t) => t.spec.name === name)!;
const base: WorkCopy = { project: DEMO_PROJECT, boards: {} };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
let seq = 0;
const ids = {
  newContentId: (p: "beat" | "line") => `${p}_t${++seq}`,
  newEntityId: () => `ent_t${++seq}`,
  newId: (p: string) => `${p}_t${++seq}`,
  now: () => "2026-12-19T00:00:00.000Z",
};
const edit = (name: string, input: unknown, state: EditState) => runEdit(tool(name), tool(name).spec.input.parse(input), state, ids);
const line = (w: WorkCopy, id: string) => w.project.storylines.find((l) => l.id === id)!.graph;
const shotOf = (w: WorkCopy, title: string) => w.project.shots.find((s) => s.title === title);

function applyAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of staged) {
    const r = applyChange(w, c);
    expect(r.outcome).toEqual({ status: "applied" });
    w = r.work;
  }
  return w;
}

function undoAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of [...staged].reverse()) {
    const r = applyChange(w, invertChange(c));
    expect(r.outcome).toEqual({ status: "applied" });
    w = r.work;
  }
  return w;
}

describe("新建分镜与剧情图", () => {
  it("shot_create 建一镜并接进剧情线:两项(新建分镜、加进剧情线),应用后再撤销回到原样", () => {
    const r = edit("shot_create", {
      title: "巷口偶遇",
      intent: "沈砚在巷口撞见可疑的人",
      beats: [{ description: "雾里有人影一闪", lines: [{ speaker: "沈砚", text: "站住!" }] }],
      storyline: "沈砚线",
      after: "雾中追凶·沈砚",
      guard: { when: [{ var: "已掌握线索数", op: "gte", value: 1 }] },
      before: "对峙·沈砚",
    }, start());
    expect(r.state.staged.map((c) => c.res)).toEqual(["newshot", "graph"]);
    const created = shotOf(r.state.work, "巷口偶遇")!;
    expect(created.beats[0]!.dialogue[0]).toMatchObject({ speaker: "沈砚", text: "站住!" });
    const g = line(r.state.work, "line_shen");
    const node = g.nodes.find((n) => n.kind !== "start" && n.shot === created.id)!;
    expect(g.edges.filter((e) => e.from === "n_s2").map((e) => e.to)).toEqual(["n_s3", "n_worst", node.id]);
    expect(g.edges.find((e) => e.to === node.id)?.guard).toEqual({ var: "clues", op: "gte", value: 1 });
    expect(g.edges.find((e) => e.from === node.id)?.to).toBe("n_s3");

    const views = describeChanges(base, r.state.work, r.state.staged);
    expect(views[0]).toMatchObject({ group: { res: "shot", title: "巷口偶遇" }, field: "新建分镜", kind: "create" });
    expect(views[1]).toMatchObject({ group: { res: "graph", title: "剧情线「沈砚线」" }, field: "加进剧情线", kind: "insert", where: "「雾中追凶·沈砚」之后" });
    expect(views[1]!.after).toMatch(/条件 clues ≥ 1/);

    const applied = applyAll(base, r.state.staged);
    expect(applied.project.shots).toHaveLength(DEMO_PROJECT.shots.length + 1);
    expect(undoAll(applied, r.state.staged).project).toEqual(base.project);
  });

  it("after 和 before 原来直连:新的一镜插在两者之间,原来的连线换成经过它,撤销后接回原样", () => {
    const l = line(base, "line_shen");
    const direct = l.edges.find((e) => !e.guard && l.edges.filter((x) => x.from === e.from).length === 1 && e.from !== "n_start")!;
    const name = (nodeId: string) => {
      const n = l.nodes.find((x) => x.id === nodeId)!;
      return n.kind === "start" ? "开始" : base.project.shots.find((s) => s.id === n.shot)!.title!;
    };
    const r = edit("shot_create", { title: "雨夜插曲", beats: [{ description: "雨下大了" }], storyline: "沈砚线", after: name(direct.from), before: name(direct.to) }, start());
    const id = shotOf(r.state.work, "雨夜插曲")!.id;
    const g = line(r.state.work, "line_shen");
    const node = g.nodes.find((n) => n.kind !== "start" && n.shot === id)!;
    expect(g.edges.filter((e) => e.from === direct.from).map((e) => e.to)).toEqual([node.id]);
    expect(g.edges.filter((e) => e.from === node.id).map((e) => e.to)).toEqual([direct.to]);
    const views = describeChanges(base, r.state.work, r.state.staged);
    expect(views[1]!.notes.join("")).toContain("之间");
    const applied = applyAll(base, r.state.staged);
    expect(undoAll(applied, r.state.staged).project).toEqual(base.project);
  });

  it("同一轮里改新建的分镜:并进「新建分镜」那一项,不另起一项", () => {
    let s = edit("shot_create", { title: "巷口偶遇", beats: [{ description: "雾里有人影" }] }, start()).state;
    const id = shotOf(s.work, "巷口偶遇")!.id;
    s = edit("shot_edit", { shot: id, edits: [{ action: "set_shot", intent: "埋下第二条线索" }, { action: "add_line", beat: 1, speaker: "旁白", text: "脚步声远去。" }] }, s).state;
    expect(s.staged).toHaveLength(1);
    const doc = (s.staged[0]!.ops[0] as unknown as { doc: { intent: string; beats: { dialogue: unknown[] }[] } }).doc;
    expect(doc.intent).toBe("埋下第二条线索");
    expect(doc.beats[0]!.dialogue).toHaveLength(1);
  });

  it("remove_node 连同连线一项拿掉,卡片单独标成删除;撤销按原来的先后放回", () => {
    const r = edit("story_edit", { storyline: "line_shen", edits: [{ action: "remove_node", shot: "对峙·沈砚" }] }, start());
    expect(r.state.staged).toHaveLength(1);
    expect(line(r.state.work, "line_shen").nodes.some((n) => n.id === "n_s3")).toBe(false);
    const [view] = describeChanges(base, r.state.work, r.state.staged);
    expect(view).toMatchObject({ field: "从剧情线拿掉", kind: "remove", before: "分镜「对峙·沈砚」" });
    expect(view!.notes.join()).toMatch(/4 条连线/);
    const back = applyChange(r.state.work, invertChange(r.state.staged[0]!));
    expect(line(back.work, "line_shen")).toEqual(line(base, "line_shen"));
  });

  it("剧情图的规则在暂存时就查:兜底边后加不设条件的连线、有后续的设成结局、条件边挪到兜底边后面", () => {
    const fail = (input: unknown) => expect(() => edit("story_edit", { storyline: "沈砚线", ...(input as object) }, start())).toThrow(ToolInputError);
    fail({ edits: [{ action: "connect", from: "雾夜现场·沈砚", to: "对峙·沈砚" }] });
    fail({ edits: [{ action: "set_ending", shot: "对峙·沈砚", ending: true }] });
    fail({ edits: [{ action: "move_edge", from: "对峙·沈砚", to: "葬身雾夜", position: 1 }] });
    fail({ edits: [{ action: "add_node", shot: "雾夜现场·顾晚秋", after: "开始", guard: { when: [{ var: "clues", op: "gte", value: "多" }] } }] });
    expect(() => edit("story_edit", { edits: [{ action: "disconnect", from: "开始", to: "雾都·序幕" }] }, start())).toThrow(/2 条剧情线/);
  });

  it("set_edge 认变量的中文名;move_edge 调先后", () => {
    const r = edit("story_edit", {
      storyline: "沈砚线",
      edits: [
        { action: "set_edge", from: "对峙·沈砚", to: "雾里看花", guard: { when: [{ var: "已掌握线索数", op: "gte", value: 2 }] }, label: "线索两条" },
        { action: "move_edge", from: "对峙·沈砚", to: "雾里看花", position: 1 },
      ],
    }, start());
    const g = line(r.state.work, "line_shen");
    expect(g.edges.filter((e) => e.from === "n_s3").map((e) => e.to)).toEqual(["n_half", "n_true", "n_worst"]);
    expect(g.edges.find((e) => e.to === "n_half")).toMatchObject({ guard: { var: "clues", op: "gte", value: 2 }, label: "线索两条" });
    const views = describeChanges(base, r.state.work, r.state.staged);
    expect(views.map((v) => v.field)).toEqual(["条件", "连线文字", "调整先后"]);
    expect(undoAll(applyAll(base, r.state.staged), r.state.staged).project).toEqual(base.project);
  });
});

describe("选择卡、章节、变量和删除", () => {
  it("加变量、在选择卡和连线里用它;删还在用的变量被拦下", () => {
    let s = edit("work_edit_meta", { addVariables: [{ key: "suspect", type: "boolean", initial: false, description: "怀疑(全局):沈砚开始怀疑巡捕房" }] }, start()).state;
    s = edit("shot_edit", {
      shot: "对峙·沈砚",
      edits: [{ action: "add_choice", beat: 1, narration: "要不要信他?", options: [
        { label: "信他", effects: [{ var: "顾晚秋.trust", op: "add", value: 1 }] },
        { label: "起疑", effects: [{ var: "怀疑", op: "set", value: true }], goto: "雾里看花" },
      ] }],
    }, s).state;
    const card = s.work.project.shots.find((x) => x.id === "s3_shen")!.choices[0]!;
    expect(card.options[1]).toMatchObject({ effects: [{ key: "suspect", op: "set", value: true }], goto: "end_haze" });
    expect(() => edit("shot_edit", { shot: "对峙·沈砚", edits: [{ action: "set_option", choice: card.id, option: card.options[0]!.id, goto: "暗房抉择·顾晚秋" }] }, s)).toThrow(/同一条剧情线/);
    expect(() => edit("work_edit_meta", { removeVariables: ["怀疑"] }, s)).toThrow(/还有地方在用它/);
    const views = describeChanges(base, s.work, s.staged);
    expect(views.map((v) => v.field)).toEqual(["新加变量", "新加选择卡"]);
    expect(views[1]!.after).toContain("起疑(去「雾里看花」;suspect = true)");
    expect(undoAll(applyAll(base, s.staged), s.staged).project).toEqual(base.project);
  });

  it("加章节、把分镜归进去;还有分镜在的章节删不掉,空了就能删", () => {
    let s = edit("work_edit_meta", { addChapters: [{ title: "第一章 雾起" }] }, start()).state;
    expect(base.project.chapters).toBeUndefined();
    expect(undoAll(applyAll(base, s.staged), s.staged).project).toEqual(base.project);
    s = edit("shot_edit", { shot: "雾都·序幕", edits: [{ action: "set_shot", chapter: "第一章 雾起" }] }, s).state;
    expect(() => edit("work_edit_meta", { removeChapters: ["第一章 雾起"] }, s)).toThrow(/归在/);
    s = edit("shot_edit", { shot: "雾都·序幕", edits: [{ action: "set_shot", chapter: "" }] }, s).state;
    s = edit("work_edit_meta", { removeChapters: ["第一章 雾起"] }, s).state;
    expect(s.staged).toHaveLength(0);
  });

  it("删设定条目:还是说话人或被 @ 引用时拦下;没人用的能删,卡片标成删除", () => {
    expect(() => edit("codex_edit", { edits: [{ action: "remove", entity: "沈砚" }] }, start())).toThrow(/说话人/);
    let s = edit("codex_edit", { edits: [{ action: "create", type: "item", name: "怀表" }] }, start()).state;
    const fresh: WorkCopy = applyAll(base, s.staged);
    s = edit("codex_edit", { edits: [{ action: "remove", entity: "怀表" }] }, start(fresh)).state;
    const [view] = describeChanges(fresh, s.work, s.staged);
    expect(view).toMatchObject({ field: "删掉条目", kind: "remove" });
    const used = base.project.codex.find((c) => c.id === "fog_alley")!;
    const mentions = JSON.stringify(base.project.shots).includes(`@${used.name}`);
    if (mentions) expect(() => edit("codex_edit", { edits: [{ action: "remove", entity: "雾巷" }] }, start())).toThrow(/还有地方在用它/);
  });

  it("结局信息、视频提示词(只写原话,清空回到跟随剧本)、进入时效果", () => {
    const r = edit("shot_edit", {
      shot: "雾里看花",
      edits: [
        { action: "set_ending", tone: "neutral", hint: "线索要再多一条", hintShot: "雾中追凶·沈砚", echoes: [{ speaker: "顾晚秋", text: "雾散了,人也散了。" }] },
        { action: "set_beat", beat: 1, videoprompt: "镜头缓慢推近雾中的路灯" },
        { action: "set_shot", effects: [{ var: "clues", op: "add", value: -1 }] },
      ],
    }, start());
    const shot = r.state.work.project.shots.find((x) => x.id === "end_haze")!;
    expect(shot.ending).toMatchObject({ tone: "neutral", hint: "线索要再多一条", hintShot: "s2_chase" });
    expect(shot.echoes).toEqual([{ speaker: "gu_wanqiu", text: "雾散了,人也散了。" }]);
    expect(shot.beats[0]!.videoprompt).toEqual({ src: "mine", text: "镜头缓慢推近雾中的路灯", writtenAt: "2026-12-19T00:00:00.000Z" });
    const views = describeChanges(base, r.state.work, r.state.staged);
    expect(views.find((v) => v.field === "结局基调")?.after).toBe("中性结局");
    expect(views.find((v) => v.field === "关键选择")?.after).toBe("「雾中追凶·沈砚」");
    expect(views.find((v) => v.field === "进入时效果")?.after).toBe("clues -1");
    const cleared = edit("shot_edit", { shot: "雾里看花", edits: [{ action: "set_beat", beat: 1, videoprompt: "" }] }, r.state).state;
    expect(cleared.work.project.shots.find((x) => x.id === "end_haze")!.beats[0]!.videoprompt).toBeUndefined();
  });

  it("新工具的参数都能转成给模型看的 JSON Schema", () => {
    for (const t of STRUCTURE_TOOLS) expect(JSON.stringify(toJsonSchema(t.spec.input)).length).toBeGreaterThan(100);
    expect(JSON.stringify(toJsonSchema(tool("shot_edit").spec.input))).toMatch(/add_choice/);
  });
});
