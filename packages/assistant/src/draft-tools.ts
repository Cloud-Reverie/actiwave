/**
 * skill_draft(方案「工具清单」,ADR-088):调现有的起草技能出稿,结果和别的暂存类工具一样进改动集,等用户在卡片上应用。
 * 这里只有纯逻辑:认目标(resolveDraft)、把技能给的稿子拼成带旧值的操作并暂存(stageDraft)。调技能、记账在服务端。
 * - 视频提示词按工作副本里的这一版分镜写(可能带着这一轮还没应用的修改),记为 AI 写,来源指纹由服务端在出稿时算好;
 * - 图鉴资料、结局提示、回响、章节结算的技能读的是库里的作品(发布包),所以目标得已经在库里:
 *   这一轮里刚加、还没应用的,先请用户应用改动卡再起草;
 * - 单次调用,金额和一步对话相当,不出确认卡(方案「成本与额度」);视频提示词一次至多 3 拍,更多拍分几次,每次先和用户说好。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { ChapterRecap, type EndingTone, type GenPrompt, type Shot } from "@actiwave/dsl";
import { readProjectField, setOp, type OpTarget, type ProjectOp, type ProjectTarget } from "@actiwave/canvas-model";
import { projectInfoOf, shotDocOf } from "./changeset";
import { BeatRef, beatOrThrow, chapterOrThrow, shotOrThrow, type EditContext } from "./edit-refs";
import { codexSet, draftBuilder, runEdit, type EditPlan, type EditState, type EditTool } from "./edit-tools";
import { candidates, findEntity } from "./read-tools";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";

export const DRAFT_KINDS = ["video_prompt", "codex_entry", "ending_hint", "ending_echoes", "chapter_recap"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
/** 一次至多写几拍的视频提示词 */
export const MAX_DRAFT_BEATS = 3;

export const SkillDraftInput = z.object({
  kind: z.enum(DRAFT_KINDS).describe(
    "起草什么:video_prompt 拍的视频提示词;codex_entry 设定条目的图鉴资料(头衔或类别、一句介绍、小传);" +
    "ending_hint 结局的未达成提示、关键选择和基调;ending_echoes 结局回响(人物各说一句);chapter_recap 章节结算(完成事件和评语)",
  ),
  target: z.string().min(1).max(100).describe("video_prompt、ending_hint、ending_echoes 填分镜 id 或标题;codex_entry 填设定条目 id 或名称;chapter_recap 填章节 id 或章节名"),
  beats: z.array(BeatRef).min(1).max(MAX_DRAFT_BEATS).optional().describe(`video_prompt 写哪几拍(拍 id 或第几拍),一次至多 ${MAX_DRAFT_BEATS} 拍;这一镜不超过 ${MAX_DRAFT_BEATS} 拍时可不填`),
  note: z.string().max(300).optional().describe("video_prompt:用户对写法的要求,原样转述;没有就不填"),
  polish: z.boolean().optional().describe("video_prompt:在现有提示词上润色;不填就重写"),
}).strict();
export type SkillDraftInput = z.infer<typeof SkillDraftInput>;

export const skillDraftSpec: ToolSpec<SkillDraftInput> = {
  name: "skill_draft",
  label: "AI 起草",
  tier: "stage",
  description:
    "用作品现有的起草技能出稿,稿子暂存进改动卡片,用户应用后才写进作品:拍的视频提示词、设定条目的图鉴资料、结局提示、结局回响、章节结算。" +
    "要花点数(和一步对话差不多,不出确认卡,算进这一轮的花费上限)。" +
    `视频提示词不要自己拟,用它写;一次至多 ${MAX_DRAFT_BEATS} 拍,用户要重写更多拍时先说清楚要分几次、会花点数。用户给了提示词原话就用 shot_edit 的 set_beat 原样写入。` +
    "图鉴资料、结局和章节结算的技能读的是已经应用进作品的内容:这一轮刚加、还没应用的分镜、条目或章节,先请用户应用改动卡再起草。",
  input: SkillDraftInput,
};

/** 认好的起草请求:服务端据此调技能 */
export type DraftRequest =
  | { kind: "video_prompt"; label: string; shot: string; beats: string[]; note?: string; polish: boolean }
  | { kind: "codex_entry"; label: string; entity: string; current: { title?: string; intro?: string; bio?: string } }
  | { kind: "ending_hint" | "ending_echoes"; label: string; shot: string; storyline?: string }
  | { kind: "chapter_recap"; label: string; chapter: string };

/** 技能给的稿子(服务端已按各自的上限截好、说话人和条件已筛过) */
export type DraftResult =
  | { kind: "video_prompt"; prompts: Array<{ beat: string; value: GenPrompt }> }
  | { kind: "codex_entry"; title: string; intro: string; bio: string }
  | { kind: "ending_hint"; hint: string; hintShot: string | null; tone: EndingTone | null }
  | { kind: "ending_echoes"; echoes: Array<{ speaker: string; text: string }> }
  | { kind: "chapter_recap"; recap: ChapterRecap };

const shotName = (s: Shot) => s.title ?? s.id;

function notApplied(what: string): never {
  throw new ToolInputError(`${what}是这一轮刚加的,还没应用进作品;这类起草读的是已经应用的内容。请先请用户在改动卡片上应用,再起草。`);
}

/** 认目标:找不到、不在库里、参数不配套时抛 ToolInputError */
export function resolveDraft(input: SkillDraftInput, state: EditState): DraftRequest {
  const work = state.work.project;
  const base = state.base.project;
  if (input.kind !== "video_prompt" && (input.beats || input.note || input.polish !== undefined)) {
    throw new ToolInputError("beats、note、polish 只用于 video_prompt;其他起草不带写法要求,出稿后可以再用 shot_edit、codex_edit 等细改。");
  }
  switch (input.kind) {
    case "video_prompt": {
      const shot = shotOrThrow(work, input.target);
      if (!shot.beats.length) throw new ToolInputError(`分镜「${shotName(shot)}」还没有拍。`);
      if (!input.beats && shot.beats.length > MAX_DRAFT_BEATS) {
        throw new ToolInputError(`分镜「${shotName(shot)}」有 ${shot.beats.length} 拍,一次至多写 ${MAX_DRAFT_BEATS} 拍:用 beats 指定(拍 id 或第几拍)。拍 id:${candidates(shot.beats.map((b, i) => `${i + 1}=${b.id}`))}。`);
      }
      const beats = [...new Set((input.beats ?? shot.beats.map((b) => b.id)).map((r) => beatOrThrow(shot, r).id))];
      const note = input.note?.trim();
      if (input.polish && beats.some((id) => !shot.beats.find((b) => b.id === id)?.videoprompt)) {
        throw new ToolInputError("polish 是在现有提示词上润色,但有的拍还没有提示词(跟随剧本);去掉 polish 就是重写。");
      }
      return { kind: "video_prompt", label: `分镜「${shotName(shot)}」${beats.length} 拍的视频提示词`, shot: shot.id, beats, ...(note ? { note } : {}), polish: !!input.polish };
    }
    case "codex_entry": {
      const card = findEntity(work, input.target);
      if (!card) throw new ToolInputError(`没有找到设定条目「${input.target}」。现有:${candidates(work.codex.map((c) => `${c.name}(${c.id})`))}。`);
      if (!base.codex.some((c) => c.id === card.id)) notApplied(`条目「${card.name}」`);
      const p = card.player ?? {};
      return {
        kind: "codex_entry", label: `「${card.name}」的图鉴资料`, entity: card.id,
        current: { ...(p.title ? { title: p.title } : {}), ...(p.intro ? { intro: p.intro } : {}), ...(p.bio ? { bio: p.bio } : {}) },
      };
    }
    case "ending_hint":
    case "ending_echoes": {
      const shot = shotOrThrow(work, input.target);
      if (!base.shots.some((s) => s.id === shot.id)) notApplied(`分镜「${shotName(shot)}」`);
      const lines = base.storylines.filter((l) => l.graph.nodes.some((n) => n.kind === "ending" && n.shot === shot.id));
      if (!lines.length) throw new ToolInputError(`分镜「${shotName(shot)}」在作品里还不是结局(剧情图上没有作为结局的节点)。`);
      const what = input.kind === "ending_hint" ? "结局提示" : "结局回响";
      return { kind: input.kind, label: `结局「${shotName(shot)}」的${what}`, shot: shot.id, ...(lines.length === 1 ? { storyline: lines[0]!.id } : {}) };
    }
    case "chapter_recap": {
      const chapter = chapterOrThrow(work, input.target);
      if (!(base.chapters ?? []).some((c) => c.id === chapter.id)) notApplied(`章节「${chapter.title}」`);
      return { kind: "chapter_recap", label: `章节「${chapter.title}」的结算`, chapter: chapter.id };
    }
  }
}

interface DraftStage {
  request: DraftRequest;
  result: DraftResult;
}

function recapOp(ctx: EditContext, chapter: string, value: ChapterRecap): ProjectOp {
  const target: ProjectTarget = { kind: "chapter", chapter };
  const old = readProjectField(projectInfoOf(ctx.work.project), target, "recap");
  return { op: "set", target, field: "recap", ...(old === undefined ? {} : { old }), value };
}

function draftPlan(input: DraftStage, ctx: EditContext): EditPlan {
  const { request, result } = input;
  const b = draftBuilder(ctx);
  if (result.kind !== request.kind) throw new ToolInputError("起草结果和请求对不上。");
  /** 在上一个修改之后的这一镜上拼一个 set;和现在一样的跳过 */
  const setShot = (shot: string, target: OpTarget, field: string, value: unknown) => {
    const doc = shotDocOf(b.work, shot);
    if (!doc) throw new ToolInputError("这一镜已经不在了。");
    const op = setOp(doc, target, field, value);
    if (op) b.push({ res: "shot", shot, ops: [op] });
  };
  switch (result.kind) {
    case "video_prompt": {
      const shot = (request as Extract<DraftRequest, { kind: "video_prompt" }>).shot;
      for (const p of result.prompts) setShot(shot, { kind: "beat", beat: p.beat }, "videoprompt", p.value);
      return { drafts: b.drafts, note: "提示词由技能写成,记为 AI 写;用户应用后,剧本再改会标「剧本已改」。" };
    }
    case "codex_entry": {
      const entity = (request as Extract<DraftRequest, { kind: "codex_entry" }>).entity;
      for (const [field, text] of [["player.title", result.title], ["player.intro", result.intro], ["player.bio", result.bio]] as const) {
        const value = text.trim();
        if (!value) continue; // 技能留空的项保留原样
        const card = b.work.project.codex.find((c) => c.id === entity);
        if (!card) throw new ToolInputError("这个设定条目已经不在了。");
        const op = codexSet(card, field, value);
        if (op) b.push({ res: "codex", ops: [op] });
      }
      return { drafts: b.drafts };
    }
    case "ending_hint": {
      const shot = (request as { shot: string }).shot;
      setShot(shot, { kind: "shot" }, "ending.hint", result.hint);
      if (result.hintShot && b.work.project.shots.some((s) => s.id === result.hintShot)) setShot(shot, { kind: "shot" }, "ending.hintShot", result.hintShot);
      if (result.tone) setShot(shot, { kind: "shot" }, "ending.tone", result.tone);
      return { drafts: b.drafts };
    }
    case "ending_echoes": {
      const shot = (request as { shot: string }).shot;
      if (!result.echoes.length) throw new ToolInputError("技能没有给出可用的回响(说话人得是设定里的人物)。");
      setShot(shot, { kind: "shot" }, "echoes", result.echoes);
      return { drafts: b.drafts };
    }
    case "chapter_recap": {
      const chapter = (request as Extract<DraftRequest, { kind: "chapter_recap" }>).chapter;
      const parsed = ChapterRecap.safeParse(result.recap);
      if (!parsed.success) throw new ToolInputError("技能给的结算不完整(要有完成事件和至少一句评语)。");
      b.push({ res: "project", ops: [recapOp({ work: b.work }, chapter, parsed.data)] });
      return { drafts: b.drafts };
    }
  }
}

const draftTool = { spec: { ...skillDraftSpec, input: z.custom<DraftStage>() }, plan: draftPlan } as EditTool;

/** 把稿子暂存进改动集:结果给模型的文字、摘要和细节同别的暂存类工具 */
export function stageDraft(request: DraftRequest, result: DraftResult, state: EditState, ids: Omit<EditContext, "work"> = {}): { output: ToolOutput; state: EditState } {
  const r = runEdit(draftTool, { request, result } satisfies DraftStage, state, ids);
  return { ...r, output: { ...r.output, summary: r.output.summary.replace(/^AI 起草:/, `AI 起草${request.label}:`) } };
}
