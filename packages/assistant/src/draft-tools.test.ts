import { describe, expect, it } from "vitest";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { resolveDraft, skillDraftSpec, stageDraft, type DraftRequest, type SkillDraftInput } from "./draft-tools";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { STRUCTURE_TOOLS } from "./structure-tools";
import { toJsonSchema, ToolInputError } from "./tools";

const base: WorkCopy = { project: DEMO_PROJECT, boards: {} };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
const resolve = (input: SkillDraftInput, state = start()) => resolveDraft(skillDraftSpec.input.parse(input), state);
const NOW = "2026-12-19T00:00:00.000Z";

function roundTrip(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of staged) w = applyChange(w, c).work;
  for (const c of [...staged].reverse()) {
    const r = applyChange(w, invertChange(c));
    expect(r.outcome).toEqual({ status: "applied" });
    w = r.work;
  }
  return w;
}

describe("skill_draft:认目标", () => {
  it("参数模式能给模型看", () => {
    expect(toJsonSchema(skillDraftSpec.input)).toMatchObject({ type: "object", required: ["kind", "target"] });
  });

  it("视频提示词:不超过 3 拍可不填 beats;超过就要指定;拍按 id 或第几拍认、去重", () => {
    expect(resolve({ kind: "video_prompt", target: "雾夜现场·沈砚" })).toEqual({
      kind: "video_prompt", label: "分镜「雾夜现场·沈砚」2 拍的视频提示词", shot: "s1_shen", beats: DEMO_PROJECT.shots.find((s) => s.id === "s1_shen")!.beats.map((b) => b.id), polish: false,
    });
    const r = resolve({ kind: "video_prompt", target: "s1_shen", beats: [2, "2"], note: " 更压抑 " }) as Extract<DraftRequest, { kind: "video_prompt" }>;
    expect(r.beats).toHaveLength(1);
    expect(r.note).toBe("更压抑");
    expect(() => resolve({ kind: "video_prompt", target: "s1_shen", polish: true })).toThrow(/polish/);
    const many: WorkCopy = {
      ...base,
      project: { ...DEMO_PROJECT, shots: DEMO_PROJECT.shots.map((s) => (s.id === "s1_shen" ? { ...s, beats: [...s.beats, ...s.beats.map((b) => ({ ...b, id: `${b.id}_x` }))] } : s)) },
    };
    expect(() => resolve({ kind: "video_prompt", target: "s1_shen" }, start(many))).toThrow(/一次至多写 3 拍/);
  });

  it("结局:要是剧情图上的结局,只在一条线上时带上那条线;刚加没应用的先应用", () => {
    expect(resolve({ kind: "ending_hint", target: "真相大白" })).toMatchObject({ kind: "ending_hint", shot: "end_truth", storyline: "line_shen" });
    expect(resolve({ kind: "ending_echoes", target: "葬身雾夜" })).not.toHaveProperty("storyline");
    expect(() => resolve({ kind: "ending_hint", target: "对峙·沈砚" })).toThrow(/还不是结局/);
    const created = runEdit(STRUCTURE_TOOLS.find((t) => t.spec.name === "shot_create")!, STRUCTURE_TOOLS.find((t) => t.spec.name === "shot_create")!.spec.input.parse({
      title: "新结局", beats: [{ description: "雾散了" }],
    }), start());
    expect(() => resolve({ kind: "ending_hint", target: "新结局" }, created.state)).toThrow(ToolInputError);
    expect(() => resolve({ kind: "ending_hint", target: "新结局" }, created.state)).toThrow(/还没应用/);
  });

  it("图鉴资料带上现有文字;只给视频提示词用的参数不能混用", () => {
    expect(resolve({ kind: "codex_entry", target: "沈砚" })).toEqual({ kind: "codex_entry", label: "「沈砚」的图鉴资料", entity: "shen_yan", current: {} });
    expect(() => resolve({ kind: "codex_entry", target: "沈砚", note: "冷一点" })).toThrow(/只用于提示词/);
    expect(() => resolve({ kind: "codex_entry", target: "沈砚", nodes: ["node_ai1"] })).toThrow(/只用于 image_prompt/);
    expect(() => resolve({ kind: "image_prompt", target: "s1_shen", beats: [1] })).toThrow(/用 nodes 指定/);
    expect(() => resolve({ kind: "codex_entry", target: "没这个人" })).toThrow(/没有找到设定条目/);
    const created = runEdit(EDIT_TOOLS.find((t) => t.spec.name === "codex_edit")!, { edits: [{ action: "create", type: "character", name: "陈探长" }] }, start());
    expect(() => resolve({ kind: "codex_entry", target: "陈探长" }, created.state)).toThrow(/还没应用/);
  });
});

describe("skill_draft:AI 图的画面提示词", () => {
  const board = {
    nodes: [
      { id: "node_ai1", kind: "imageAi" as const, owner: { beatId: "b_s1s_1", when: "start" as const } },
      { id: "node_ai2", kind: "imageAi" as const, prompt: { src: "mine" as const, text: "雾里的灯", writtenAt: NOW } },
      { id: "node_img", kind: "image" as const, asset: { assetId: "ast_1" } },
    ],
    beats: [],
  };
  const withBoard: WorkCopy = { ...base, boards: { s1_shen: board } };

  it("节点要是这一镜的 AI 图;不归哪一拍的只能润色,没有提示词的不能润色", () => {
    expect(resolve({ kind: "image_prompt", target: "s1_shen", nodes: ["node_ai1"], note: " 冷色 " }, start(withBoard))).toEqual({
      kind: "image_prompt", label: "分镜「雾夜现场·沈砚」1 个 AI 图的画面提示词", shot: "s1_shen", nodes: ["node_ai1"], note: "冷色", polish: false,
    });
    expect(() => resolve({ kind: "image_prompt", target: "s1_shen" }, start(withBoard))).toThrow(/node_ai2」不归哪一拍/);
    expect(resolve({ kind: "image_prompt", target: "s1_shen", nodes: ["node_ai2"], polish: true }, start(withBoard))).toMatchObject({ nodes: ["node_ai2"], polish: true });
    expect(() => resolve({ kind: "image_prompt", target: "s1_shen", nodes: ["node_ai1"], polish: true }, start(withBoard))).toThrow(/还没有提示词,不能润色/);
    expect(() => resolve({ kind: "image_prompt", target: "s1_shen", nodes: ["node_img"] }, start(withBoard))).toThrow(/不是这一镜画布板上的 AI 图片节点。节点:AI 图 node_ai1/);
    expect(() => resolve({ kind: "image_prompt", target: "s1_shen" })).toThrow(/没有 AI 图片节点/);
  });

  it("稿子记为 AI 写,卡片写在画布板的节点上,应用再撤销回到原样", () => {
    const req = resolve({ kind: "image_prompt", target: "s1_shen", nodes: ["node_ai1"] }, start(withBoard));
    const value = { src: "ai" as const, text: "雨夜巷口,沈砚背影", writtenAt: NOW };
    const r = stageDraft(req, { kind: "image_prompt", prompts: [{ node: "node_ai1", value }] }, start(withBoard));
    expect(r.output.summary).toBe("AI 起草分镜「雾夜现场·沈砚」1 个 AI 图的画面提示词:暂存了 1 处修改");
    expect(JSON.parse(r.output.text).note).toMatch(/画面提示词由技能写成/);
    expect(r.state.work.boards.s1_shen!.nodes[0]).toMatchObject({ id: "node_ai1", prompt: value });
    const [item] = describeChanges(withBoard, r.state.work, r.state.staged);
    expect(item).toMatchObject({ where: expect.stringContaining("画布板 · AI 图 node_ai1"), before: "跟随剧本", after: "AI 写:雨夜巷口,沈砚背影" });
    expect(roundTrip(withBoard, r.state.staged).boards).toEqual(withBoard.boards);
  });
});

describe("skill_draft:稿子暂存", () => {
  it("视频提示词记为 AI 写,应用再撤销回到原样", () => {
    const req = resolve({ kind: "video_prompt", target: "s1_shen" }) as Extract<DraftRequest, { kind: "video_prompt" }>;
    const value = { src: "ai" as const, text: "雨夜,昏黄路灯下的巷口", writtenAt: NOW };
    const r = stageDraft(req, { kind: "video_prompt", prompts: req.beats.map((beat) => ({ beat, value })) }, start());
    expect(r.state.staged).toHaveLength(2);
    expect(r.output.summary).toBe("AI 起草分镜「雾夜现场·沈砚」2 拍的视频提示词:暂存了 2 处修改");
    expect(JSON.parse(r.output.text).note).toMatch(/AI 写/);
    expect(r.state.work.project.shots.find((s) => s.id === "s1_shen")!.beats[0]!.videoprompt).toEqual(value);
    expect(roundTrip(base, r.state.staged).project).toEqual(base.project);
  });

  it("图鉴资料:三项各一处修改,留空的项不动;卡片上写成图鉴头衔、一句介绍、小传", () => {
    const req = resolve({ kind: "codex_entry", target: "沈砚" });
    const r = stageDraft(req, { kind: "codex_entry", title: "警探", intro: "雾都最年轻的探长", bio: "" }, start());
    expect(r.state.work.project.codex.find((c) => c.id === "shen_yan")!.player).toEqual({ title: "警探", intro: "雾都最年轻的探长" });
    expect(describeChanges(base, r.state.work, r.state.staged).map((v) => [v.field, v.after])).toEqual([["图鉴头衔", "警探"], ["图鉴一句介绍", "雾都最年轻的探长"]]);
    expect(roundTrip(base, r.state.staged).project).toEqual(base.project);
  });

  it("结局提示和回响:关键选择只认作品里有的分镜;回响整组替换", () => {
    const hint = stageDraft(resolve({ kind: "ending_hint", target: "end_truth" }), { kind: "ending_hint", hint: "多信顾晚秋一次", hintShot: "s3_shen", tone: "good" }, start());
    const ending = hint.state.work.project.shots.find((s) => s.id === "end_truth")!.ending!;
    expect(ending).toMatchObject({ hint: "多信顾晚秋一次", hintShot: "s3_shen", tone: "good" });
    const odd = stageDraft(resolve({ kind: "ending_hint", target: "end_truth" }), { kind: "ending_hint", hint: "再看看", hintShot: "nope", tone: null }, start());
    expect(odd.state.work.project.shots.find((s) => s.id === "end_truth")!.ending!.hintShot).toBe(DEMO_PROJECT.shots.find((s) => s.id === "end_truth")!.ending?.hintShot);
    const echoes = stageDraft(resolve({ kind: "ending_echoes", target: "end_truth" }), { kind: "ending_echoes", echoes: [{ speaker: "gu_wanqiu", text: "雾总会散的。" }] }, start());
    expect(echoes.state.work.project.shots.find((s) => s.id === "end_truth")!.echoes).toEqual([{ speaker: "gu_wanqiu", text: "雾总会散的。" }]);
    expect(() => stageDraft(resolve({ kind: "ending_echoes", target: "end_truth" }), { kind: "ending_echoes", echoes: [] }, start())).toThrow(/没有给出可用的回响/);
    expect(roundTrip(base, hint.state.staged).project).toEqual(base.project);
  });

  it("章节结算:整份暂存,卡片写成完成事件加评语", () => {
    const withChapter: WorkCopy = { ...base, project: { ...DEMO_PROJECT, chapters: [{ id: "ch_1", title: "雾起" }] } };
    const req = resolve({ kind: "chapter_recap", target: "雾起" }, start(withChapter));
    expect(req).toEqual({ kind: "chapter_recap", label: "章节「雾起」的结算", chapter: "ch_1" });
    const recap = { event: "找到了第一条线索", quotes: [{ speaker: "shen_yan", text: "这才刚开始。" }] };
    const r = stageDraft(req, { kind: "chapter_recap", recap }, start(withChapter));
    expect(r.state.work.project.chapters![0]!.recap).toEqual(recap);
    const view = describeChanges(withChapter, r.state.work, r.state.staged)[0]!;
    expect(view).toMatchObject({ where: "章节「雾起」", field: "章节结算", before: null, after: "完成事件:找到了第一条线索\n沈砚:这才刚开始。" });
    expect(roundTrip(withChapter, r.state.staged)).toEqual(withChapter);
  });
});
