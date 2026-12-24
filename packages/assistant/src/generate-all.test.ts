import { describe, expect, it } from "vitest";
import { promptWriteInputOf } from "@actiwave/canvas-model";
import type { EntityCard } from "@actiwave/dsl";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { actionNote, MediaGenerateInput, mediaItemGoes, mediaTotals, proposalScope, type ActionRecord, type MediaItem } from "./actions";
import { shotDocOf, type WorkCopy } from "./changeset";
import { CodexGenerateInput, resolveEntityTargets, slotsToDraw } from "./codex-media";
import { stageDraft } from "./draft-tools";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { entitySettingsPending, MEDIA_MAX_BEATS, mediaTooMany, resolveMediaTargets, stagedForMedia } from "./media";
import { promptDraftRequest, promptStateOf, promptStillWanted, PROMPTS_MAX_BEATS, PromptsWriteInput, promptsWriteSpec, resolvePromptTargets, type PromptsWriteArgs } from "./prompts-write";
import { toJsonSchema, ToolInputError } from "./tools";

const NOW = "2026-12-24T00:00:00.000Z";
const allBeats = DEMO_PROJECT.shots.flatMap((s) => s.beats);
const media = (input: unknown) => resolveMediaTargets(DEMO_PROJECT, MediaGenerateInput.parse(input));

describe("一次给全片出(ADR-096):media_generate 的范围", () => {
  it("全片:每一镜每一拍都在,都不算点名;带 redo 才算", () => {
    const all = media({ kind: "video", shots: "all" });
    expect(all.flatMap((t) => t.beats)).toHaveLength(allBeats.length);
    expect(all.every((t) => t.beats.every((b) => !b.named))).toBe(true);
    expect(media({ kind: "video", shots: "all", redo: true }).every((t) => t.beats.every((b) => b.named))).toBe(true);
  });

  it("点名到拍的算点名(已经有了也重出),只点到镜的不算;同一镜说两次合成一项", () => {
    const [t] = media({ kind: "frame", shots: [{ shot: "s1_shen" }, { shot: "雾夜现场·沈砚", beats: [2] }] });
    expect(t!.beats.map((b) => b.named)).toEqual([false, true]);
  });

  it("shots 和 chapter 只能填一个;都不填也不行", () => {
    expect(() => media({ kind: "video" })).toThrow(ToolInputError);
    expect(() => media({ kind: "video", shots: "all", chapter: "x" })).toThrow(ToolInputError);
  });

  it("配音按全片取有台词的拍", () => {
    const lines = media({ kind: "voice", shots: "all" }).flatMap((t) => t.lines);
    expect(lines).toHaveLength(allBeats.flatMap((b) => b.dialogue).length);
    expect(lines.every((l) => !l.named)).toBe(true);
  });

  it("一张卡的上限:超过时说清楚要分几张卡", () => {
    expect(mediaTooMany("video", MEDIA_MAX_BEATS)).toBeUndefined();
    expect(mediaTooMany("video", MEDIA_MAX_BEATS + 1)).toMatch(/最多 200 拍,这次要生成 201 拍/);
  });
});

describe("codex_generate:定妆照和图组", () => {
  const entities = (input: unknown, project = DEMO_PROJECT) => resolveEntityTargets(project, CodexGenerateInput.parse(input));
  const card = (over: Partial<EntityCard["visual"]>, type: EntityCard["type"] = "character") => ({ type, visual: { prompt: "", slots: [], ...over } }) as Pick<EntityCard, "type" | "visual">;

  it("定妆照:全部 = 所有人物;点名的不是人物就说清楚", () => {
    const people = DEMO_PROJECT.codex.filter((c) => c.type === "character");
    expect(entities({ kind: "anchor", entities: "all" }).map((t) => t.entityId)).toEqual(people.map((c) => c.id));
    const scene = DEMO_PROJECT.codex.find((c) => c.type === "scene")!;
    expect(() => entities({ kind: "anchor", entities: [scene.name] })).toThrow(ToolInputError);
    expect(() => entities({ kind: "anchor", entities: "all", type: "scene" })).toThrow(/定妆照只有人物有/);
  });

  it("图组:全部条目都算,也能只要一类;认不出的条目报错并列出现有的", () => {
    expect(entities({ kind: "imageset", entities: "all" })).toHaveLength(DEMO_PROJECT.codex.length);
    expect(entities({ kind: "imageset", entities: "all", type: "scene" }).every((t) => t.type === "scene")).toBe(true);
    expect(() => entities({ kind: "imageset", entities: ["没这个人"] })).toThrow(/没有找到设定条目「没这个人」/);
  });

  it("已经有的不重出:有定妆照就不出候选,图组只补空着的槽位;redo 全部重出", () => {
    const anchor = { assetId: "a1" } as never;
    expect(slotsToDraw(card({}), "anchor", false)).toEqual(["anchor_a", "anchor_b"]);
    expect(slotsToDraw(card({ anchor }), "anchor", false)).toEqual([]);
    expect(slotsToDraw(card({ anchor }), "anchor", true)).toEqual(["anchor_a", "anchor_b"]);
    const all = slotsToDraw(card({}), "imageset", false);
    expect(all.length).toBeGreaterThan(1);
    const some = card({ slots: [{ slot: all[0]!, asset: { assetId: "a2" } }] as never });
    expect(slotsToDraw(some, "imageset", false)).toEqual(all.slice(1));
    expect(slotsToDraw(some, "imageset", true)).toEqual(all);
  });

  it("刚改过外观、还没应用时不出卡", () => {
    const base: WorkCopy = { project: DEMO_PROJECT, boards: {} };
    const who = DEMO_PROJECT.codex.find((c) => c.type === "character")!;
    const edit = EDIT_TOOLS.find((t) => t.spec.name === "codex_edit")!;
    const r = runEdit(edit, edit.spec.input.parse({ edits: [{ action: "update", entity: who.name, appearance: "短发,灰风衣" }] }), { base, work: base, staged: [] });
    expect(r.output.isError, r.output.text).toBeFalsy();
    const staged = stagedForMedia(r.state.staged);
    expect(entitySettingsPending(entities({ kind: "anchor", entities: "all" }), staged)).toContain(who.name);
    const other = DEMO_PROJECT.codex.find((c) => c.type === "character" && c.id !== who.id)!;
    expect(entitySettingsPending(entities({ kind: "anchor", entities: [other.id] }), staged)).toBeUndefined();
  });

  it("没有定妆照的人物出图组:缺省跳过,用户选了才算进合计;两种卡各算各的范围", () => {
    const item = (over: Partial<MediaItem>): MediaItem => ({ entityId: "e", label: "沈砚", category: "go", amount: 5, estimateListMpt: 1000, estimateMpt: 1000, ...over });
    const items = [item({}), item({ entityId: "f", category: "noAnchor" }), item({ entityId: "g", category: "done" })];
    expect(mediaTotals(items, {})).toEqual({ count: 1, amount: 5, estimateMpt: 1000 });
    expect(mediaTotals(items, { noAnchor: "go" }).count).toBe(2);
    expect(mediaItemGoes(items[2]!, { noAnchor: "go" })).toBe(false);
    const p = { kind: "media_generate" as const, shots: [], entities: [{ id: "e", name: "沈砚" }], items, answers: {}, count: 1, estimateMpt: 1000, pool: null, short: false, pending: false };
    expect(proposalScope({ ...p, media: "anchor" })).not.toBe(proposalScope({ ...p, media: "imageset" }));
  });
});

describe("prompts_write:一次写很多拍的视频提示词", () => {
  const shot = DEMO_PROJECT.shots.find((s) => s.beats.length >= 2)!;
  const [b1, b2] = shot.beats;
  const ctx = { stylePrompt: DEMO_PROJECT.style.prompt, entities: DEMO_PROJECT.codex };
  type Prompt = NonNullable<(typeof allBeats)[number]["videoprompt"]>;
  /** 清掉所有提示词,再给 shot 的前两拍按需放上 */
  const start = (first?: Prompt, second?: Prompt): EditState => {
    const work: WorkCopy = { boards: {}, project: { ...DEMO_PROJECT, shots: DEMO_PROJECT.shots.map((s) => ({ ...s, beats: s.beats.map((b) => {
      const { videoprompt: _old, ...rest } = b;
      const v = s.id === shot.id ? (b.id === b1!.id ? first : b.id === b2!.id ? second : undefined) : undefined;
      return v ? { ...rest, videoprompt: v } : rest;
    }) })) } };
    return { base: work, work, staged: [] };
  };
  const hash = (state: EditState, beat: string) => promptWriteInputOf(shotDocOf(state.work, shot.id)!, beat, ctx)!.sourceHash;
  const ai = (text: string, sourceHash: Extract<Prompt, { src: "ai" }>["sourceHash"]): Prompt => ({ src: "ai", text, sourceHash, writtenAt: NOW }) as Prompt;
  const mine = (text: string): Prompt => ({ src: "mine", text, writtenAt: NOW }) as Prompt;
  const resolve = (state: EditState, args: PromptsWriteArgs) => resolvePromptTargets(state, PromptsWriteInput.parse(args));

  it("参数模式能给模型看", () => {
    expect(toJsonSchema(promptsWriteSpec.input)).toMatchObject({ type: "object" });
  });

  it("全片:只写还没有的;自己写的、AI 写的还对得上剧本的不动", () => {
    const empty = start();
    expect(resolve(empty, { shots: "all" }).beats).toHaveLength(allBeats.length);
    const state = start(ai("旧稿", hash(empty, b1!.id)), mine("我写的"));
    const r = resolve(state, { shots: "all" });
    expect(r).toMatchObject({ own: 1, fresh: 1 });
    expect(r.beats).toHaveLength(allBeats.length - 2);
    expect(r.beats.every((b) => b.why === "none")).toBe(true);
  });

  it("AI 写过、之后剧本改了的要重写;redo 或点名的拍连自己写的也重写", () => {
    const old = start(ai("旧稿", { ...hash(start(), b1!.id), beat: "变了" } as never), mine("我写的"));
    expect(promptStateOf(old, shot.id, b1!.id)).toBe("stale");
    const only = resolve(old, { shots: [{ shot: shot.id }] });
    expect(only.beats.find((b) => b.beatId === b1!.id)?.why).toBe("stale");
    expect(only.own).toBe(1);
    expect(resolve(old, { shots: [{ shot: shot.id, beats: [2] }] }).beats).toEqual([expect.objectContaining({ beatId: b2!.id, why: "redo" })]);
    expect(resolve(old, { shots: [{ shot: shot.id }], redo: true })).toMatchObject({ own: 0, fresh: 0 });
  });

  it("写到这一拍时再看一眼:拍不在了、用户自己写好了的不写,点名重写的照写", () => {
    const beat = (why: "none" | "redo", beatId = b1!.id) => ({ shotId: shot.id, beatId, label: "", why });
    expect(promptStillWanted(start(), beat("none"))).toBe(true);
    expect(promptStillWanted(start(mine("我写的")), beat("none"))).toBe(false);
    expect(promptStillWanted(start(mine("我写的")), beat("redo"))).toBe(true);
    expect(promptStillWanted(start(), beat("redo", "没有这一拍"))).toBe(false);
  });

  it("写好的一拍暂存之后就算有了:停下来再提一次只写剩下的", () => {
    const state = start();
    const [first] = resolve(state, { shots: "all" }).beats;
    const doc = shotDocOf(state.work, first!.shotId)!;
    const value = ai("雾夜街口", promptWriteInputOf(doc, first!.beatId, ctx)!.sourceHash);
    const next = stageDraft(promptDraftRequest(first!, "冷一点"), { kind: "video_prompt", prompts: [{ beat: first!.beatId, value }] }, state).state;
    expect(next.staged).toHaveLength(1);
    const again = resolve(next, { shots: "all" });
    expect(again.fresh).toBe(1);
    expect(again.beats.some((b) => b.beatId === first!.beatId && b.shotId === first!.shotId)).toBe(false);
  });

  it("超过一张卡的上限就让模型分几张提", () => {
    const state = start();
    const many = { ...state.work.project, shots: Array.from({ length: PROMPTS_MAX_BEATS }, (_, i) => ({ ...shot, id: `s_${i}`, title: `第 ${i} 镜` })) };
    expect(() => resolve({ ...state, work: { ...state.work, project: many } }, { shots: "all" })).toThrow(/一张卡最多写 200 拍/);
  });
});

describe("给模型的结果说明", () => {
  const note = (record: Partial<ActionRecord>, status = "completed", error: string | null = null) =>
    actionNote({ status, error, spent: "3 点", record: { kind: "prompts_write", callId: "c1", decision: "confirmed", ...record } });
  it("写提示词:写好的在改动卡片里等应用;没写完的说明原因", () => {
    expect(note({ total: 12, done: 12, remaining: 0, skipped: 0 })).toBe("你上次提的批量写视频提示词用户确认了:写好 12 拍,已经放进改动卡片,用户应用之后才写进作品、才能按新提示词生成视频;花了 3 点。");
    expect(note({ total: 12, done: 4, remaining: 8, stopped: "点数不够" })).toContain("还有 8 拍没写成(点数不够),要接着写需要再提一次");
    expect(note({ total: 12, done: 4, remaining: 8 }, "cancelled")).toContain("(用户中途停了)");
    expect(note({ decision: "declined" }, "cancelled")).toBe("你上次提的批量写视频提示词,用户点了取消,没有写。");
  });
  it("定妆照:说清楚由用户挑", () => {
    const p = { ready: 3, failed: 0, pending: 0, written: 0, changed: 0 };
    expect(actionNote({ status: "completed", error: null, spent: "9 点", progress: p, record: { kind: "media_generate", callId: "c", decision: "confirmed", media: "anchor", assets: ["a", "b", "c"] } }))
      .toContain("由用户在人物页的「定妆照」里挑一张");
  });
});
