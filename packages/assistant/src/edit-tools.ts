/**
 * 写类工具(方案「工具清单」):shot_edit、codex_edit、work_edit_meta、text_replace 是暂存类(第一期起),ask_user 是交互类;
 * 剧情图和新建分镜的 story_edit、shot_create 在 structure-tools.ts(第二期)。
 * 暂存类工具只拼出带旧值的操作,在工作副本上试跑后并进改动集,不写库;这一轮结束后用户在改动卡片上点「应用」才落库。
 * - 操作的旧值一律从工作副本里读(build.ts 的 setOp 等),新加的拍、台词、选择卡、选项、设定条目、章节的 id 由这里生成,不交给模型;
 * - 定位按 id(shot_get 给出的拍 id、台词 id、选择卡和选项 id),拍也可以写第几拍;分镜、人物、章节、变量也认名字;
 * - 参数不对、目标找不到时抛 ToolInputError,文字写明怎么改;
 * - 改完在工作副本上跑一遍校验,这一次新带出来的问题告诉模型(不拦暂存,卡片上也会列出);删除类的项带出新错误时整项不暂存。
 * 第二期(ADR-088)起:分镜的所属章节、结局信息、进入时效果、视频提示词(只写用户给的原话,清空回到跟随剧本),
 * 选择卡和选项的增删、跳转、效果、出现条件;删设定条目;加删章节和变量。
 */
import { z } from "zod";
import { ENDING_TONE_VALUES, ENTITY_FACT_FIELDS, MAX_ECHOES, projectWarnings, validateProject, type EntityCard, type Project, type Shot } from "@actiwave/dsl";
import { cloneJson, deleteOp, insertOp, moveOp, projectItemAfter, readProjectField, removeBeatOps, setOp, type ShotOp, type ProjectOp, type ProjectTarget } from "@actiwave/canvas-model";
import { bgmOp, LOOK_FIELDS, LOOK_KEYS, lookOps } from "./beat-look";
import { changeIdAllocator, projectInfoOf, shotDocOf, speakerUses, stageChanges, type ChangeDraft, type StagedChange, type WorkCopy } from "./changeset";
import { CODEX_TYPES, readCodexField, type CodexOp } from "./codex-ops";
import { GenDefaultsInput, genDefaultsOps } from "./gen";
import { changeLine, describeChanges } from "./describe";
import {
  BeatRef,
  beatOrThrow,
  chapterOrThrow,
  characterOrThrow,
  conditionOrThrow,
  ConditionInput,
  EffectInput,
  effectsOrThrow,
  idsOf,
  lineOrThrow,
  randomId,
  shotOrThrow,
  speakerOrThrow,
  variableLabel,
  variableOrThrow,
  type EditContext,
} from "./edit-refs";
import { candidates, findEntity } from "./read-tools";
import { routeGaps } from "./route-view";
import { NARRATOR, SEARCH_KINDS, type SearchKind } from "./search";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";

export type { EditContext } from "./edit-refs";

export interface EditPlan {
  drafts: ChangeDraft[];
  /** 额外告诉模型的话(如「命中 12 处」) */
  note?: string;
}

export interface EditTool<I = unknown> {
  spec: ToolSpec<I>;
  plan(input: I, ctx: EditContext): EditPlan;
}

const json = (v: unknown) => JSON.stringify(v);

/** 一个修改接一个修改地拼:每个修改都在上一个修改之后的内容上拼,旧值才对得上 */
export function draftBuilder(ctx: EditContext) {
  let work = ctx.work;
  const drafts: ChangeDraft[] = [];
  return {
    get work() { return work; },
    drafts,
    push(draft: ChangeDraft) {
      if (!draft.ops.length) return;
      const r = stageChanges(work, [], [draft], () => "x");
      if (r.failures.length) {
        const f = r.failures[0]!.outcome;
        throw new ToolInputError(`这处修改没法做:${f.status === "rejected" ? f.message : "和现在的内容对不上"}。请先重新读相关内容再改。`);
      }
      work = r.work;
      drafts.push(draft);
    },
  };
}

/** 这一镜所在的剧情线上有哪些分镜(选项只能跳到同一条线上的分镜) */
function shotsOnLinesOf(project: Project, shotId: string): Set<string> | undefined {
  const lines = project.storylines.filter((l) => l.graph.nodes.some((n) => n.kind !== "start" && n.shot === shotId));
  if (!lines.length) return undefined;
  return new Set(lines.flatMap((l) => l.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [n.shot]))));
}

function gotoOrThrow(project: Project, from: Shot, ref: string): string {
  const target = shotOrThrow(project, ref);
  const allowed = shotsOnLinesOf(project, from.id);
  if (allowed && !allowed.has(target.id)) throw new ToolInputError(`选项只能跳到和「${from.title ?? from.id}」同一条剧情线上的分镜,「${target.title ?? target.id}」不在这条线上;要先用 story_edit 把它加进来。`);
  return target.id;
}

// ---------- shot_edit ----------

const Text = (max: number) => z.string().min(1).max(max);

const OptionInput = z.object({
  label: Text(200).describe("选项文案"),
  goto: z.string().min(1).max(100).optional().describe("选了跳到哪一镜(分镜 id 或标题,要在同一条剧情线上);不填 = 选完照剧情图往下走"),
  effects: z.array(EffectInput).max(8).optional().describe("选了以后改变量"),
  condition: ConditionInput.optional().describe("出现条件:满足才能选"),
  revisit: z.boolean().optional().describe("true = 问询选项:看完回到这张卡,可以再选别的"),
  lockedHint: z.string().max(60).optional().describe("条件不满足时显示的提示"),
}).strict();
type OptionInput = z.infer<typeof OptionInput>;

const ShotEditAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_line"),
    line: z.string().min(1).max(200).describe("台词 id(shot_get 返回的 lines[].id)"),
    text: Text(2000).optional().describe("新的台词原文"),
    speaker: Text(100).optional().describe("新的说话人:人物名或「旁白」"),
  }).strict(),
  z.object({
    action: z.literal("add_line"),
    beat: BeatRef.describe("加在哪一拍:拍 id 或第几拍(从 1 起)"),
    after: z.string().max(200).nullable().optional().describe("排在哪一句后面(这一拍里的台词 id);null 排在这一拍开头;不填排在最后"),
    speaker: Text(100).describe("人物名或「旁白」"),
    text: Text(2000),
  }).strict(),
  z.object({ action: z.literal("remove_line"), line: z.string().min(1).max(200).describe("台词 id") }).strict(),
  z.object({
    action: z.literal("move_line"),
    line: z.string().min(1).max(200).describe("台词 id"),
    after: z.string().max(200).nullable().describe("挪到哪一句后面(同一拍里的台词 id);null 挪到这一拍开头"),
  }).strict(),
  z.object({
    action: z.literal("set_beat"),
    beat: BeatRef.describe("拍 id 或第几拍"),
    description: z.string().max(2000).optional().describe("情节描述"),
    sfx: z.string().max(500).optional().describe("音效"),
    lighting: z.string().max(2000).optional().describe("光影"),
    ...LOOK_FIELDS,
    videoprompt: z.string().max(4000).optional().describe("视频提示词:只填用户亲口给出的原话(记为自己写);空字符串 = 清空,回到跟随剧本。不要自己拟提示词"),
  }).strict(),
  z.object({
    action: z.literal("add_beat"),
    after: BeatRef.nullable().optional().describe("排在哪一拍后面(拍 id 或第几拍);null 排第一;不填排最后"),
    description: z.string().max(2000).describe("情节描述"),
    lines: z.array(z.object({ speaker: Text(100), text: Text(2000) }).strict()).max(20).optional().describe("这一拍的台词,按顺序"),
  }).strict(),
  z.object({ action: z.literal("remove_beat"), beat: BeatRef.describe("拍 id 或第几拍") }).strict(),
  z.object({
    action: z.literal("move_beat"),
    beat: BeatRef.describe("要挪的拍"),
    after: BeatRef.nullable().describe("挪到哪一拍后面;null 挪到最前"),
  }).strict(),
  z.object({
    action: z.literal("set_shot"),
    title: z.string().max(100).optional().describe("这一镜的标题"),
    intent: z.string().max(2000).optional().describe("导演意图"),
    summary: z.string().max(200).optional().describe("玩家看到的简介;空字符串表示去掉"),
    chapter: z.string().max(100).optional().describe("所属章节(章节 id 或章节名);空字符串表示不归任何章节"),
    effects: z.array(EffectInput).max(8).optional().describe("进入这一镜时改变量(整组替换;空数组 = 去掉)"),
    bgm: z.string().min(1).max(200).nullable().optional().describe("配乐:素材库里音频的文件名或素材 id;null = 去掉配乐"),
  }).strict(),
  z.object({
    action: z.literal("set_ending"),
    tone: z.enum(ENDING_TONE_VALUES).nullable().optional().describe("结局基调:good 好结局、neutral 中性、bad 坏结局;null 去掉"),
    hint: z.string().max(60).optional().describe("玩家还没达成这个结局时看到的提示;空字符串去掉"),
    hintShot: z.string().max(100).nullable().optional().describe("关键选择所在的分镜(id 或标题);null 去掉"),
    recap: z.boolean().optional().describe("这个结局后出不出本章结算,默认出"),
    echoes: z.array(z.object({ speaker: Text(100).describe("人物名"), text: Text(120) }).strict()).max(MAX_ECHOES).optional()
      .describe(`回响:结局页人物的一句自白,最多 ${MAX_ECHOES} 句(整组替换;空数组 = 去掉)`),
  }).strict(),
  z.object({
    action: z.literal("add_choice"),
    beat: BeatRef.describe("这一拍播完弹出选择卡(一拍只能接一张)"),
    narration: z.string().max(2000).optional().describe("弹卡时的一行叙述"),
    options: z.array(OptionInput).min(2).max(4).describe("两到四个选项;至少一个不设出现条件、也不是问询的选项"),
  }).strict(),
  z.object({ action: z.literal("remove_choice"), choice: z.string().min(1).max(200).describe("选择卡 id") }).strict(),
  z.object({
    action: z.literal("set_choice"),
    choice: z.string().min(1).max(200).describe("选择卡 id"),
    narration: z.string().max(2000).optional().describe("弹卡时的一行叙述"),
    beat: BeatRef.optional().describe("改成在哪一拍播完后弹出"),
  }).strict(),
  z.object({
    action: z.literal("add_option"),
    choice: z.string().min(1).max(200).describe("选择卡 id"),
    after: z.string().max(200).nullable().optional().describe("排在哪个选项后面(选项 id);null 排第一;不填排最后"),
    option: OptionInput,
  }).strict(),
  z.object({
    action: z.literal("remove_option"),
    choice: z.string().min(1).max(200).describe("选择卡 id"),
    option: z.string().min(1).max(200).describe("选项 id"),
  }).strict(),
  z.object({
    action: z.literal("set_option"),
    choice: z.string().min(1).max(200).describe("选择卡 id"),
    option: z.string().min(1).max(200).describe("选项 id"),
    label: Text(200).optional().describe("选项文案"),
    lockedHint: z.string().max(60).optional().describe("锁定时的提示;空字符串表示去掉"),
    goto: z.string().max(100).optional().describe("跳到哪一镜(id 或标题);空字符串 = 不跳,照剧情图往下走"),
    effects: z.array(EffectInput).max(8).optional().describe("选了以后改变量(整组替换;空数组 = 去掉)"),
    condition: ConditionInput.nullable().optional().describe("出现条件;null = 去掉"),
    revisit: z.boolean().optional().describe("是不是问询选项"),
  }).strict(),
]);
type ShotEditAction = z.infer<typeof ShotEditAction>;

export const ShotEditInput = z.object({
  shot: z.string().min(1).max(100).describe("分镜的 id 或标题"),
  edits: z.array(ShotEditAction).min(1).max(40).describe("这一镜里要做的修改,按顺序执行"),
}).strict();

export const shotEditSpec: ToolSpec<z.infer<typeof ShotEditInput>> = {
  name: "shot_edit",
  label: "改分镜",
  tier: "stage",
  description:
    "改一个分镜,一次可以做多处修改:改台词原文或说话人(set_line)、加一句(add_line)、删一句(remove_line)、调台词顺序(move_line)、" +
    "改一拍的情节描述、音效、光影、时长、镜位、运镜、过渡、视频提示词(set_beat)、加一拍(add_beat)、删一拍(remove_beat)、调拍的顺序(move_beat)、" +
    "改这一镜的标题、导演意图、玩家看到的简介、所属章节、进入时效果、配乐(set_shot)、结局信息(set_ending:基调、未达成提示、关键选择、回响)、" +
    "加删选择卡(add_choice、remove_choice)、改弹卡叙述和弹出时机(set_choice)、加删选项(add_option、remove_option)、" +
    "改选项文案、跳转、效果、出现条件、问询(set_option)。" +
    "改之前先用 shot_get 读这一镜,拿到拍 id、台词 id、选择卡和选项 id。旁白是说话人为「旁白」的台词。" +
    "视频提示词只写用户亲口给出的原话;要 AI 重写提示词不要自己拟。" +
    "修改只进暂存区,不会马上写进作品:这一轮结束后用户在改动卡片上看过再应用。同一处再改一次会覆盖上一次的暂存。" +
    "很多个分镜要设同一个值(时长、镜位、运镜、过渡、配乐)用 shots_set,不用逐镜改;剧情图上的连线、结局节点和把分镜从剧情线上拿掉用 story_edit;新建分镜用 shot_create。",
  input: ShotEditInput,
};

function optionItem(project: Project, shot: Shot, o: OptionInput, id: string): Record<string, unknown> {
  return {
    id,
    label: o.label,
    effects: effectsOrThrow(project, o.effects ?? []),
    ...(o.goto ? { goto: gotoOrThrow(project, shot, o.goto) } : {}),
    ...(o.condition ? { condition: conditionOrThrow(project, o.condition) } : {}),
    ...(o.lockedHint?.trim() ? { lockedHint: o.lockedHint.trim() } : {}),
    ...(o.revisit ? { revisit: true } : {}),
  };
}

function choiceOrThrow(doc: Shot, id: string) {
  const card = doc.choices.find((c) => c.id === id);
  if (!card) throw new ToolInputError(`这一镜没有选择卡「${id}」。现有:${doc.choices.length ? candidates(doc.choices.map((c) => c.id)) : "(没有选择卡)"}。`);
  return card;
}

function shotEditPlan(input: z.infer<typeof ShotEditInput>, ctx: EditContext): EditPlan {
  const shot = shotOrThrow(ctx.work.project, input.shot);
  const ids = idsOf(ctx);
  const b = draftBuilder(ctx);
  const push = (ops: Array<ShotOp | undefined>) => b.push({ res: "shot", shot: shot.id, ops: ops.filter((o): o is ShotOp => !!o) });
  const current = () => shotDocOf(b.work, shot.id)!;
  const project = () => b.work.project;

  for (const edit of input.edits as ShotEditAction[]) {
    const doc = current();
    switch (edit.action) {
      case "set_line": {
        const { beat } = lineOrThrow(doc, edit.line);
        const target = { kind: "line" as const, beat: beat.id, line: edit.line };
        if (edit.text === undefined && edit.speaker === undefined) throw new ToolInputError("set_line 要给 text 或 speaker。");
        if (edit.speaker !== undefined) push([setOp(doc, target, "speaker", speakerOrThrow(project(), edit.speaker))]);
        if (edit.text !== undefined) push([setOp(current(), target, "text", edit.text)]);
        break;
      }
      case "add_line": {
        const beat = beatOrThrow(doc, edit.beat);
        if (edit.after) lineOrThrow({ ...doc, beats: [beat] }, edit.after);
        const item = { id: ids.content("line"), speaker: speakerOrThrow(project(), edit.speaker), text: edit.text };
        push([insertOp(doc, { kind: "lines", beat: beat.id }, item, edit.after === undefined ? undefined : edit.after)]);
        break;
      }
      case "remove_line": {
        const { beat } = lineOrThrow(doc, edit.line);
        push([deleteOp(doc, { kind: "lines", beat: beat.id }, edit.line)]);
        break;
      }
      case "move_line": {
        const { beat } = lineOrThrow(doc, edit.line);
        if (edit.after && !beat.dialogue.some((l) => l.id === edit.after)) throw new ToolInputError(`台词「${edit.after}」不在同一拍里;跨拍挪台词请先删再加。`);
        push([moveOp(doc, { kind: "lines", beat: beat.id }, edit.line, edit.after)]);
        break;
      }
      case "set_beat": {
        const beat = beatOrThrow(doc, edit.beat);
        const target = { kind: "beat" as const, beat: beat.id };
        const fields = ["description", "sfx", "lighting", "videoprompt", ...LOOK_KEYS] as const;
        if (fields.every((f) => edit[f] === undefined)) throw new ToolInputError(`set_beat 要给 ${fields.join("、")} 里的至少一项。`);
        for (const field of ["description", "sfx", "lighting"] as const) {
          if (edit[field] !== undefined) push([setOp(current(), target, field, edit[field])]);
        }
        for (const op of lookOps(current(), beat.id, edit)) push([op]);
        if (edit.videoprompt !== undefined) {
          const text = edit.videoprompt.trim();
          const now = current().beats.find((x) => x.id === beat.id)?.videoprompt;
          if (!text) push([setOp(current(), target, "videoprompt", undefined)]);
          else if (!(now?.src === "mine" && now.text === text)) push([setOp(current(), target, "videoprompt", { src: "mine", text, writtenAt: ids.now() })]);
        }
        break;
      }
      case "add_beat": {
        const after = edit.after === undefined ? undefined : edit.after === null ? null : beatOrThrow(doc, edit.after).id;
        const item = {
          id: ids.content("beat"),
          description: edit.description,
          dialogue: (edit.lines ?? []).map((l) => ({ id: ids.content("line"), speaker: speakerOrThrow(project(), l.speaker), text: l.text })),
        };
        push([insertOp(doc, { kind: "beats" }, item, after)]);
        break;
      }
      case "remove_beat": {
        const beat = beatOrThrow(doc, edit.beat);
        if (doc.beats.length <= 1) throw new ToolInputError("一镜至少要留一拍,不能把最后一拍删掉。");
        const anchored = doc.choices.find((c) => c.anchorBeat === beat.id);
        if (anchored) throw new ToolInputError(`这一拍后面接着选择卡「${anchored.id}」;先用 remove_choice 删掉它,或用 set_choice 把它挪到别的拍,再删这一拍。`);
        push(removeBeatOps(doc, beat.id));
        break;
      }
      case "move_beat": {
        const beat = beatOrThrow(doc, edit.beat);
        const after = edit.after === null ? null : beatOrThrow(doc, edit.after).id;
        push([moveOp(doc, { kind: "beats" }, beat.id, after)]);
        break;
      }
      case "set_shot": {
        if (edit.title === undefined && edit.intent === undefined && edit.summary === undefined && edit.chapter === undefined && edit.effects === undefined && edit.bgm === undefined) {
          throw new ToolInputError("set_shot 要给 title、intent、summary、chapter、effects 或 bgm。");
        }
        const target = { kind: "shot" as const };
        if (edit.title !== undefined) push([setOp(current(), target, "title", edit.title.trim() || undefined)]);
        if (edit.intent !== undefined) push([setOp(current(), target, "intent", edit.intent)]);
        if (edit.summary !== undefined) push([setOp(current(), target, "summary", edit.summary.trim() || undefined)]);
        if (edit.chapter !== undefined) push([setOp(current(), target, "chapter", edit.chapter.trim() ? chapterOrThrow(project(), edit.chapter).id : undefined)]);
        if (edit.effects !== undefined) push([setOp(current(), target, "effects", effectsOrThrow(project(), edit.effects))]);
        if (edit.bgm !== undefined) push([bgmOp(b.work, current(), edit.bgm)]);
        break;
      }
      case "set_ending": {
        const target = { kind: "shot" as const };
        if (edit.tone === undefined && edit.hint === undefined && edit.hintShot === undefined && edit.recap === undefined && edit.echoes === undefined) {
          throw new ToolInputError("set_ending 要给 tone、hint、hintShot、recap 或 echoes。");
        }
        if (edit.tone !== undefined) push([setOp(current(), target, "ending.tone", edit.tone ?? undefined)]);
        if (edit.hint !== undefined) push([setOp(current(), target, "ending.hint", edit.hint.trim() || undefined)]);
        if (edit.hintShot !== undefined) push([setOp(current(), target, "ending.hintShot", edit.hintShot ? shotOrThrow(project(), edit.hintShot).id : undefined)]);
        if (edit.recap !== undefined) push([setOp(current(), target, "ending.recap", edit.recap ? undefined : false)]);
        if (edit.echoes !== undefined) {
          const echoes = edit.echoes.map((e) => ({ speaker: characterOrThrow(project(), e.speaker).id, text: e.text }));
          push([setOp(current(), target, "echoes", echoes.length ? echoes : undefined)]);
        }
        break;
      }
      case "add_choice": {
        const beat = beatOrThrow(doc, edit.beat);
        const taken = doc.choices.find((c) => c.anchorBeat === beat.id);
        if (taken) throw new ToolInputError(`这一拍已经接了选择卡「${taken.id}」(一拍只能接一张);改它用 add_option、set_option。`);
        const item = {
          id: ids.id("choice"),
          anchorBeat: beat.id,
          narration: edit.narration ?? "",
          options: edit.options.map((o) => optionItem(project(), doc, o, ids.id("opt"))),
        };
        push([insertOp(doc, { kind: "choices" }, item)]);
        break;
      }
      case "remove_choice": {
        choiceOrThrow(doc, edit.choice);
        push([deleteOp(doc, { kind: "choices" }, edit.choice)]);
        break;
      }
      case "set_choice": {
        choiceOrThrow(doc, edit.choice);
        if (edit.narration === undefined && edit.beat === undefined) throw new ToolInputError("set_choice 要给 narration 或 beat。");
        const target = { kind: "choice" as const, choice: edit.choice };
        if (edit.narration !== undefined) push([setOp(current(), target, "narration", edit.narration)]);
        if (edit.beat !== undefined) push([setOp(current(), target, "anchorBeat", beatOrThrow(current(), edit.beat).id)]);
        break;
      }
      case "add_option": {
        const card = choiceOrThrow(doc, edit.choice);
        if (card.options.length >= 4) throw new ToolInputError("一张选择卡最多 4 个选项。");
        if (edit.after && !card.options.some((o) => o.id === edit.after)) throw new ToolInputError(`选择卡「${edit.choice}」里没有选项「${edit.after}」。`);
        push([insertOp(doc, { kind: "options", choice: card.id }, optionItem(project(), doc, edit.option, ids.id("opt")), edit.after === undefined ? undefined : edit.after)]);
        break;
      }
      case "remove_option": {
        const card = choiceOrThrow(doc, edit.choice);
        if (!card.options.some((o) => o.id === edit.option)) throw new ToolInputError(`选择卡「${edit.choice}」里没有选项「${edit.option}」。现有:${candidates(card.options.map((o) => `${o.label}(${o.id})`))}。`);
        if (card.options.length <= 2) throw new ToolInputError("一张选择卡至少要有 2 个选项;要整张去掉用 remove_choice。");
        push([deleteOp(doc, { kind: "options", choice: card.id }, edit.option)]);
        break;
      }
      case "set_option": {
        const card = choiceOrThrow(doc, edit.choice);
        if (!card.options.some((o) => o.id === edit.option)) throw new ToolInputError(`选择卡「${edit.choice}」里没有选项「${edit.option}」。现有:${candidates(card.options.map((o) => `${o.label}(${o.id})`))}。`);
        const target = { kind: "option" as const, choice: edit.choice, option: edit.option };
        const fields = ["label", "lockedHint", "goto", "effects", "condition", "revisit"] as const;
        if (fields.every((f) => edit[f] === undefined)) throw new ToolInputError("set_option 要给 label、lockedHint、goto、effects、condition 或 revisit。");
        if (edit.label !== undefined) push([setOp(current(), target, "label", edit.label)]);
        if (edit.lockedHint !== undefined) push([setOp(current(), target, "lockedHint", edit.lockedHint.trim() || undefined)]);
        if (edit.goto !== undefined) push([setOp(current(), target, "goto", edit.goto.trim() ? gotoOrThrow(project(), doc, edit.goto) : undefined)]);
        if (edit.effects !== undefined) push([setOp(current(), target, "effects", effectsOrThrow(project(), edit.effects))]);
        if (edit.condition !== undefined) push([setOp(current(), target, "condition", edit.condition ? conditionOrThrow(project(), edit.condition) : undefined)]);
        if (edit.revisit !== undefined) push([setOp(current(), target, "revisit", edit.revisit || undefined)]);
        break;
      }
    }
  }
  return { drafts: b.drafts };
}

// ---------- codex_edit ----------

const CodexEditAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    entity: z.string().min(1).max(100).describe("条目的 id 或名称"),
    name: z.string().min(1).max(100).optional().describe("新名称(只改条目名;台词里的说话人和正文里的名字不会跟着改,要一起改用 text_replace)"),
    profile: z.string().max(20_000).optional().describe("简介(人设、性格、口吻、来历;整段替换)"),
    appearance: z.string().max(2000).optional().describe("外观描述(画面用;整段替换)"),
    facts: z.record(z.string(), z.string().max(400)).optional()
      .describe("结构化设定,键用字段名:人物 = 身份、年龄、性格、经典台词;场景 = 位置、类型、设计关键词。值为空字符串表示清掉这一项"),
  }).strict(),
  z.object({
    action: z.literal("create"),
    type: z.enum(CODEX_TYPES).describe("character 人物、scene 场景、item 道具、custom 其他"),
    name: z.string().min(1).max(100),
    profile: z.string().max(20_000).optional(),
  }).strict(),
  z.object({
    action: z.literal("remove"),
    entity: z.string().min(1).max(100).describe("要删的条目的 id 或名称;台词、选角、变量、正文的 @ 引用里还用着它时不能删"),
  }).strict(),
]);
type CodexEditAction = z.infer<typeof CodexEditAction>;

export const CodexEditInput = z.object({ edits: z.array(CodexEditAction).min(1).max(20) }).strict();

export const codexEditSpec: ToolSpec<z.infer<typeof CodexEditInput>> = {
  name: "codex_edit",
  label: "改设定",
  tier: "stage",
  description:
    "改设定条目(人物、场景、道具):改名称、简介、外观描述和结构化设定(update),新建一个条目(create),或删掉一个没人用的条目(remove)。" +
    "改之前先用 codex_get 读这个条目。删之前先用 work_search 查它还在哪里出现:台词说话人、@ 引用、选角、人物变量还用着它时删不了,要先改掉那些地方。" +
    "修改只进暂存区,这一轮结束后用户确认才写进作品。人物的配音音色用 voice_set 选。不能改定妆照和槽位图。",
  input: CodexEditInput,
};

function factKey(card: EntityCard, key: string): string {
  const fields = ENTITY_FACT_FIELDS[card.type];
  const hit = fields.find((f) => f.key === key || f.label === key.trim());
  if (!hit) throw new ToolInputError(`「${card.name}」这一类条目没有「${key}」这项设定。可以用:${fields.length ? fields.map((f) => f.label).join("、") : "(这一类没有结构化设定,写进简介)"}。`);
  return hit.key;
}

function randomEntityId(): string {
  const bytes = new Uint8Array(4);
  (globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto.getRandomValues(bytes);
  return `ent_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function codexSet(card: EntityCard, field: string, value: string | undefined): CodexOp | undefined {
  const old = readCodexField(card, field);
  if (old === value) return undefined;
  const op: CodexOp = { op: "set", entity: card.id, field };
  if (old !== undefined) op.old = old;
  if (value !== undefined) op.value = value;
  return op;
}

function codexEditPlan(input: z.infer<typeof CodexEditInput>, ctx: EditContext): EditPlan {
  const project = ctx.work.project;
  const drafts: ChangeDraft[] = [];
  const created = new Set<string>();
  for (const edit of input.edits as CodexEditAction[]) {
    if (edit.action === "remove") {
      const card = findEntity(project, edit.entity);
      if (!card) throw new ToolInputError(`没有找到设定条目「${edit.entity}」。现有:${candidates(project.codex.map((c) => `${c.name}(${c.id})`))}。`);
      const uses = speakerUses(project, card);
      if (uses.length) throw new ToolInputError(`「${card.name}」还是 ${candidates(uses, 5)},删了这些台词就没有说话人了;先把说话人改掉(shot_edit 的 set_line)再删。`);
      drafts.push({ res: "codex", ops: [{ op: "remove", entity: card.id, old: cloneJson(card) as unknown as Record<string, unknown> }] });
      continue;
    }
    if (edit.action === "create") {
      const name = edit.name.trim();
      if (name === NARRATOR) throw new ToolInputError("「旁白」是保留的说话人,不能用作条目名。");
      if (project.codex.some((c) => c.name === name) || created.has(name)) throw new ToolInputError(`已经有叫「${name}」的条目了,改它用 update。`);
      const existing = new Set(project.codex.map((c) => c.id));
      let id = (ctx.newEntityId ?? randomEntityId)();
      while (existing.has(id)) id = randomEntityId();
      created.add(name);
      drafts.push({ res: "codex", ops: [{ op: "create", card: { id, type: edit.type, name, profile: edit.profile ?? "" } }] });
      continue;
    }
    const card = findEntity(project, edit.entity);
    if (!card) throw new ToolInputError(`没有找到设定条目「${edit.entity}」。现有:${candidates(project.codex.map((c) => `${c.name}(${c.id})`))}。`);
    const ops: Array<CodexOp | undefined> = [];
    if (edit.name !== undefined) {
      const name = edit.name.trim();
      if (name === NARRATOR) throw new ToolInputError("「旁白」是保留的说话人,不能用作条目名。");
      ops.push(codexSet(card, "name", name));
    }
    if (edit.profile !== undefined) ops.push(codexSet(card, "profile", edit.profile));
    if (edit.appearance !== undefined) ops.push(codexSet(card, "visual.prompt", edit.appearance.trim()));
    for (const [k, v] of Object.entries(edit.facts ?? {})) ops.push(codexSet(card, `text.${factKey(card, k)}`, v.trim() || undefined));
    if (edit.name === undefined && edit.profile === undefined && edit.appearance === undefined && !edit.facts) {
      throw new ToolInputError("update 要给 name、profile、appearance 或 facts 里的至少一项。");
    }
    for (const op of ops) if (op) drafts.push({ res: "codex", ops: [op] });
  }
  return { drafts };
}

// ---------- work_edit_meta ----------

export const WorkEditMetaInput = z.object({
  title: z.string().min(1).max(100).optional().describe("作品标题"),
  synopsis: z.string().max(2000).optional().describe("作品简介;空字符串表示去掉"),
  premise: z.string().max(20_000).optional().describe("世界设定(时代、基调、禁忌;整段替换)"),
  stylePrompt: z.string().max(2000).optional().describe("画风描述"),
  chapters: z.array(z.object({
    chapter: z.string().min(1).max(100).describe("章节 id 或现在的章节名"),
    title: z.string().min(1).max(40).optional(),
    epigraph: z.string().max(120).optional().describe("章节题记;空字符串表示去掉"),
  }).strict()).max(30).optional().describe("改章节名和题记(不能增删章节)"),
  addChapters: z.array(z.object({
    title: z.string().min(1).max(40),
    epigraph: z.string().max(120).optional().describe("章节题记"),
    after: z.string().max(100).nullable().optional().describe("排在哪一章后面(章节 id 或章节名);null 排第一;不填排最后"),
  }).strict()).max(10).optional().describe("加章节;分镜归哪一章用 shot_edit 的 set_shot.chapter 定"),
  removeChapters: z.array(z.string().min(1).max(100)).max(10).optional().describe("删章节(章节 id 或章节名);还有分镜归在这一章时删不了,先把它们改到别的章"),
  addVariables: z.array(z.object({
    key: z.string().min(1).max(64).describe("变量名:小写字母开头,只用字母、数字、下划线(如 trust、met_gu)"),
    entity: z.string().max(100).optional().describe("人物变量写人物名;全局变量不填"),
    type: z.enum(["number", "boolean", "string"]),
    initial: z.union([z.number(), z.boolean(), z.string().max(200)]).describe("初始值,类型要和 type 一致"),
    min: z.number().optional(),
    max: z.number().optional(),
    description: z.string().min(1).max(500).describe("变量说明,以中文名开头,如「信任(顾晚秋):玩家帮她时加一」"),
  }).strict()).max(10).optional().describe("加变量(条件和效果要用新变量时先加)"),
  removeVariables: z.array(z.string().min(1).max(100)).max(10).optional().describe("删变量(变量名或「人物名.变量名」);条件、效果里还用着时删不了"),
  variables: z.array(z.object({
    variable: z.string().min(1).max(100).describe("变量名;人物变量写成「人物名.变量名」"),
    description: z.string().max(500).describe("变量说明(整段替换);空字符串表示去掉。说明常以变量的中文名开头(如「人心所向(全局):」),作者靠它认变量,改写时保留这个名字,除非用户要改名"),
  }).strict()).max(50).optional().describe("改变量的说明(不能改类型和初始值)"),
  genDefaults: GenDefaultsInput.optional().describe("作品的生成默认(第三期):默认视频模型、默认分辨率、写提示词的模型;只给要改的项。「全片换成某个模型」改这里"),
}).strict();

export const workEditMetaSpec: ToolSpec<z.infer<typeof WorkEditMetaInput>> = {
  name: "work_edit_meta",
  label: "改作品信息",
  tier: "stage",
  description:
    "改作品信息:标题、简介、世界设定、画风描述,章节名和题记,变量说明;加删章节(addChapters、removeChapters),加删变量(addVariables、removeVariables);" +
    "作品的生成默认(genDefaults:默认视频模型、默认分辨率、写提示词的模型,能选的模型用 shot_get 带 board 时看)。只给要改的项。" +
    "修改只进暂存区,这一轮结束后用户确认才写进作品。不能改发布、可见性这类设置。",
  input: WorkEditMetaInput,
};

export function projectSet(project: Project, target: ProjectTarget, field: string, value: string | undefined): ProjectOp | undefined {
  const old = readProjectField(projectInfoOf(project), target, field);
  if (old === value) return undefined;
  const op: ProjectOp = { op: "set", target, field };
  if (old !== undefined) op.old = old;
  if (value !== undefined) op.value = value;
  return op;
}

function workEditMetaPlan(input: z.infer<typeof WorkEditMetaInput>, ctx: EditContext): EditPlan {
  const project = ctx.work.project;
  const ops: Array<ProjectOp | undefined> = [];
  const root = { kind: "project" as const };
  if (input.title !== undefined) ops.push(projectSet(project, root, "title", input.title.trim()));
  if (input.synopsis !== undefined) ops.push(projectSet(project, root, "synopsis", input.synopsis.trim() || undefined));
  if (input.premise !== undefined) ops.push(projectSet(project, root, "premise", input.premise));
  if (input.stylePrompt !== undefined) ops.push(projectSet(project, root, "stylePrompt", input.stylePrompt));
  for (const c of input.chapters ?? []) {
    const chapters = project.chapters ?? [];
    const hit = chapters.find((x) => x.id === c.chapter) ?? chapters.find((x) => x.title === c.chapter.trim());
    if (!hit) throw new ToolInputError(`没有找到章节「${c.chapter}」。${chapters.length ? `现有章节:${candidates(chapters.map((x) => `${x.title}(${x.id})`))}` : "这部作品没有分章节"}。`);
    const target = { kind: "chapter" as const, chapter: hit.id };
    if (c.title !== undefined) ops.push(projectSet(project, target, "title", c.title.trim()));
    if (c.epigraph !== undefined) ops.push(projectSet(project, target, "epigraph", c.epigraph.trim() || undefined));
  }
  for (const v of input.variables ?? []) {
    const [a, b] = v.variable.includes(".") ? v.variable.split(".", 2) as [string, string] : [undefined, v.variable];
    const entity = a ? findEntity(project, a)?.id : undefined;
    if (a && !entity) throw new ToolInputError(`变量「${v.variable}」里的「${a}」不在设定里。`);
    const decl = project.variables.find((x) => x.key === b && (x.entity ?? undefined) === entity);
    if (!decl) throw new ToolInputError(`没有变量「${v.variable}」。现有变量:${candidates(project.variables.map((x) => (x.entity ? `${project.codex.find((c) => c.id === x.entity)?.name ?? x.entity}.${x.key}` : x.key)))}。`);
    ops.push(projectSet(project, { kind: "variable", key: decl.key, ...(decl.entity ? { entity: decl.entity } : {}) }, "description", v.description.trim() || undefined));
  }
  const drafts: ChangeDraft[] = ops.filter((o): o is ProjectOp => !!o).map((op) => ({ res: "project", ops: [op] }));
  const b = draftBuilder({ ...ctx, work: ctx.work });
  for (const d of drafts) b.push(d);
  const ids = idsOf(ctx);
  const info = () => projectInfoOf(b.work.project);
  for (const c of input.addChapters ?? []) {
    const chapters = b.work.project.chapters ?? [];
    if (chapters.some((x) => x.title === c.title.trim())) throw new ToolInputError(`已经有叫「${c.title}」的章节了。`);
    const after = c.after === undefined ? (chapters.length ? chapters[chapters.length - 1]!.id : null) : c.after === null ? null : chapterOrThrow(b.work.project, c.after).id;
    const item = { id: ids.id("ch"), title: c.title.trim(), ...(c.epigraph?.trim() ? { epigraph: c.epigraph.trim() } : {}) };
    b.push({ res: "project", ops: [{ op: "insert", list: "chapters", item, after }] });
  }
  for (const ref of input.removeChapters ?? []) {
    const chapter = chapterOrThrow(b.work.project, ref);
    const used = b.work.project.shots.filter((s) => s.chapter === chapter.id);
    if (used.length) throw new ToolInputError(`还有 ${used.length} 个分镜归在「${chapter.title}」(${candidates(used.map((s) => s.title ?? s.id), 8)}),先用 shot_edit 把它们改到别的章再删。`);
    b.push({ res: "project", ops: [{ op: "delete", list: "chapters", old: cloneJson(chapter) as unknown as Record<string, unknown>, after: projectItemAfter(info(), "chapters", chapter.id) }] });
  }
  for (const v of input.addVariables ?? []) {
    if (typeof v.initial !== v.type) throw new ToolInputError(`变量「${v.key}」是 ${v.type},初始值 ${JSON.stringify(v.initial)} 类型不对。`);
    const owner = v.entity?.trim() ? characterOrThrow(b.work.project, v.entity).id : undefined;
    if (b.work.project.variables.some((x) => x.key === v.key && (x.entity ?? undefined) === owner)) throw new ToolInputError(`已经有变量「${v.key}」了,改说明用 variables。`);
    const vars = b.work.project.variables;
    const item = {
      key: v.key, ...(owner ? { entity: owner } : {}), type: v.type, initial: v.initial,
      ...(v.min !== undefined ? { min: v.min } : {}), ...(v.max !== undefined ? { max: v.max } : {}), description: v.description.trim(),
    };
    const last = vars[vars.length - 1];
    b.push({ res: "project", ops: [{ op: "insert", list: "variables", item, after: last ? (last.entity ? `${last.entity}.${last.key}` : last.key) : null }] });
  }
  for (const ref of input.removeVariables ?? []) {
    const decl = variableOrThrow(b.work.project, ref);
    const key = decl.entity ? `${decl.entity}.${decl.key}` : decl.key;
    b.push({ res: "project", ops: [{ op: "delete", list: "variables", old: cloneJson(decl) as unknown as Record<string, unknown>, after: projectItemAfter(info(), "variables", key) }] });
  }
  let note: string | undefined;
  if (input.genDefaults) {
    const gen = genDefaultsOps(b.work, input.genDefaults);
    if (gen.ops.length) b.push({ res: "gen", ops: gen.ops });
    if (gen.notes.length) note = gen.notes.join(";");
  }
  return { drafts: b.drafts, ...(note ? { note } : {}) };
}

// ---------- text_replace ----------

export const TextReplaceInput = z.object({
  find: z.string().min(1).max(200).describe("要找的原文(按字面匹配,区分大小写)"),
  replace: z.string().max(200).describe("换成的文字;空字符串表示删掉这段文字"),
  kinds: z.array(z.enum([...SEARCH_KINDS, "work"] as const)).max(SEARCH_KINDS.length + 1).optional()
    .describe("只在这些地方换:dialogue 台词(含说话人)、narration 旁白、description 拍的情节、choice 选择卡与选项、shot 分镜标题意图简介、codex 设定条目、work 作品标题简介世界设定、章节名和选路页上的文字;不填 = 全部"),
  shots: z.array(z.string().min(1).max(100)).max(50).optional().describe("只在这些分镜里换(id 或标题);不填 = 全部分镜"),
  maxHits: z.number().int().min(1).max(300).default(100).describe("命中超过这个数就不换,请缩小范围"),
}).strict();

export const textReplaceSpec: ToolSpec<z.infer<typeof TextReplaceInput>> = {
  name: "text_replace",
  label: "查找替换",
  tier: "stage",
  description:
    "在整部作品里查找替换一段文字,例如人物改名:台词、旁白、说话人、拍的情节、选择卡、分镜标题意图简介、设定条目、作品信息都会换到。" +
    "说话人只在整个名字完全相同时才换。结果列出每一处改动,全部进暂存区,用户在卡片上确认后才写进作品。" +
    "只想先看看有哪些地方,用 work_search。",
  input: TextReplaceInput,
};

function textReplacePlan(input: z.infer<typeof TextReplaceInput>, ctx: EditContext): EditPlan {
  const { project } = ctx.work;
  const kinds = new Set<SearchKind | "work">(input.kinds?.length ? input.kinds : [...SEARCH_KINDS, "work"]);
  const swap = (s: string | undefined): string | undefined => (s && s.includes(input.find) ? s.split(input.find).join(input.replace) : undefined);
  if (input.find === input.replace) throw new ToolInputError("find 和 replace 一样,不用换。");
  const scope = input.shots?.length ? input.shots.map((r) => shotOrThrow(project, r)) : project.shots;
  const drafts: ChangeDraft[] = [];
  const blanks: string[] = [];
  for (const shot of scope) {
    const doc = shotDocOf(ctx.work, shot.id)!;
    const ops: ShotOp[] = [];
    const add = (target: Parameters<typeof setOp>[1], field: string, value: string | undefined, where: string, required = false) => {
      if (value === undefined) return;
      if (required && !value.trim()) { blanks.push(where); return; }
      const op = setOp(doc, target, field, value || undefined);
      if (op) ops.push(op);
    };
    if (kinds.has("shot")) {
      add({ kind: "shot" }, "title", swap(shot.title), `「${shot.title}」的标题`);
      add({ kind: "shot" }, "intent", swap(shot.intent), "导演意图");
      add({ kind: "shot" }, "summary", swap(shot.summary), "简介");
    }
    shot.beats.forEach((beat) => {
      if (kinds.has("description")) add({ kind: "beat", beat: beat.id }, "description", swap(beat.description), "情节");
      for (const line of beat.dialogue) {
        const narration = line.speaker === NARRATOR;
        if (!kinds.has(narration ? "narration" : "dialogue")) continue;
        const target = { kind: "line" as const, beat: beat.id, line: line.id };
        add(target, "text", swap(line.text), `「${shot.title ?? shot.id}」里的一句台词`, true);
        if (!narration && line.speaker === input.find && input.replace.trim()) add(target, "speaker", input.replace.trim(), "说话人");
      }
    });
    if (kinds.has("choice")) {
      for (const card of shot.choices) {
        add({ kind: "choice", choice: card.id }, "narration", swap(card.narration), "选择卡叙述");
        for (const o of card.options) add({ kind: "option", choice: card.id, option: o.id }, "label", swap(o.label), `选项「${o.label}」`, true);
      }
    }
    for (const op of ops) drafts.push({ res: "shot", shot: shot.id, ops: [op] });
  }
  if (!input.shots?.length && kinds.has("codex")) {
    for (const card of project.codex) {
      const name = swap(card.name);
      if (name !== undefined) {
        if (!name.trim()) blanks.push(`条目「${card.name}」的名称`);
        else { const op = codexSet(card, "name", name.trim()); if (op) drafts.push({ res: "codex", ops: [op] }); }
      }
      for (const field of ["profile", "visual.prompt", ...Object.keys(card.text ?? {}).map((k) => `text.${k}`)]) {
        const old = readCodexField(card, field);
        const next = typeof old === "string" ? swap(old) : undefined;
        if (next === undefined) continue;
        if (field.startsWith("text.") && !ENTITY_FACT_FIELDS[card.type].some((f) => `text.${f.key}` === field)) continue;
        const op = codexSet(card, field, field.startsWith("text.") ? next.trim() || undefined : next);
        if (op) drafts.push({ res: "codex", ops: [op] });
      }
    }
  }
  if (!input.shots?.length && kinds.has("work")) {
    const root = { kind: "project" as const };
    const title = swap(project.meta.title);
    if (title !== undefined) {
      if (!title.trim()) blanks.push("作品标题");
      else { const op = projectSet(project, root, "title", title.trim()); if (op) drafts.push({ res: "project", ops: [op] }); }
    }
    for (const field of ["synopsis", "premise", "stylePrompt"] as const) {
      const old = field === "synopsis" ? project.meta.synopsis : field === "premise" ? project.premise : project.style.prompt;
      const next = swap(old);
      if (next === undefined) continue;
      const op = projectSet(project, root, field, field === "synopsis" ? next.trim() || undefined : next);
      if (op) drafts.push({ res: "project", ops: [op] });
    }
    for (const c of project.chapters ?? []) {
      const next = swap(c.title);
      if (next === undefined) continue;
      if (!next.trim()) { blanks.push(`章节「${c.title}」`); continue; }
      const op = projectSet(project, { kind: "chapter", chapter: c.id }, "title", next.trim());
      if (op) drafts.push({ res: "project", ops: [op] });
    }
    for (const l of project.storylines) {
      const pageTitle = swap(l.route?.title);
      if (pageTitle !== undefined) drafts.push({ res: "route", line: l.id, ops: [{ op: "route-set", field: "title", old: l.route!.title, ...(pageTitle.trim() ? { value: pageTitle } : {}) }] });
      for (const s of l.route?.stops ?? []) for (const field of ["teaser", "lockedHint"] as const) {
        const next = swap(s[field]);
        if (next !== undefined) drafts.push({ res: "route", line: l.id, ops: [{ op: "stop-set", chapter: s.chapter, field, old: s[field], ...(next.trim() ? { value: next } : {}) }] });
      }
    }
  }
  if (blanks.length) throw new ToolInputError(`换完以后这些地方会变成空的,不能这样换:${candidates(blanks, 5)}。请换一个 find,或者用 shot_edit 单独处理。`);
  if (drafts.length === 0) throw new ToolInputError(`没有找到「${input.find}」。可以先用 work_search 确认原文的写法。`);
  if (drafts.length > input.maxHits) throw new ToolInputError(`「${input.find}」命中 ${drafts.length} 处,超过上限 ${input.maxHits};请用 kinds 或 shots 缩小范围,或者确认后调大 maxHits。`);
  return { drafts, note: `「${input.find}」→「${input.replace}」共 ${drafts.length} 处` };
}

// ---------- ask_user ----------

export const AskUserInput = z.object({
  question: z.string().min(1).max(300).describe("要问用户的问题,一句话"),
  options: z.array(z.string().min(1).max(60)).min(2).max(4).describe("两到四个选项,每个是用户可以直接点的一句回答"),
}).strict();

export const askUserSpec: ToolSpec<z.infer<typeof AskUserInput>> = {
  name: "ask_user",
  label: "问你",
  tier: "interactive",
  description:
    "向用户提一个带选项的问题,这一轮到此暂停,等用户点选项或直接打字回答后再继续。" +
    "只在缺了关键信息、几种做法差别很大、又不能从作品里判断时用;能自己判断的不要问,问之前已经暂存的修改会照常出卡片。",
  input: AskUserInput,
};

export function askUserOutput(input: z.infer<typeof AskUserInput>): ToolOutput {
  return {
    text: "已把问题和选项交给用户,这一轮到此结束,等用户回答。",
    summary: `问你:${input.question}`,
    details: { question: input.question, options: input.options },
  };
}

// ---------- 注册表与执行 ----------

export const EDIT_TOOLS: EditTool[] = [
  { spec: shotEditSpec, plan: shotEditPlan } as EditTool,
  { spec: codexEditSpec, plan: codexEditPlan } as EditTool,
  { spec: workEditMetaSpec, plan: workEditMetaPlan } as EditTool,
  { spec: textReplaceSpec, plan: textReplacePlan } as EditTool,
];

function issueKeys(project: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of [...validateProject(project), ...projectWarnings(project)]) out.set(`${i.at}\n${i.message}`, `${i.at}:${i.message}`);
  for (const gap of routeGaps(project)) out.set(`route\n${gap}`, `章节路线:${gap}`);
  return out;
}

/** 这批改动新带出来的校验问题(改后的作品里有、改前没有的),卡片上列出来,不拦应用 */
export function changesetIssues(base: Project, work: Project): string[] {
  const before = issueKeys(base);
  return [...issueKeys(work)].filter(([k]) => !before.has(k)).map(([, v]) => v);
}

export interface EditState {
  /** 这一轮开始时的作品(卡片上的「原」按它取名字) */
  base: WorkCopy;
  work: WorkCopy;
  staged: StagedChange[];
}

/** 一次改了很多处时,结果里最多列这么多行(全部都在卡片上),不占模型的上下文 */
const STAGED_LINES_MAX = 60;

/**
 * 执行一个暂存类工具:拼操作 → 在工作副本上试跑并并进改动集 → 校验 → 给模型的结果。
 * 有一处跑不通就整个调用都不暂存(工作副本不变),错误写明是哪一处、怎么改。
 */
export function runEdit(tool: EditTool, input: unknown, state: EditState, ids: Omit<EditContext, "work"> = {}): { output: ToolOutput; state: EditState } {
  const plan = tool.plan(input, { work: state.work, ...ids });
  if (plan.drafts.length === 0) {
    return { output: { text: "要改的内容和现在一样,没有暂存任何修改。", summary: "没有需要改的地方" }, state };
  }
  const before = issueKeys(state.work.project);
  const r = stageChanges(state.work, state.staged, plan.drafts, changeIdAllocator(state.staged));
  if (r.failures.length) {
    const f = r.failures[0]!.outcome;
    const why = f.status === "rejected" ? f.message : "和现在的内容对不上";
    throw new ToolInputError(`这次修改没有暂存:${why}。请重新读相关内容后再改。`);
  }
  const next: EditState = { base: state.base, work: r.work, staged: r.staged };
  const after = issueKeys(r.work.project);
  const fresh = [...after].filter(([k]) => !before.has(k)).map(([, v]) => v);
  const views = describeChanges(state.base, r.work, r.staged);
  const touched = new Set(r.staged.filter((c) => !state.staged.some((s) => s.id === c.id && JSON.stringify(s) === JSON.stringify(c))).map((c) => c.id));
  const lines = views.filter((v) => touched.has(v.id)).map(changeLine);
  const out = {
    staged: lines.slice(0, STAGED_LINES_MAX),
    ...(lines.length > STAGED_LINES_MAX ? { stagedMore: `还有 ${lines.length - STAGED_LINES_MAX} 处同样暂存了,没有列在这里,卡片上都有` } : {}),
    totalPending: r.staged.length,
    ...(plan.note ? { note: plan.note } : {}),
    ...(fresh.length ? { newIssues: fresh.slice(0, 8), hint: "这些问题是这次修改带出来的,能改就接着改掉;改不掉的会列在卡片上由用户决定" } : {}),
    reminder: "修改已暂存,还没有写进作品;这一轮结束后用户在改动卡片上确认应用。",
  };
  const count = r.applied;
  return {
    output: {
      text: json(out),
      summary: `${tool.spec.label}:暂存了 ${count} 处修改${fresh.length ? `,带出 ${fresh.length} 个新问题` : ""}`,
      details: { staged: count, pending: r.staged.length, issues: fresh.length },
    },
    state: next,
  };
}
