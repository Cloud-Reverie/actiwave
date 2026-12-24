import { describe, expect, it } from "vitest";
import { Project } from "@actiwave/dsl";
import { applyChange, invertChange, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { directApplicable } from "./direct";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { storyGet, workValidate } from "./read-tools";
import { ROUTE_TOOLS } from "./route-tools";
import { STRUCTURE_TOOLS } from "./structure-tools";
import { toJsonSchema, ToolInputError } from "./tools";

/** 一章一镜:起航 → 珊瑚林 → 沉船 → 亚特兰蒂斯 → 漩涡(结局),剧情图一条线接到底 */
const NAMES = [["a", "起航"], ["b", "珊瑚林"], ["c", "沉船"], ["d", "亚特兰蒂斯"], ["e", "漩涡"]] as const;
const project = Project.parse({
  schemaVersion: 1,
  meta: { title: "海底两万里", tags: [] },
  premise: "",
  style: { prompt: "" },
  codex: [{ id: "nemo", type: "character", name: "尼莫", profile: "艇长", visual: { prompt: "", slots: [] } }],
  variables: [{ key: "trust", entity: "nemo", type: "number", initial: 0, description: "信任:尼莫对你的信任" }],
  chapters: NAMES.map(([id, title]) => ({ id: `ch_${id}`, title })),
  shots: NAMES.map(([id, title]) => ({ id: `s_${id}`, title: `${title}·开场`, chapter: `ch_${id}`, intent: "", beats: [{ id: `beat_${id}`, description: title, dialogue: [] }], choices: [], effects: [] })),
  storylines: [{
    id: "main",
    title: "主线",
    graph: {
      nodes: [{ id: "start", kind: "start" }, ...NAMES.map(([id]) => ({ id: `n_${id}`, kind: id === "e" ? "ending" : "shot", shot: `s_${id}` }))],
      edges: [{ from: "start", to: "n_a" }, { from: "n_a", to: "n_b" }, { from: "n_b", to: "n_c" }, { from: "n_c", to: "n_d" }, { from: "n_d", to: "n_e" }],
    },
  }],
});
const base: WorkCopy = { project, boards: {} };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
const ALL = [...EDIT_TOOLS, ...STRUCTURE_TOOLS, ...ROUTE_TOOLS];
const edit = (name: string, input: unknown, state: EditState) => {
  const tool = ALL.find((t) => t.spec.name === name)!;
  return runEdit(tool, tool.spec.input.parse(input), state, { newId: (p) => `${p}_new` });
};
const route = (w: WorkCopy) => w.project.storylines[0]!.route!;
const links = (w: WorkCopy) => route(w).links.map((l) => `${l.from.slice(3)}${l.to.slice(3)}`).sort().join(" ");
const seen = (w: WorkCopy) => JSON.parse(storyGet({}, { project: w.project }).text).chapterRoute;
const walk = (work: WorkCopy, staged: readonly StagedChange[]) => staged.reduce((w, c) => {
  const r = applyChange(w, c);
  expect(r.outcome).toEqual({ status: "applied" });
  return r.work;
}, work);

/** 她举的例子:A -(B - C, D)- E */
const VOYAGE = {
  edits: [
    { action: "switch", on: true },
    { action: "disconnect", from: "沉船", to: "亚特兰蒂斯" },
    { action: "connect", from: "起航", to: "亚特兰蒂斯" },
    { action: "connect", from: "沉船", to: "漩涡" },
  ],
};
const opened = () => {
  const r = edit("route_edit", VOYAGE, start());
  return walk(base, r.state.staged);
};

describe("小秘书改章节路线", () => {
  it("第一次打开连同这一轮的接线并成一项,应用后再撤销回到原样", () => {
    const r = edit("route_edit", VOYAGE, start());
    expect(r.state.staged).toHaveLength(1);
    expect(links(r.state.work)).toBe("ab ad bc ce de");
    const [view] = describeChanges(base, r.state.work, r.state.staged);
    expect(view).toMatchObject({ group: { res: "route", id: "main", title: "章节路线" }, field: "打开章节路线", kind: "create", before: null });
    expect(view!.after).toContain("「起航」走完可以去「珊瑚林」「亚特兰蒂斯」");
    const applied = walk(base, r.state.staged);
    expect(walk(applied, r.state.staged.map(invertChange)).project).toEqual(project);
    expect(directApplicable(r.state.staged)).toBe(false);
  });

  it("story_get 写出每章从哪几章过来、走完能去哪几章;没打开时说一声,没分章的不提", () => {
    expect(seen(base)).toMatchObject({ on: false });
    const view = seen(opened());
    expect(view).toMatchObject({ on: true, look: "cards" });
    expect(view.chapters[0]).toMatchObject({ chapter: "起航", first: true, next: ["珊瑚林", "亚特兰蒂斯"], startsAt: "起航·开场" });
    expect(view.chapters[4]).toMatchObject({ chapter: "漩涡", after: ["亚特兰蒂斯", "沉船"], comesFrom: ["珊瑚林", "沉船", "亚特兰蒂斯"], maybeVisited: ["珊瑚林", "沉船", "亚特兰蒂斯"], opens: "前面任意 1 章走完就开" });
    expect(view.problems).toBeUndefined();
    const { chapters: _drop, ...plain } = project;
    expect(seen({ project: plain as Project, boards: {} })).toBeUndefined();
  });

  it("改一章的开启条件:变量和「去过某章」都能写;同一处改两次只留一项,改回原样就没有了", () => {
    const work = opened();
    const r = edit("route_edit", {
      edits: [{
        action: "set_chapter", chapter: "亚特兰蒂斯", whenLocked: "show", lockedHint: "尼莫还不愿意提起那里",
        condition: { match: "any", when: [{ var: "尼莫.信任", op: "gte", value: 3 }, { visited: "沉船" }] },
      }],
    }, start(work));
    expect(route(r.state.work).stops.find((s) => s.chapter === "ch_d")).toMatchObject({
      condition: { any: [{ var: "trust", entity: "nemo", op: "gte", value: 3 }, { visited: "ch_c", value: true }] },
      lockedHint: "尼莫还不愿意提起那里",
    });
    const views = describeChanges(work, r.state.work, r.state.staged);
    expect(views.map((v) => [v.where, v.field, v.after])).toEqual([
      ["「亚特兰蒂斯」", "开启条件", "(尼莫.trust ≥ 3 或 去过「沉船」)"],
      ["「亚特兰蒂斯」", "没满足条件时的提示", "尼莫还不愿意提起那里"],
    ]);
    expect(seen(r.state.work).chapters.find((c: { chapter: string }) => c.chapter === "亚特兰蒂斯")).toMatchObject({ whenLocked: "锁着,提示「尼莫还不愿意提起那里」" });
    const cleared = edit("route_edit", { edits: [{ action: "set_chapter", chapter: "亚特兰蒂斯", condition: null }] }, r.state);
    expect(cleared.state.staged).toEqual([]);
    expect(route(cleared.state.work)).toEqual(route(work));
  });

  it("接上还不在路线上的章会一起加进来,刚接上又断开的两项抵消;移出一章连线一起断,撤销放回原处", () => {
    const work = opened();
    const out = edit("route_edit", { edits: [{ action: "remove_chapter", chapter: "珊瑚林" }] }, start(work));
    expect(links(out.state.work)).toBe("ad ce de");
    expect(describeChanges(work, out.state.work, out.state.staged)[0]).toMatchObject({ field: "移出路线", kind: "remove", notes: ["接着它的 2 条线一并断开", "章和里面的分镜都还在,只是玩家在选路页上去不了"] });
    expect(out.output.text).toContain("「沉船」谁也进不去");
    expect(walk(walk(work, out.state.staged), [...out.state.staged].reverse().map(invertChange))).toEqual(work);

    const back = edit("route_edit", { edits: [{ action: "connect", from: "起航", to: "珊瑚林" }] }, start(out.state.work));
    expect(back.state.staged).toHaveLength(1);
    expect(describeChanges(out.state.work, back.state.work, back.state.staged)[0]).toMatchObject({ field: "新接线", notes: ["「珊瑚林」原来不在路线上,一起加进来"] });

    const twice = edit("route_edit", { edits: [{ action: "connect", from: "珊瑚林", to: "亚特兰蒂斯" }, { action: "disconnect", from: "珊瑚林", to: "亚特兰蒂斯" }] }, start(work));
    expect(twice.state.staged).toEqual([]);
  });

  it("做不成的当场说清楚:还没打开、接成圈、接回开头、没有条件却写锁着的提示、要走完的章比接着的多", () => {
    const work = opened();
    const why = (input: unknown, w = work) => {
      try { edit("route_edit", { edits: [input] }, start(w)); } catch (e) { expect(e).toBeInstanceOf(ToolInputError); return (e as Error).message; }
      return "没有报错";
    };
    expect(why({ action: "connect", from: "起航", to: "沉船" }, base)).toContain("先用 switch 打开");
    expect(why({ action: "connect", from: "沉船", to: "珊瑚林" })).toContain("绕成圈");
    expect(why({ action: "connect", from: "沉船", to: "起航" })).toContain("故事从「起航」开始");
    expect(why({ action: "set_chapter", chapter: "沉船", lockedHint: "再等等" })).toContain("没有开启条件");
    expect(why({ action: "set_chapter", chapter: "漩涡", opens: 3 })).toContain("只接着 2 章");
    expect(why({ action: "set_chapter", chapter: "沉船", startsAt: "起航·开场" })).toContain("不在这一章里");
    expect(why({ action: "disconnect", from: "起航", to: "漩涡" })).toContain("它后面接着:珊瑚林、亚特兰蒂斯");
  });

  it("关上只留一项;还没接好的地方出现在检查结果里;人物改名时选路页上的话一起换", () => {
    const work = opened();
    const off = edit("route_edit", { edits: [{ action: "switch", on: false }] }, start(work));
    expect(describeChanges(work, off.state.work, off.state.staged)[0]).toMatchObject({ field: "章节路线", before: "打开", after: "关上" });
    expect(off.output.text).toContain("现在关着");

    const cut = edit("route_edit", { edits: [{ action: "disconnect", from: "沉船", to: "漩涡" }] }, start(work));
    expect(workValidate({}, { project: cut.state.work.project }).text).toContain("「沉船」没有下一章");
    expect(JSON.parse(cut.output.text).newIssues.join()).toContain("「沉船」没有下一章");

    const named = edit("route_edit", { edits: [{ action: "set_chapter", chapter: "珊瑚林", teaser: "尼莫说那里没有风" }, { action: "set_page", title: "尼莫摊开海图" }] }, start(work));
    const renamed = edit("text_replace", { find: "尼莫", replace: "尼摩" }, start(named.state.work));
    expect(route(renamed.state.work)).toMatchObject({ title: "尼摩摊开海图", stops: expect.arrayContaining([expect.objectContaining({ teaser: "尼摩说那里没有风" })]) });
  });

  it("条件里去过的章删不掉;路线上的章删掉时说明那一站跟着没有了", () => {
    const work = opened();
    const gated = edit("route_edit", { edits: [{ action: "set_chapter", chapter: "漩涡", condition: { when: [{ visited: "珊瑚林", value: false }] } }] }, start(work)).state.work;
    const bare = (w: WorkCopy) => ({ ...w, project: { ...w.project, shots: w.project.shots.map((s) => (s.chapter === "ch_b" ? { ...s, chapter: undefined } : s)) } }) as WorkCopy;
    expect(() => edit("work_edit_meta", { removeChapters: ["珊瑚林"] }, start(bare(gated)))).toThrow(/还有地方在用它/);
    const gone = edit("work_edit_meta", { removeChapters: ["珊瑚林"] }, start(bare(work)));
    expect(describeChanges(bare(work), gone.state.work, gone.state.staged)[0]!.notes.join()).toContain("章节路线");
    expect(seen(gone.state.work).chapters.map((c: { chapter: string }) => c.chapter)).toEqual(["起航", "沉船", "亚特兰蒂斯", "漩涡"]);
  });

  it("参数表能转成 JSON Schema", () => {
    expect(JSON.stringify(toJsonSchema(ROUTE_TOOLS[0]!.spec.input))).toContain("remindMissed");
  });
});
