/**
 * 批量设置(ADR-095):shots_set 一次给很多个分镜设同一套值——每拍的时长、镜位、运镜、过渡、光影、音效,和分镜的配乐。
 * - 范围:全部分镜、点名的分镜或某一章;拍可以是全部、每镜第一拍、最后一拍或第几拍,还能按现在的值筛(如「比 5 秒长的」);
 * - 一拍的一个字段是卡片上的一项,和逐拍改的合并、冲突、撤销规则一样;值已经是目标值的不算改动。
 * 各拍的值不一样时用 shot_edit 的 set_beat 逐镜改。全部纯函数,不改入参。
 */
import { z } from "zod";
import type { Shot } from "@actiwave/dsl";
import { setOp, type ShotOp } from "@actiwave/canvas-model";
import { shotDocOf } from "./changeset";
import { BeatFilter, beatMatches, bgmOp, LOOK_FIELDS, LOOK_KEYS, lookOps } from "./beat-look";
import { chapterOrThrow, shotOrThrow, type EditContext } from "./edit-refs";
import { draftBuilder, type EditPlan, type EditTool } from "./edit-tools";
import { ToolInputError, type ToolSpec } from "./tools";

export const ShotsSetInput = z.object({
  shots: z.union([z.literal("all"), z.array(z.string().min(1).max(100)).min(1).max(200)]).optional()
    .describe("改哪些分镜:\"all\" = 全部,或分镜 id、标题的列表;和 chapter 二选一"),
  chapter: z.string().min(1).max(100).optional().describe("改某一章的全部分镜(章节 id 或章节名)"),
  beats: z.union([z.enum(["all", "first", "last"]), z.array(z.number().int().min(1).max(500)).min(1).max(50)]).default("all")
    .describe("每个分镜里的哪几拍:all 全部(默认)、first 第一拍、last 最后一拍,或第几拍的列表(没有这一拍的分镜跳过)"),
  only: BeatFilter.optional().describe("只改现在符合这些条件的拍"),
  set: z.object({
    ...LOOK_FIELDS,
    lighting: z.string().max(2000).optional().describe("光影"),
    sfx: z.string().max(500).optional().describe("音效"),
  }).strict().optional().describe("每一拍设成什么;只给要改的项"),
  bgm: z.string().min(1).max(200).nullable().optional().describe("这些分镜的配乐:素材库里音频的文件名或素材 id(asset_list 的 library 加 kind=audio 能查);null = 去掉配乐"),
}).strict();
export type ShotsSetInput = z.infer<typeof ShotsSetInput>;

export const shotsSetSpec: ToolSpec<ShotsSetInput> = {
  name: "shots_set",
  label: "批量设置分镜",
  tier: "stage",
  description:
    "一次给很多个分镜设同一套值:每拍的时长、镜位、运镜、运镜补充、过渡、光影、音效,以及分镜的配乐。" +
    "例如全片每拍改成 5 秒、所有分镜第一拍用黑场渐亮进入、把中景都换成近景(only 筛现在是中景的)、某一章都用同一首配乐。" +
    "不用先把分镜逐个读一遍。改时长不会动已经出好的视频,要重新生成才换长度,改时长时提醒用户;过渡和配乐是播放时的效果,应用后就生效,和视频无关。每拍要设的值不一样时,用 shot_edit 的 set_beat 逐镜改。" +
    "修改只进暂存区,这一轮结束后用户在改动卡片上确认才写进作品。",
  input: ShotsSetInput,
};

function scopeOf(input: ShotsSetInput, ctx: EditContext): Shot[] {
  const { project } = ctx.work;
  if ((input.shots === undefined) === (input.chapter === undefined)) throw new ToolInputError("shots 和 chapter 填一个:全部分镜写 shots=\"all\"。");
  if (input.chapter !== undefined) {
    const chapter = chapterOrThrow(project, input.chapter);
    const shots = project.shots.filter((s) => s.chapter === chapter.id);
    if (!shots.length) throw new ToolInputError(`章节「${chapter.title}」里还没有分镜。`);
    return shots;
  }
  if (input.shots === "all") return project.shots;
  return [...new Set(input.shots!.map((r) => shotOrThrow(project, r)))];
}

function beatsOf(shot: Shot, which: ShotsSetInput["beats"]) {
  if (which === "all") return shot.beats;
  if (which === "first") return shot.beats.slice(0, 1);
  if (which === "last") return shot.beats.slice(-1);
  return shot.beats.filter((_, i) => which.includes(i + 1));
}

function shotsSetPlan(input: ShotsSetInput, ctx: EditContext): EditPlan {
  const set = input.set ?? {};
  const setting = [...LOOK_KEYS, "lighting", "sfx"].some((k) => set[k as keyof typeof set] !== undefined);
  if (!setting && input.bgm === undefined) throw new ToolInputError("要给 set 里的至少一项,或者 bgm。");
  if (!setting && (input.only || input.beats !== "all")) throw new ToolInputError("beats 和 only 是用来挑拍的;配乐是整个分镜的,只设配乐时不用填。");
  const b = draftBuilder(ctx);
  let matched = 0;
  for (const shot of scopeOf(input, ctx)) {
    const push = (op: ShotOp | undefined) => { if (op) b.push({ res: "shot", shot: shot.id, ops: [op] }); };
    if (input.bgm !== undefined) push(bgmOp(ctx.work, shotDocOf(b.work, shot.id)!, input.bgm));
    if (!setting) continue;
    for (const beat of beatsOf(shot, input.beats)) {
      if (!beatMatches(beat, input.only)) continue;
      matched++;
      const doc = shotDocOf(b.work, shot.id)!;
      const target = { kind: "beat" as const, beat: beat.id };
      for (const op of lookOps(doc, beat.id, set)) push(op);
      if (set.lighting !== undefined) push(setOp(doc, target, "lighting", set.lighting));
      if (set.sfx !== undefined) push(setOp(doc, target, "sfx", set.sfx));
    }
  }
  if (setting && matched === 0) throw new ToolInputError("没有符合条件的拍,没有要改的;放宽 only 或 beats 再试。");
  const shots = new Set(b.drafts.map((d) => (d.res === "shot" ? d.shot : "")));
  return { drafts: b.drafts, note: `改到 ${shots.size} 个分镜,共 ${b.drafts.length} 处${setting ? `;符合条件的 ${matched} 拍里,已经是这个值的不算` : ""}` };
}

export const BATCH_TOOLS: EditTool[] = [{ spec: shotsSetSpec, plan: shotsSetPlan } as EditTool];
