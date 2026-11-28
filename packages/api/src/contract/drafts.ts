import { z } from "zod";
import { Condition, ENDING_TONE_VALUES } from "@actiwave/dsl";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 图鉴与结局文字的 AI 起草(ADR-063 C4)。
 * - 同步返回草稿,不写库:作者在面板里预览,点「采用」填进表单,再用原来的保存按钮保存。
 * - 上下文由服务端组装(设定、剧情片段、路径分析),长度在服务端截断,关键选择只在候选里取。
 */

/** 草稿各字段的长度上限(与 EntityPlayer、ShotEnding、图鉴名称、章节结算的上限一致) */
export const DRAFT_LIMITS = { title: 20, intro: 40, bio: 600, label: 8, hint: 60, echo: 120, event: 60 } as const;
/** 结算起草最多给几条评语(存储上限 12,起草留余地给作者增删) */
export const RECAP_DRAFT_QUOTES = 6;

const CurrentText = (max: number) => z.string().max(max).optional();

export const CodexEntryDraftRequestSchema = z.object({
  /** 实体 slug */
  slug: z.string().min(1).max(64),
  /** 表单里还没保存的文字:模型在它的基础上改写,空的项从头写 */
  current: z
    .object({
      title: CurrentText(DRAFT_LIMITS.title),
      intro: CurrentText(DRAFT_LIMITS.intro),
      bio: CurrentText(DRAFT_LIMITS.bio),
    })
    .optional(),
});
export type CodexEntryDraftRequest = z.input<typeof CodexEntryDraftRequestSchema>;

export const CodexEntryDraftSchema = z.object({
  /** 人物的头衔,或其他类型的类别(如「信物」);可为空串 */
  title: z.string(),
  intro: z.string(),
  bio: z.string(),
  /** 参考了几处剧情片段(0 = 只按设定写) */
  snippets: z.number().int().nonnegative(),
});
export type CodexEntryDraft = z.infer<typeof CodexEntryDraftSchema>;

export const CodexLabelsDraftRequestSchema = z.object({
  /** 作者想要的感觉(可空) */
  feeling: z.string().trim().max(100).optional(),
});
export type CodexLabelsDraftRequest = z.input<typeof CodexLabelsDraftRequestSchema>;

const LabelSet = z.object({
  title: z.string().optional(),
  character: z.string().optional(),
  item: z.string().optional(),
  scene: z.string().optional(),
  custom: z.string().optional(),
});

export const CodexLabelsDraftSchema = z.object({
  /** 至多三套,每项已截断到 8 字;空项表示用默认名 */
  sets: z.array(LabelSet),
});
export type CodexLabelsDraft = z.infer<typeof CodexLabelsDraftSchema>;

export const EndingHintDraftRequestSchema = z.object({
  /** 结局分镜 slug */
  shot: z.string().min(1).max(64),
  /** 只看这条剧情流里的选法(结局页面板所在的剧情流);缺省看全部 */
  storyline: z.string().min(1).max(64).optional(),
});
export type EndingHintDraftRequest = z.input<typeof EndingHintDraftRequestSchema>;

export const EndingHintDraftSchema = z.object({
  hint: z.string(),
  /** 推荐的关键选择所在分镜;只会是候选之一,没有合适的为 null */
  hintShot: z.string().nullable(),
  tone: z.enum(ENDING_TONE_VALUES).nullable(),
  /** 路径分析给出的关键选择候选数(0 = 没有走到这个结局的选法,只写提示) */
  candidates: z.number().int().nonnegative(),
});
export type EndingHintDraft = z.infer<typeof EndingHintDraftSchema>;

export const EchoesDraftRequestSchema = z.object({
  /** 结局分镜 slug */
  shot: z.string().min(1).max(64),
  /** 结局所在的剧情流(取这条线的主角与剧情片段);缺省主线 */
  storyline: z.string().min(1).max(64).optional(),
});
export type EchoesDraftRequest = z.input<typeof EchoesDraftRequestSchema>;

export const EchoesDraftSchema = z.object({
  /** 1～3 条;说话人只会是设定集里的人物(slug),台词已截断到 120 字 */
  echoes: z.array(z.object({ speaker: z.string(), text: z.string() })),
  /** 参考了几处剧情片段(0 = 只按结局与人物设定写) */
  snippets: z.number().int().nonnegative(),
});
export type EchoesDraft = z.infer<typeof EchoesDraftSchema>;

export const RecapDraftRequestSchema = z.object({
  /** 章节 id(须已保存) */
  chapter: z.string().min(1).max(64),
});
export type RecapDraftRequest = z.input<typeof RecapDraftRequestSchema>;

export const RecapDraftSchema = z.object({
  /** 完成事件,已截断到 60 字 */
  event: z.string(),
  /** 至多 6 条;说话人只会是候选人物(slug),台词已截断到 120 字;条件只引用已声明的变量、类型相符 */
  quotes: z.array(z.object({ speaker: z.string(), text: z.string(), condition: Condition.optional() })),
  /** 本章参考了几幕 */
  scenes: z.number().int().nonnegative(),
  /** 模型给了、但说话人或条件不合格被丢掉的评语条数 */
  dropped: z.number().int().nonnegative(),
});
export type RecapDraft = z.infer<typeof RecapDraftSchema>;

const DRAFT_ERRORS = {
  404: "作品或条目不存在(或不属于你)",
  429: "预算或并发已达上限",
  502: "模型没有给出可用的草稿",
  503: "AI 起草暂未开放(管理员尚未配置模型)",
} as const;

export const codexEntryDraftEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/codex-entry",
  summary: "AI 起草图鉴资料(头衔、一句介绍、小传)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: CodexEntryDraftRequestSchema,
  response: CodexEntryDraftSchema,
  successStatus: 200,
  extraErrors: DRAFT_ERRORS,
});

export const codexLabelsDraftEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/codex-labels",
  summary: "AI 起草三套图鉴名称",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: CodexLabelsDraftRequestSchema,
  response: CodexLabelsDraftSchema,
  successStatus: 200,
  extraErrors: DRAFT_ERRORS,
});

export const endingHintDraftEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/ending-hint",
  summary: "AI 起草结局提示并推荐关键选择",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: EndingHintDraftRequestSchema,
  response: EndingHintDraftSchema,
  successStatus: 200,
  extraErrors: DRAFT_ERRORS,
});

export const echoesDraftEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/echoes",
  summary: "AI 起草结局回响(人物自白)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: EchoesDraftRequestSchema,
  response: EchoesDraftSchema,
  successStatus: 200,
  extraErrors: DRAFT_ERRORS,
});

export const recapDraftEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/recap",
  summary: "AI 起草章节结算(完成事件与带条件的人物评语,ADR-064)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: RecapDraftRequestSchema,
  response: RecapDraftSchema,
  successStatus: 200,
  extraErrors: { ...DRAFT_ERRORS, 400: "这一章还没有分镜,或设定集里还没有人物" },
});

export const draftEndpoints: EndpointDef[] = [codexEntryDraftEndpoint, codexLabelsDraftEndpoint, endingHintDraftEndpoint, echoesDraftEndpoint, recapDraftEndpoint];
