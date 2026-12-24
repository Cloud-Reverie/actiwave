import { describe, expect, it } from "vitest";
import { parseVoiceRef, voicesForLang, type EntityCard, type Project } from "@actiwave/dsl";
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { directApplicable } from "./direct";
import { VOICE_EDIT_TOOLS, voiceList } from "./dubbing";
import { runEdit, type EditState } from "./edit-tools";
import { mediaSettingsPending, stagedForMedia } from "./media";
import { codexGet } from "./read-tools";
import { ToolInputError } from "./tools";
import { voiceLabel } from "./voice-names";

const [voiceSet] = VOICE_EDIT_TOOLS;
const start = (work: WorkCopy): EditState => ({ base: work, work, staged: [] });
const set = (voices: Array<{ who: string; voice: string | null }>, state: EditState) => runEdit(voiceSet!, voiceSet!.spec.input.parse({ voices }), state);

/** 示范作品,人物的音色先清空 */
function bare(patch: (p: Project) => Project = (p) => p): WorkCopy {
  const { narratorVoice: _n, ...meta } = DEMO_PROJECT.meta;
  const codex = DEMO_PROJECT.codex.map((c: EntityCard) => { const { audio: _a, ...rest } = c; return rest as EntityCard; });
  return { project: patch({ ...DEMO_PROJECT, meta, codex }), boards: {} };
}
const work = bare();
const people = work.project.codex.filter((c) => c.type === "character");
const [a, b] = people as [EntityCard, EntityCard];
const zh = voicesForLang("zh");
const audioOf = (w: WorkCopy, id: string) => w.project.codex.find((c) => c.id === id)!.audio;

describe("voice_list:看配音音色", () => {
  it("列出旁白和每个人物:有几句台词、现在的音色、人设,和能选的全部音色", () => {
    const r = voiceList({}, work);
    const out = JSON.parse(r.text);
    expect(out.characters.map((c: { who: string }) => c.who)).toEqual(people.map((c) => c.name));
    expect(out.characters[0]).toMatchObject({ voice: null, lines: expect.any(Number), profile: expect.any(String) });
    expect(out.narrator).toMatchObject({ who: "旁白", voice: null });
    expect(Object.values(out.voices as Record<string, string[]>).flat().sort()).toEqual(zh.map((v) => v.label).sort());
    expect(r.summary).toContain(`${people.length} 个还没选`);
  });

  it("按原文语言给音色表;早期的音色描述当作没选,原话给模型参考;没有人物条目的说话人单列", () => {
    const w = bare((p) => ({
      ...p,
      codex: p.codex.map((c) => (c.id === a.id ? { ...c, audio: { voice: "低沉沙哑,语速慢" } } : c)),
      shots: p.shots.map((s, i) => (i ? s : { ...s, beats: s.beats.map((x, j) => (j ? x : { ...x, dialogue: [...x.dialogue, { id: "l_x", speaker: "卖报童", text: "号外!" }] })) })),
    }));
    const out = JSON.parse(voiceList({}, { ...w, sourceLang: "en" }).text);
    expect(out.characters.find((c: { who: string }) => c.who === a.name)).toMatchObject({ voice: null, oldNote: "低沉沙哑,语速慢" });
    expect(out.noCard).toEqual([{ who: "卖报童", lines: 1 }]);
    expect(Object.values(out.voices as Record<string, string[]>).flat().sort()).toEqual(voicesForLang("en").map((v) => v.label).sort());
  });
});

describe("voice_set:选配音音色", () => {
  it("一次给几个人物和旁白选:各是卡片上的一项,写音色的名字,带试听用的 id;应用后写进设定和作品信息,能撤销", () => {
    const r = set([{ who: a.name, voice: zh[0]!.label }, { who: b.id, voice: zh[1]!.label }, { who: "旁白", voice: zh[2]!.label }], start(work));
    expect(r.state.staged).toHaveLength(3);
    expect(audioOf(r.state.work, a.id)).toEqual({ voice: `minimax:${zh[0]!.id}` });
    expect(r.state.work.project.meta.narratorVoice).toBe(`minimax:${zh[2]!.id}`);
    const views = describeChanges(work, r.state.work, r.state.staged);
    expect(views[0]).toMatchObject({ group: { res: "codex", title: a.name }, where: a.name, field: "配音音色", before: null, after: voiceLabel(`minimax:${zh[0]!.id}`), voice: `minimax:${zh[0]!.id}` });
    expect(views[2]).toMatchObject({ group: { res: "project" }, where: "旁白", field: "旁白音色", voice: `minimax:${zh[2]!.id}` });
    expect(directApplicable(r.state.staged)).toBe(false);

    let undone = r.state.work;
    for (const c of [...r.state.staged].reverse()) {
      const u = applyChange(undone, invertChange(c));
      expect(u.outcome.status).toBe("applied");
      undone = u.work;
    }
    expect(audioOf(undone, a.id)).toBeUndefined();
    expect(undone.project.meta.narratorVoice).toBeUndefined();
  });

  it("null 清掉音色,环境声留着;值没变的不算改动;设定读出来写音色的名字", () => {
    const w = bare((p) => ({ ...p, codex: p.codex.map((c) => (c.id === a.id ? { ...c, audio: { voice: `minimax:${zh[0]!.id}`, ambience: "雨声" } } : c)) }));
    expect(set([{ who: a.name, voice: zh[0]!.label }], start(w)).state.staged).toHaveLength(0);
    expect(audioOf(set([{ who: a.name, voice: null }], start(w)).state.work, a.id)).toEqual({ ambience: "雨声" });
    expect(JSON.parse(codexGet({ entities: [a.name] }, w).text).entities[0].voice).toBe(voiceLabel(`minimax:${zh[0]!.id}`));
  });

  it("两个人物撞了音色会提醒模型,不拦", () => {
    const r = set([{ who: a.name, voice: zh[0]!.label }, { who: b.name, voice: zh[0]!.label }], start(work));
    expect(r.state.staged).toHaveLength(2);
    expect(JSON.parse(r.output.text).note).toContain(`${a.name}、${b.name}都用`);
  });

  it("已经配好的台词写进说明:要重新配音才换", () => {
    const w = bare((p) => ({
      ...p,
      shots: p.shots.map((s) => ({ ...s, beats: s.beats.map((x) => ({ ...x, dialogue: x.dialogue.map((l) => (l.speaker === a.name ? { ...l, voice: { asset: { assetId: "v" }, text: l.text } } : l)) })) })),
    }) as Project);
    const r = set([{ who: a.name, voice: zh[0]!.label }], start(w));
    expect(describeChanges(w, r.state.work, r.state.staged)[0]!.notes[0]).toMatch(/已经配好的 \d+ 句还是原来的声音/);
  });

  it("音色、人物写错了整个调用不暂存,错误里给候选;同一个人写两次也不行", () => {
    expect(() => set([{ who: a.name, voice: "不存在的音色" }], start(work))).toThrow(ToolInputError);
    expect(() => set([{ who: a.name, voice: "不存在的音色" }], start(work))).toThrow(zh[0]!.label);
    expect(() => set([{ who: "没有这个人", voice: zh[0]!.label }], start(work))).toThrow(a.name);
    expect(() => set([{ who: a.name, voice: zh[0]!.label }, { who: a.id, voice: zh[1]!.label }], start(work))).toThrow(/写了两次/);
  });

  it("音色还没应用时不出配音卡(卡按库里的音色配)", () => {
    const { staged } = set([{ who: "旁白", voice: zh[0]!.label }], start(work)).state;
    expect(mediaSettingsPending("voice", [], stagedForMedia(staged))).toMatch(/^配音音色这一轮刚改过/);
    expect(mediaSettingsPending("frame", [], stagedForMedia(staged))).toBeUndefined();
  });

  it("音色表里每个音色的名字在同一种语言里不重复,都能换算成 id", () => {
    for (const lang of ["zh", "en"]) {
      const labels = voicesForLang(lang).map((v) => v.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
    expect(zh.every((v) => parseVoiceRef(`minimax:${v.id}`))).toBe(true);
  });
});
