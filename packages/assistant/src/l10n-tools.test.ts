import { describe, expect, it } from "vitest";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { entryOf, keyOf, textsOf, unitsOf, type L10nState } from "./l10n";
import { L10N_EDIT_TOOLS, l10nStatus, L10nStatusInput, publishCheck } from "./l10n-tools";

const ALL = [...EDIT_TOOLS, ...L10N_EDIT_TOOLS];
const tool = (name: string) => ALL.find((t) => t.spec.name === name)!;
const shot = DEMO_PROJECT.shots.find((s) => s.beats.some((b) => b.dialogue.length >= 2))!;
const beat = shot.beats.find((b) => b.dialogue.length >= 2)!;
const lineKey = (i: number) => `shot/${shot.id}/beat/${beat.id}/line/${i}`;
const l10n: L10nState = {
  source: "zh-CN",
  targets: [{ lang: "en", live: true }],
  videoBeats: [],
  rows: { en: [{ key: lineKey(0), value: "First line.", source: beat.dialogue[0]!.text, origin: "human", reviewed: true }] },
};
const base: WorkCopy = { project: DEMO_PROJECT, boards: {}, l10n };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
let seq = 0;
const ids = { newContentId: (p: "beat" | "line") => `${p}_t${++seq}`, newEntityId: () => `ent_t${++seq}`, newId: (p: string) => `${p}_t${++seq}`, now: () => "2026-12-19T00:00:00.000Z" };
const edit = (name: string, input: unknown, state: EditState) => runEdit(tool(name), tool(name).spec.input.parse(input), state, ids);
const enOf = (w: WorkCopy, key: string) => textsOf(w.l10n!, unitsOf(w.project, w.l10n!), "en").get(key);

function applyAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of staged) {
    const r = applyChange(w, c);
    expect(r.outcome).toEqual({ status: "applied" });
    w = r.work;
  }
  return w;
}

describe("译文", () => {
  it("l10n_status:不给语言时列出各语言的完成度;给了语言列出缺的条目,台词按台词 id 写条目名", () => {
    const overview = JSON.parse(l10nStatus(L10nStatusInput.parse({}), base).text);
    expect(overview.languages[0]).toMatchObject({ lang: "en", openToPlayers: true, done: 1 });
    const list = JSON.parse(l10nStatus(L10nStatusInput.parse({ lang: "英语", shot: shot.id, show: "all" }), base).text);
    const first = list.items.find((i: { entry: string }) => i.entry === `shot/${shot.id}/line/${beat.dialogue[0]!.id}`);
    expect(first).toMatchObject({ status: "done", translation: "First line.", source: beat.dialogue[0]!.text });
    expect(keyOf(DEMO_PROJECT, first.entry)).toBe(lineKey(0));
  });

  it("l10n_edit:改一句、补一句;卡片写位置和原文;应用后再撤销回到原样", () => {
    const e0 = entryOf(DEMO_PROJECT, lineKey(0));
    const e1 = entryOf(DEMO_PROJECT, lineKey(1));
    const r = edit("l10n_edit", { lang: "en", edits: [{ entry: e0, text: "The first line, revised." }, { entry: e1, text: "Second line." }] }, start());
    expect(r.state.staged.map((c) => c.res)).toEqual(["l10n", "l10n"]);
    const views = describeChanges(base, r.state.work, r.state.staged);
    expect(views[0]).toMatchObject({ group: { res: "l10n", id: "en" }, field: "译文", kind: "set", before: "First line.", after: "The first line, revised." });
    expect(views[0]!.where).toContain("第");
    expect(views[1]).toMatchObject({ kind: "insert", after: "Second line." });
    expect(views[1]!.notes[0]).toContain(beat.dialogue[1]!.text);
    const applied = applyAll(base, r.state.staged);
    expect(enOf(applied, lineKey(1))?.value).toBe("Second line.");
    let w = applied;
    for (const c of [...r.state.staged].reverse()) w = applyChange(w, invertChange(c)).work;
    const sorted = (x: L10nState) => [...x.rows.en!].sort((a, b) => a.key.localeCompare(b.key));
    expect(sorted(w.l10n!)).toEqual(sorted(base.l10n!));
  });

  it("前面插了一句:台词的条目跟着句子走;别人先改了译文时是冲突", () => {
    const e0 = entryOf(DEMO_PROJECT, lineKey(0));
    const staged = edit("l10n_edit", { edits: [{ entry: e0, text: "Revised." }] }, start()).state.staged;
    const moved = edit("shot_edit", { shot: shot.id, edits: [{ action: "add_line", beat: beat.id, after: null, speaker: "旁白", text: "插进来的一句。" }] }, start()).state;
    const after = applyAll(moved.work, staged);
    expect(enOf(after, lineKey(1))?.value).toBe("Revised.");
    expect(after.l10n!.rows.en!.map((r) => r.key)).toEqual([lineKey(1)]);
    const someone: WorkCopy = { ...base, l10n: { ...l10n, rows: { en: [{ ...l10n.rows.en![0]!, value: "Someone else." }] } } };
    expect(applyChange(someone, staged[0]!).outcome).toMatchObject({ status: "conflict", current: "Someone else." });
  });

  it("publish_check:列出拦发布的错误和对玩家开放但没译完的语言", () => {
    const out = JSON.parse(publishCheck({}, base).text);
    expect(out).toHaveProperty("canPublish");
    expect(out.languages[0]).toMatchObject({ lang: "en", openToPlayers: true });
    expect(out.languages[0].note).toContain("没译");
  });
});
