/**
 * prompts_write(ADR-096):一次写很多拍的视频提示词。要写哪几拍在这里算:缺省只写还没有的,和 AI 写过、之后剧本改了的;
 * 用户自己写的、AI 写的还对得上剧本的都不动,点名的拍和 redo 才重写。
 * 写之前出确认卡(拍数、预计点数);确认后服务端几拍一起写,写好的和 skill_draft 的稿子一样暂存进改动卡片,用户应用后才进作品。
 * 不超过 MAX_DRAFT_BEATS 拍的用 skill_draft,不用确认。全部纯函数。
 */
import { z } from "zod";
import { promptStaleSources } from "@actiwave/canvas-model";
import type { Shot } from "@actiwave/dsl";
import { shotDocOf } from "./changeset";
import { MAX_DRAFT_BEATS, type DraftRequest } from "./draft-tools";
import { BeatRef, beatOrThrow, shotOrThrow, shotsInScope } from "./edit-refs";
import type { EditState } from "./edit-tools";
import type { PromptsProposal } from "./action-card";
import { ToolInputError, type ToolSpec } from "./tools";

/** 一张卡最多写几拍(和批量生成视频一样) */
export const PROMPTS_MAX_BEATS = 200;

export const PromptsWriteInput = z.object({
  shots: z.union([z.literal("all"), z.array(z.object({
    shot: z.string().min(1).max(200).describe("分镜标题或 id"),
    beats: z.array(BeatRef).min(1).max(50).optional().describe("第几拍(从 1 数)或拍 id,点名的拍已经有了也重写;不填 = 这一镜所有拍"),
  }).strict()).min(1).max(100)]).optional().describe("要写的分镜和拍:\"all\" = 全片;或者列出分镜。和 chapter 二选一"),
  chapter: z.string().min(1).max(100).optional().describe("某一章的全部分镜(章节 id 或章节名)"),
  redo: z.boolean().optional().describe("已经有的(包括用户自己写的)也重写;用户明确说全部重写时才填。不填 = 只写还没有的,和 AI 写过、之后剧本改了的"),
  note: z.string().max(300).optional().describe("用户对写法的要求,原样转述,每一拍都照着写;没有就不填"),
}).strict();
export type PromptsWriteArgs = z.infer<typeof PromptsWriteInput>;

export const promptsWriteSpec: ToolSpec<PromptsWriteArgs> = {
  name: "prompts_write",
  label: "批量写视频提示词",
  tier: "confirm",
  description:
    `一次给很多拍写视频提示词:全片(shots="all")、某一章或几个分镜。超过 ${MAX_DRAFT_BEATS} 拍就用它,不用逐镜读、逐镜写;${MAX_DRAFT_BEATS} 拍以内用 skill_draft。` +
    "缺省只写还没有提示词的拍,和 AI 写过、之后剧本改了的拍,用户自己写的不动。" +
    "要花点数:调用后用户会看到一张确认卡,写着要写几拍、预计多少点;用户点确认才开始写,这一轮到此结束。" +
    "写好的放进改动卡片,用户看过、点应用才写进作品;应用之后才能按新提示词生成视频。",
  input: PromptsWriteInput,
};

export interface PromptTargets {
  /** 涉及的分镜(有拍的) */
  shots: Array<{ id: string; title: string }>;
  beats: PromptsProposal["beats"];
  /** 不写的:用户自己写的、AI 写的还对得上剧本的,各几拍 */
  own: number;
  fresh: number;
}

const contextOf = (state: EditState) => ({ stylePrompt: state.work.project.style.prompt, entities: state.work.project.codex });

/** 这一拍的提示词现在怎样:none 还没有;stale AI 写过、之后剧本改了;own 用户自己写的;fresh AI 写的还对得上 */
export function promptStateOf(state: EditState, shotId: string, beatId: string): "none" | "stale" | "own" | "fresh" | "gone" {
  const doc = shotDocOf(state.work, shotId);
  const beat = doc?.beats.find((b) => b.id === beatId);
  if (!doc || !beat) return "gone";
  if (!beat.videoprompt?.text.trim()) return "none";
  if (beat.videoprompt.src !== "ai") return "own";
  return promptStaleSources(beat.videoprompt, doc, beatId, contextOf(state)).length ? "stale" : "fresh";
}

export function resolvePromptTargets(state: EditState, args: PromptsWriteArgs): PromptTargets {
  const { project } = state.work;
  const scope: Array<{ shot: Shot; beats?: Array<string | number> }> = Array.isArray(args.shots) && args.chapter === undefined
    ? args.shots.map((t) => ({ shot: shotOrThrow(project, t.shot), ...(t.beats ? { beats: t.beats } : {}) }))
    : shotsInScope(project, { shots: args.shots as "all" | undefined, chapter: args.chapter }).map((shot) => ({ shot }));
  const out: PromptTargets = { shots: [], beats: [], own: 0, fresh: 0 };
  const seen = new Set<string>();
  for (const { shot, beats } of scope) {
    if (!shot.beats.length) continue;
    const title = shot.title ?? shot.id;
    if (!out.shots.some((s) => s.id === shot.id)) out.shots.push({ id: shot.id, title });
    const chosen = new Set((beats ?? shot.beats.map((b) => b.id)).map((ref) => beatOrThrow(shot, ref).id));
    for (const [i, beat] of shot.beats.entries()) {
      const key = `${shot.id}/${beat.id}`;
      if (!chosen.has(beat.id) || seen.has(key)) continue;
      seen.add(key);
      const now = promptStateOf(state, shot.id, beat.id);
      const again = args.redo === true || !!beats;
      if (!again && now === "own") out.own++;
      else if (!again && now === "fresh") out.fresh++;
      else out.beats.push({ shotId: shot.id, beatId: beat.id, label: `「${title}」第 ${i + 1} 拍`, why: now === "none" ? "none" : now === "stale" && !again ? "stale" : "redo" });
    }
  }
  if (!out.shots.length) throw new ToolInputError("所选的分镜里还没有拍,没有可以写的。");
  if (out.beats.length > PROMPTS_MAX_BEATS) {
    throw new ToolInputError(`一张卡最多写 ${PROMPTS_MAX_BEATS} 拍,这次要写 ${out.beats.length} 拍;用 chapter 按章,或者用 shots 点名,分几张卡提。`);
  }
  return out;
}

/** 执行到这一拍时还要不要写:拍不在了、出卡之后用户自己写了或已经写好了的不写(点名重写的照写) */
export function promptStillWanted(state: EditState, beat: PromptsProposal["beats"][number]): boolean {
  const now = promptStateOf(state, beat.shotId, beat.beatId);
  return now !== "gone" && (beat.why === "redo" || now === "none" || now === "stale");
}

/** 写好的一拍交给 stageDraft 时的请求(和 skill_draft 写一拍一样) */
export const promptDraftRequest = (beat: PromptsProposal["beats"][number], note?: string): Extract<DraftRequest, { kind: "video_prompt" }> => ({
  kind: "video_prompt", label: `${beat.label}的视频提示词`, shot: beat.shotId, beats: [beat.beatId], polish: false, ...(note ? { note } : {}),
});
