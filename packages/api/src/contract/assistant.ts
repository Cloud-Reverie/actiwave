/**
 * AI 小秘书契约(ADR-086 第零期只读问答;ADR-087 第一期改稿:改动集、应用、撤销、提问)。
 * 创作端 /api/creator/assistant/*:状态与偏好、对话(线程)、每一轮的运行、实时事件(SSE,带序号可续传)、停止、改动集。
 * 后台 /api/admin/assistant/settings:全局设置(总开关与各项限额,缺项按默认值);/api/admin/assistant/runs:审计(ADR-090)。
 * 一轮不绑在连接上:发起只是建一条运行记录;事件流断了凭最后收到的序号重连,缺的补发;每条消息都落库。
 */
import { z } from "zod";
// 只取类型(P-94)
import type { NodeKind } from "@actiwave/canvas-model";
import { ASSISTANT_MODE_VALUES, ASSISTANT_RUN_STATUS_VALUES, ASSISTANT_THREAD_STATUS_VALUES } from "@actiwave/db/enums";
import {
  ActionProposalSchema, ACTION_KINDS, AssistantMemoSchema, OWN_TURN_LIMIT_MAX_MPT, OWN_TURN_LIMIT_MIN_MPT, AVATAR_COLORS, CustomPersonaFields, CustomPersonaInputSchema, MEDIA_KINDS, MediaAnswersSchema, AssistantSettingsPatchSchema, AssistantSettingsSchema, PERSONA_IDS, TEMPER_IDS, TRAIT_IDS, TraitsSchema, withTemperRule,
} from "@actiwave/assistant/contract";
import { defineEndpoint } from "./common";
import { LedgerEntrySchema } from "./usage";

export { AssistantSettingsSchema, AssistantSettingsPatchSchema, PERSONAS, PERSONA_IDS, DEFAULT_PERSONA, type AssistantSettings, type AssistantSettingsPatch, type Persona, type PersonaId } from "@actiwave/assistant/contract";
/** 小秘书区 · 人设页:性格词、做事侧重、头像颜色和自定义人设的校验,网页和服务端用同一份 */
export {
  AVATAR_COLORS, AVATAR_COLOR_CSS, BASELINE_RULES, CUSTOM_NAME_MAX, CUSTOM_TEMPER_MAX, CUSTOM_TEXT_MAX, CustomPersonaInputSchema, EXCLUSIVE_TRAITS, MEMO_LINE_MAX, MEMO_MAX_LINES, memoLines,
  PREVIEW_ASK, TEMPER_IDS, TEMPER_MAX, TEMPERS, TRAIT_IDS, TRAIT_MAX, TRAITS, TraitsSchema, temperTagline,
  type AvatarColor, type CustomPersonaInput, type PersonaView, type TemperId, type TraitId,
} from "@actiwave/assistant/contract";

/** 预置人设的 id */
export const AssistantPersonaSchema = z.enum(PERSONA_IDS);
/** 用着的人设:预置人设的 id,或自己的自定义人设的 id */
export const AssistantPersonaRefSchema = z.union([AssistantPersonaSchema, z.uuid()]);
export const AssistantTraitSchema = z.enum(TRAIT_IDS);

/** 界面上显示的一个人设(预置或自定义):名字、头像、一句话简介、示例汇报 */
export const AssistantPersonaViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  latin: z.string().nullable(),
  glyph: z.string(),
  /** 头像底色(CSS 颜色) */
  color: z.string(),
  tagline: z.string(),
  /** 示例汇报;自定义人设没试过「试一句」时为空 */
  sample: z.string(),
  custom: z.boolean(),
});
export const AssistantModeSchema = z.enum(ASSISTANT_MODE_VALUES);
export type AssistantMode = z.infer<typeof AssistantModeSchema>;
export const AssistantRunStatusSchema = z.enum(ASSISTANT_RUN_STATUS_VALUES);
export type AssistantRunStatus = z.infer<typeof AssistantRunStatusSchema>;
export const AssistantThreadStatusSchema = z.enum(ASSISTANT_THREAD_STATUS_VALUES);

/** 还在进行中的状态(界面据此显示「正在回答」和停止按钮) */
export const ASSISTANT_ACTIVE_STATUSES: readonly AssistantRunStatus[] = ["queued", "running", "waiting"];

/** 一轮的用量:没命中缓存的输入、输出、缓存读、缓存写(tokens) */
export const AssistantUsageSchema = z.object({ input: z.number().int(), output: z.number().int(), cacheRead: z.number().int(), cacheWrite: z.number().int() });
export type AssistantUsage = z.infer<typeof AssistantUsageSchema>;

/**
 * 小秘书能不能用:总开关开着、技能「小秘书对话」配了能用的模型。
 * 不能用时 reason 说明原因(给创作者看的话);entry 按它决定入口是否显示。
 */
export const AssistantStatusSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().nullable(),
  /** 用着的人设(自定义人设删了就是默认人设) */
  persona: AssistantPersonaViewSchema,
  /** 做事侧重,按优先级排 */
  traits: z.array(AssistantTraitSchema),
  mode: AssistantModeSchema,
  /** 自己设的每轮点数上限(毫点),代替平台的费用软上限;null = 按平台的 */
  turnLimitMpt: z.number().int().nullable(),
  /**
   * 我的 Codex(接入我的 Codex 第四期,ADR-092):套餐没有这项功能、也从没连过电脑时为 null。
   * problem:用不了的原因(没连电脑、套餐不含、平台暂停);defaultOn:「小秘书默认使用我的 Codex」;
   * model / effort:这台电脑上实际用的 Codex 模型(显示名)和思考强度(交给 Codex 默认时为 null)
   */
  codex: z.object({
    device: z.string().nullable(),
    online: z.boolean(),
    problem: z.string().nullable(),
    defaultOn: z.boolean(),
    model: z.string().nullable(),
    effort: z.string().nullable(),
  }).nullable().optional(),
});
export type AssistantStatus = z.infer<typeof AssistantStatusSchema>;

export const AssistantPrefsPatchSchema = z.object({
  persona: AssistantPersonaRefSchema.optional(),
  traits: TraitsSchema.optional(),
  mode: AssistantModeSchema.optional(),
  /** 每轮点数上限(毫点,1 到 1000 点);null 去掉 */
  turnLimitMpt: z.number().int().min(OWN_TURN_LIMIT_MIN_MPT, "每轮上限至少 1 点").max(OWN_TURN_LIMIT_MAX_MPT, "每轮上限最多 1000 点").nullable().optional(),
});
export type AssistantPrefsPatch = z.input<typeof AssistantPrefsPatchSchema>;

/** 一轮运行 */
export const AssistantRunSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  status: AssistantRunStatusSchema,
  /**
   * 结束原因:completed / max_steps / cost_limit / terminated / length / context_full / repeat_error / cancelled / failed / interrupted;
   * 我的 Codex 没做成时是 local_ 加原因(local_offline、local_lost、local_timeout、local_quota、local_codex、local_disabled…,ADR-092)
   */
  stopReason: z.string().nullable(),
  error: z.string().nullable(),
  steps: z.number().int(),
  modelKey: z.string().nullable(),
  /** 这一轮用的人设:预置人设的 id,或自定义人设的 id */
  persona: z.string(),
  /** 这一轮用的人设叫什么(自定义人设取发起时抄下的那份,之后改名、删掉都不影响) */
  personaName: z.string(),
  /** 本轮花费:点数(千分之一点,对话与生成分开)和成本(人民币毫元) */
  chatMpt: z.number().int(),
  creationMpt: z.number().int(),
  costMilli: z.number().int(),
  usage: AssistantUsageSchema,
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** 动作轮(ADR-088、ADR-089):执行的是哪张确认卡(补翻的语言、媒体生成的种类);普通的一轮对话为 null */
  action: z.object({ kind: z.enum(ACTION_KINDS), callId: z.string(), lang: z.string().nullable(), media: z.enum(MEDIA_KINDS).nullable() }).nullable(),
});
export type AssistantRun = z.infer<typeof AssistantRunSchema>;

/**
 * 确认卡(ADR-088、ADR-089):小秘书想做要花点数的批量动作(批量补翻;批量写视频提示词;出首帧、生成视频、配音、定妆照、图组)时出的卡,
 * 写着数量、预估点数、扣哪个额度池和余额;用户点确认才执行。点数都是千分之一点。
 */
export const AssistantActionProposalSchema = ActionProposalSchema;
export type AssistantActionProposal = z.infer<typeof AssistantActionProposalSchema>;
/** 网页按卡上的回答合计、判断哪张卡还算数,和服务端用同一份 */
export {
  MEDIA_KINDS, mediaAsks, mediaItemGoes, mediaTotals, proposalScope,
  type LocalPlan, type MediaAnswers, type MediaAskKind, type MediaItem, type MediaItemCategory, type MediaKind, type MediaProposal, type PromptsProposal, type TranslateProposal,
} from "@actiwave/assistant/contract";

/** 确认一张卡:媒体生成卡上的回答;route = 选了「改用平台模型」(这次不交给我的 Codex,ADR-092 第四期) */
export const AssistantActionConfirmSchema = z.object({ answers: MediaAnswersSchema.optional(), route: z.enum(["platform"]).optional() }).strict();
export type AssistantActionConfirm = z.infer<typeof AssistantActionConfirmSchema>;

/**
 * 确认卡后来怎样了。declined 用户点了取消;queued / running 确认了、正在做;
 * done 做完(媒体生成:受理完了,生成在后台继续,看 progress);stopped 用户中途停了;failed 出错;interrupted 被服务重启打断。
 * 没有这一条的卡:还在等确认,或者已经过期(之后用户又说了话、又出了一张同样的卡)。
 */
export const AssistantActionStateSchema = z.object({
  callId: z.string(),
  kind: z.enum(ACTION_KINDS),
  /** 补翻的语言;媒体生成为 null */
  lang: z.string().nullable(),
  /** 媒体生成的种类;补翻为 null */
  media: z.enum(MEDIA_KINDS).nullable(),
  status: z.enum(["declined", "queued", "running", "done", "stopped", "failed", "interrupted"]),
  /** 执行它的那一轮;点取消的也有一条(没有执行) */
  runId: z.uuid(),
  /** 补翻:确认时要译的条数、已译、结束时还剩、有提醒的条数;写提示词:要写的拍数、写好的、没写成的;媒体生成:受理的任务数、跳过的项数 */
  total: z.number().int().nullable(),
  done: z.number().int(),
  remaining: z.number().int().nullable(),
  issues: z.number().int(),
  /** 媒体生成受理之后:各任务现在的状态,配音写回了几句、几句因台词改了没写回;受理之前或补翻为 null */
  progress: z.object({
    ready: z.number().int(), failed: z.number().int(), pending: z.number().int(), written: z.number().int(), changed: z.number().int(),
  }).nullable(),
  /** 花了的点数(千分之一点;媒体生成还没结算的按预占的算) */
  spentMpt: z.number().int(),
  error: z.string().nullable(),
  /** 确认时选了「改用平台模型」(卡交给我的 Codex 时才有,ADR-092 第四期) */
  platform: z.boolean().optional(),
});
export type AssistantActionState = z.infer<typeof AssistantActionStateSchema>;

/** 提问卡片:小秘书用 ask_user 问用户的问题和选项(这一轮到此暂停,用户点选项或打字回答) */
export const AssistantAskSchema = z.object({ question: z.string(), options: z.array(z.string()) });
export type AssistantAsk = z.infer<typeof AssistantAskSchema>;

/** 工具调用的一行进度(界面显示「读了哪些内容」) */
export const AssistantToolCallSchema = z.object({
  callId: z.string(),
  name: z.string(),
  /** 给人看的名字 */
  label: z.string(),
  /** 结果的一行摘要;还没结束时为 null */
  summary: z.string().nullable(),
  isError: z.boolean(),
  /** ask_user 的问题和选项(其他工具没有) */
  ask: AssistantAskSchema.nullable().optional(),
  /** 需确认的工具出的确认卡(其他工具没有) */
  action: AssistantActionProposalSchema.nullable().optional(),
});
export type AssistantToolCall = z.infer<typeof AssistantToolCallSchema>;

/**
 * 给界面显示的一条消息。用户消息只显示自己说的话(发给模型时附带的作品上下文和界面线索不显示);
 * 助手消息带正文和这一步调用的工具;工具结果合进对应的工具调用,不单独成条。
 */
export const AssistantMessageSchema = z.object({
  id: z.string().uuid(),
  seq: z.number().int(),
  runId: z.string().uuid().nullable(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  tools: z.array(AssistantToolCallSchema),
  /** 这条助手消息出错或被取消(模型没答完) */
  failed: z.boolean(),
  createdAt: z.string(),
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

export const AssistantThreadSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  title: z.string(),
  status: AssistantThreadStatusSchema,
  /** 这个对话用哪边的模型(ADR-092 第四期):local 我的 Codex / platform 平台模型;null = 按默认设置 */
  modelRoute: z.enum(["local", "platform"]).nullable().optional(),
  lastRunAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssistantThread = z.infer<typeof AssistantThreadSchema>;

/**
 * 改动卡片上的一项(ADR-087)。state:
 * pending 待应用;stale 暂存之后作品被改过、和最新内容对不上;conflict 应用时同一处已被别人改过(current 是现在的值);
 * rejected 应用时被保存规则拒绝(reason);applied 已应用;skipped 应用时跳过;
 * undone 已撤销;kept 撤销时保留了现在的值;undo_conflict 撤销时这一处之后被改过,等用户选还原还是保留;
 * missing 撤销时目标已经不在了;locked 数据结构升级后不能撤销(reason)。
 */
export const ASSISTANT_CHANGE_STATES = ["pending", "stale", "conflict", "rejected", "applied", "skipped", "undone", "kept", "undo_conflict", "missing", "locked"] as const;
export type AssistantChangeState = (typeof ASSISTANT_CHANGE_STATES)[number];

export const AssistantChangeSchema = z.object({
  id: z.string(),
  /** 分组:分镜(含这一批新建的)、作品信息、设定条目、剧情线(第二期)、章节路线(ADR-097) */
  group: z.object({ res: z.enum(["shot", "project", "codex", "graph", "route", "l10n"]), id: z.string(), title: z.string() }),
  /** 在哪里:「第 2 拍 · 沈砚」 */
  where: z.string(),
  /** 改的是什么:「台词」「新加一句」 */
  field: z.string(),
  kind: z.enum(["set", "insert", "delete", "move", "create", "remove"]),
  before: z.string().nullable(),
  after: z.string().nullable(),
  /** 连带影响:要重新配音、提示词标「剧本已改」、一并清掉的画布板设置 */
  notes: z.array(z.string()),
  /** 选配音音色的项(ADR-095):新音色的 id,卡片上按它试听 */
  voice: z.string().optional(),
  state: z.enum(ASSISTANT_CHANGE_STATES),
  /** 冲突时这一处现在的值 */
  current: z.string().nullable(),
  /** 被拒绝、不能撤销、目标不在了的原因 */
  reason: z.string().nullable(),
});
export type AssistantChange = z.infer<typeof AssistantChangeSchema>;

/** 一批改动(改动卡片):pending 待应用;applied 已应用(可撤销);discarded 已放弃;undone 已撤销 */
export const AssistantChangesetSchema = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  /** 最后改到它的那一轮(卡片显示在这一轮下面) */
  runId: z.uuid(),
  status: z.enum(["pending", "applied", "discarded", "undone"]),
  items: z.array(AssistantChangeSchema),
  /** 这批改动新带出来的校验问题(不拦应用) */
  issues: z.array(z.string()),
  /** 已应用的这一批现在还能不能撤销(保留期内、不是全部被锁) */
  undoable: z.boolean(),
  /** 按直接应用模式在这一轮结束时自动应用的(ADR-088) */
  auto: z.boolean(),
  createdAt: z.string(),
  appliedAt: z.string().nullable(),
  undoneAt: z.string().nullable(),
});
export type AssistantChangeset = z.infer<typeof AssistantChangesetSchema>;

export const AssistantApplySchema = z.object({
  /** true = 跳过冲突和被拒绝的项,应用其余 */
  skipConflicts: z.boolean().optional(),
});
export type AssistantApply = z.input<typeof AssistantApplySchema>;

/** 应用的结果:applied=false 表示有冲突或被拒绝的项,一项都没有写入(卡片上标出这些项) */
export const AssistantApplyResultSchema = z.object({ applied: z.boolean(), changeset: AssistantChangesetSchema });
export type AssistantApplyResult = z.infer<typeof AssistantApplyResultSchema>;

export const AssistantUndoSchema = z.object({
  /** 撤销时有冲突的项怎么办:restore 还原成应用前的,keep 保留现在的 */
  decisions: z.record(z.string(), z.enum(["restore", "keep"])).optional(),
});
export type AssistantUndo = z.input<typeof AssistantUndoSchema>;

/** 撤销的结果:done=false 表示还有冲突的项等用户决定(其余已经撤销) */
export const AssistantUndoResultSchema = z.object({ done: z.boolean(), changeset: AssistantChangesetSchema });
export type AssistantUndoResult = z.infer<typeof AssistantUndoResultSchema>;

/** 一次把较早的对话压成摘要(ADR-093):发生在序号为 seq 的消息之后 */
export const AssistantCompactionSchema = z.object({ id: z.uuid(), seq: z.number().int() });
export type AssistantCompaction = z.infer<typeof AssistantCompactionSchema>;

export const AssistantThreadDetailSchema = z.object({
  thread: AssistantThreadSchema,
  messages: z.array(AssistantMessageSchema),
  /** 最近一轮(没有为 null);在进行中时界面接着订阅它的事件 */
  lastRun: AssistantRunSchema.nullable(),
  /** 这个对话里的改动集(按创建先后,最近 20 批) */
  changesets: z.array(AssistantChangesetSchema),
  /** 确认卡后来怎样了(按卡的 callId;还在等确认、已过期的没有) */
  actions: z.array(AssistantActionStateSchema),
  /** 较早的对话压成过摘要的地方(按先后,ADR-093);聊天记录本身不变,界面只在这里标一下 */
  compactions: z.array(AssistantCompactionSchema),
});
export type AssistantThreadDetail = z.infer<typeof AssistantThreadDetailSchema>;

/** 不在作品里的对话(ADR-094):只回答平台怎么用 */
export const ASSISTANT_OUTSIDE = "outside";
/**
 * 对话列表:给了作品只看这部作品的(面板的历史),outside = 不在作品里的,不给就是全部(小秘书区);默认看进行中的。
 * q 搜标题和用户说过的话。
 */
export const AssistantThreadListQuerySchema = z.object({
  projectId: z.union([z.uuid(), z.literal(ASSISTANT_OUTSIDE)]).optional(),
  status: AssistantThreadStatusSchema.default("active"),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AssistantThreadListQuery = z.input<typeof AssistantThreadListQuerySchema>;
/** 列表里的一个对话:多带作品、轮数、花费、最后一句回答和待确认的改动 */
export const AssistantThreadItemSchema = AssistantThreadSchema.extend({
  project: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  /** 用户说了几句(接着跑、确认卡执行的不算) */
  turns: z.number().int(),
  /** 这个对话一共花的点数(千分之一点):对话、生成 */
  chatMpt: z.number().int(),
  creationMpt: z.number().int(),
  /** 小秘书最后一句回答的开头(没有为空) */
  lastReply: z.string(),
  /** 还没应用的改动批数 */
  pendingChanges: z.number().int(),
});
export type AssistantThreadItem = z.infer<typeof AssistantThreadItemSchema>;
export const AssistantThreadListSchema = z.object({
  items: z.array(AssistantThreadItemSchema),
  /** 同样的作品、搜索条件下,进行中和已归档各有几个 */
  counts: z.object({ active: z.number().int(), archived: z.number().int() }),
});
export type AssistantThreadList = z.infer<typeof AssistantThreadListSchema>;
/** projectId 为 null = 不在作品里的对话 */
export const AssistantThreadCreateSchema = z.object({ projectId: z.uuid().nullable() });
/** 改标题、归档或取消归档;切换这个对话用哪边的模型(null = 回到默认设置) */
export const AssistantThreadPatchSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
  status: AssistantThreadStatusSchema.optional(),
  modelRoute: z.enum(["local", "platform"]).nullable().optional(),
});

/** 创作备忘(一位用户在一部作品上一份):一行一条,所有对话共用 */
export const AssistantMemoViewSchema = z.object({
  project: z.object({ id: z.uuid(), title: z.string() }),
  memo: z.string(),
  /** 没写过为 null */
  updatedAt: z.string().nullable(),
});
export type AssistantMemoView = z.infer<typeof AssistantMemoViewSchema>;
export const AssistantMemoPutSchema = z.object({ memo: AssistantMemoSchema });

/** 改动记录(小秘书区):所有作品里的改动批次,最近的在前 */
export const AssistantChangeListQuerySchema = z.object({
  status: z.enum(["pending", "applied", "discarded", "undone"]).optional(),
  projectId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});
export type AssistantChangeListQuery = z.input<typeof AssistantChangeListQuerySchema>;
export const AssistantChangeRowSchema = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  threadTitle: z.string(),
  project: z.object({ id: z.uuid(), title: z.string() }),
  status: z.enum(["pending", "applied", "discarded", "undone"]),
  /** 改了什么:「分镜「雾夜现场」:台词、情节描述;作品信息:简介」 */
  summary: z.string(),
  /** 几处 */
  count: z.number().int(),
  auto: z.boolean(),
  createdAt: z.string(),
  appliedAt: z.string().nullable(),
  undoneAt: z.string().nullable(),
  /** 已应用、还能撤销的:撤销截止时间;其余为 null */
  undoUntil: z.string().nullable(),
});
export type AssistantChangeRow = z.infer<typeof AssistantChangeRowSchema>;
export const AssistantChangeListSchema = z.object({
  items: z.array(AssistantChangeRowSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** 同一作品筛选下各状态的批数 */
  counts: z.object({ pending: z.number().int(), applied: z.number().int(), discarded: z.number().int(), undone: z.number().int() }),
  /** 撤销规则:应用后几天内可撤销、每部作品保留最近几批 */
  undo: z.object({ days: z.number().int(), keep: z.number().int() }),
});
export type AssistantChangeList = z.infer<typeof AssistantChangeListSchema>;

/** 用量(小秘书区):某个月的合计和每轮明细。月份按北京时间划分 */
export const AssistantUsageQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  projectId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});
export type AssistantUsageQuery = z.input<typeof AssistantUsageQuerySchema>;
export const AssistantUsageRowSchema = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  threadTitle: z.string(),
  project: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  status: AssistantRunStatusSchema,
  stopReason: z.string().nullable(),
  /** 确认卡执行的一轮:补翻 translate / 生成 media */
  action: z.enum(ACTION_KINDS).nullable(),
  steps: z.number().int(),
  /** 从开始到结束的毫秒数;没开始或还在跑为 null */
  durationMs: z.number().int().nullable(),
  chatMpt: z.number().int(),
  creationMpt: z.number().int(),
  createdAt: z.string(),
});
export type AssistantUsageRow = z.infer<typeof AssistantUsageRowSchema>;
export const AssistantUsageViewSchema = z.object({
  month: z.string(),
  /** 这个月(同一作品筛选下)的合计 */
  totals: z.object({
    runs: z.number().int(),
    /** 用户说话发起的轮数(不含接着跑、确认卡执行) */
    turns: z.number().int(),
    chatMpt: z.number().int(),
    creationMpt: z.number().int(),
    /** 发起了生成的轮数 */
    generationRuns: z.number().int(),
    /** 这个月应用、现在仍在作品里的改动(后来撤销的不算):批数、处数 */
    appliedChangesets: z.number().int(),
    appliedItems: z.number().int(),
  }),
  /** 这位创作者现在一轮的上限(按套餐覆盖之后):步数、费用软上限(人民币毫元) */
  limits: z.object({ maxSteps: z.number().int(), turnCostLimitMilli: z.number().int() }),
  items: z.array(AssistantUsageRowSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type AssistantUsageView = z.infer<typeof AssistantUsageViewSchema>;

/** 自定义人设(小秘书区 · 人设页) */
export const AssistantCustomPersonaSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  glyph: z.string(),
  color: z.enum(AVATAR_COLORS),
  tempers: z.array(z.enum(TEMPER_IDS)),
  customTemper: z.string(),
  background: z.string(),
  style: z.string(),
  sample: z.string(),
  /** 卡片和面板上显示的样子 */
  view: AssistantPersonaViewSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssistantCustomPersona = z.infer<typeof AssistantCustomPersonaSchema>;
export const AssistantPersonasSchema = z.object({
  presets: z.array(AssistantPersonaViewSchema),
  custom: z.array(AssistantCustomPersonaSchema),
  /** 能建几个自定义人设(后台设置,可按套餐覆盖);已建的超出名额照常能用,只是不能再建 */
  slots: z.number().int(),
  /** 用着的人设 */
  current: z.string(),
  traits: z.array(AssistantTraitSchema),
});
export type AssistantPersonas = z.infer<typeof AssistantPersonasSchema>;
/** 新建或修改自定义人设;sample 是「试一句」得到的示例(不给就保持原样,新建时为空) */
export const AssistantPersonaSaveSchema = withTemperRule(CustomPersonaFields.extend({ sample: z.string().trim().max(200).optional() }));
export type AssistantPersonaSave = z.input<typeof AssistantPersonaSaveSchema>;
/** 「试一句」:按还没保存的内容生成一句示例汇报,花一点点数(从秘书池扣) */
export const AssistantPersonaPreviewSchema = z.object({ reply: z.string(), chatMpt: z.number().int() });
export type AssistantPersonaPreview = z.infer<typeof AssistantPersonaPreviewSchema>;

/** 能选中的对象种类:画布节点目录(canvas-model 的 NodeKind)里界面上选得到的那几种;契约的运行时不带 canvas-model(P-94),所以在这里列一份 */
export const ASSISTANT_CUE_KINDS = ["start", "ending", "shot", "beat", "choice", "image", "video", "entity", "variable"] as const satisfies readonly NodeKind[];
export type AssistantCueKind = (typeof ASSISTANT_CUE_KINDS)[number];

/** 界面线索里选中的一个对象(标识和分镜页网址上的 ?node=种类:标识 同一套);画面与视频页挑的拍不在同一镜里,各自带上是哪一镜 */
export const AssistantCueItemSchema = z.object({
  kind: z.enum(ASSISTANT_CUE_KINDS),
  id: z.string().min(1).max(200),
  shot: z.string().min(1).max(100).optional(),
});
export type AssistantCueItem = z.infer<typeof AssistantCueItemSchema>;

/**
 * 界面线索:用户说这句话时停在哪里(ADR-086)。只传标识,不传名字和内容:
 * 名字、第几拍由服务端按最新的作品查出来再写给模型,查不到的不写。
 */
export const AssistantCueSchema = z.object({
  /** 页面的名字(作品外只有这一项) */
  page: z.string().trim().max(60).optional(),
  /** 正在看的剧情线 */
  storyline: z.string().min(1).max(100).optional(),
  /** 剧情画布上「只看本章」选的章节;loose = 没分章的 */
  chapter: z.string().min(1).max(100).optional(),
  /** 打开着的分镜画布是哪一镜 */
  shot: z.string().min(1).max(100).optional(),
  selected: z.array(AssistantCueItemSchema).max(500).optional(),
  /** 正在编辑的译文语言;看原文时不传 */
  language: z.string().trim().max(20).optional(),
});
export type AssistantCue = z.infer<typeof AssistantCueSchema>;

/** 发起一轮:text 是用户说的话;不给 text 表示从上次被打断、出错或停止的地方接着跑 */
export const AssistantRunCreateSchema = z.object({
  text: z.string().trim().min(1, "说点什么吧").max(4000).optional(),
  cue: AssistantCueSchema.optional(),
});
export type AssistantRunCreate = z.input<typeof AssistantRunCreateSchema>;

/**
 * 事件流里的事件(每条带递增的 seq;断线后 GET events?after=<最后的 seq> 补发)。
 * status 状态变化;step 第几次调用模型;text / thinking 正文和思考的增量;tool_start / tool_end 工具进度;
 * compact 对话太长正在整理 / 整理完了(压成了摘要时带上位置,只清了旧的读取结果时为 null,ADR-093);
 * message 一条落库的完整消息;changeset 暂存的改动集变了(整张卡片);end 本轮结束(带最终的运行记录,之后服务端关闭流)。
 */
export const AssistantEventSchema = z.discriminatedUnion("type", [
  z.object({ seq: z.number().int(), type: z.literal("status"), status: AssistantRunStatusSchema }),
  z.object({ seq: z.number().int(), type: z.literal("step"), step: z.number().int() }),
  z.object({ seq: z.number().int(), type: z.literal("text"), delta: z.string() }),
  z.object({ seq: z.number().int(), type: z.literal("thinking"), delta: z.string() }),
  z.object({ seq: z.number().int(), type: z.literal("tool_start"), callId: z.string(), name: z.string(), label: z.string() }),
  z.object({ seq: z.number().int(), type: z.literal("tool_end"), callId: z.string(), name: z.string(), isError: z.boolean(), summary: z.string(), action: AssistantActionProposalSchema.optional() }),
  z.object({ seq: z.number().int(), type: z.literal("compact"), running: z.boolean(), compaction: AssistantCompactionSchema.nullable() }),
  z.object({ seq: z.number().int(), type: z.literal("message"), message: AssistantMessageSchema }),
  z.object({ seq: z.number().int(), type: z.literal("changeset"), changeset: AssistantChangesetSchema }),
  z.object({ seq: z.number().int(), type: z.literal("action"), action: AssistantActionStateSchema }),
  z.object({ seq: z.number().int(), type: z.literal("end"), run: AssistantRunSchema }),
]);
export type AssistantEvent = z.infer<typeof AssistantEventSchema>;

export const AssistantEventsQuerySchema = z.object({ after: z.coerce.number().int().min(0).optional() });

/** 后台设置:当前值(缺项和不合法的项按默认值)、默认值、被换成默认值的项、模型配置情况 */
export const AssistantAdminSettingsSchema = z.object({
  settings: AssistantSettingsSchema,
  defaults: AssistantSettingsSchema,
  invalid: z.array(z.string()),
  updatedAt: z.string().nullable(),
  updatedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** 技能「小秘书对话」现在能不能用(没配模型、模型都下线时给出原因) */
  model: z.object({ ready: z.boolean(), name: z.string().nullable(), problem: z.string().nullable() }),
});
export type AssistantAdminSettings = z.infer<typeof AssistantAdminSettingsSchema>;

/** SSE:响应是 text/event-stream,每个 data 是一条 AssistantEvent(另有不带 seq 的 ping 心跳) */
/**
 * 后台审计(ADR-090):小秘书的每一轮一行,按发起时间倒序。日期按 UTC 划分(和用量明细一致);
 * 搜索创作者、作品、对话标题、轮次 ID 和用户说的话。
 */
export const AssistantAuditQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  userId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  status: AssistantRunStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type AssistantAuditQuery = z.input<typeof AssistantAuditQuerySchema>;

export const AssistantAuditRunSchema = AssistantRunSchema.extend({
  user: z.object({ id: z.uuid(), name: z.string() }),
  project: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  threadTitle: z.string(),
  /** 用户这一轮说的话(接着跑的一轮、确认卡执行的一轮为空) */
  ask: z.string(),
  /** 这一轮调了几次工具、留下几批改动(改动集记在最后改到它的那一轮名下) */
  toolCalls: z.number().int(),
  changesets: z.number().int(),
  /** 跑这一轮的 worker 实例(在 server 进程里跑的为空) */
  worker: z.string().nullable(),
});
export type AssistantAuditRun = z.infer<typeof AssistantAuditRunSchema>;

export const AssistantAuditPageSchema = z.object({
  items: z.array(AssistantAuditRunSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** 符合条件的全部轮次的合计(不只这一页) */
  sum: z.object({ costMilli: z.number().int(), chatMpt: z.number().int(), creationMpt: z.number().int() }),
});
export type AssistantAuditPage = z.infer<typeof AssistantAuditPageSchema>;

/** 审计里的工具调用:多带参数和给模型的结果原文(都截到 4000 字) */
export const AssistantAuditToolCallSchema = AssistantToolCallSchema.extend({ args: z.string(), result: z.string().nullable() });
export type AssistantAuditToolCall = z.infer<typeof AssistantAuditToolCallSchema>;
export const AssistantAuditMessageSchema = AssistantMessageSchema.extend({ tools: z.array(AssistantAuditToolCallSchema) });
export type AssistantAuditMessage = z.infer<typeof AssistantAuditMessageSchema>;

export const AssistantAuditRunDetailSchema = z.object({
  run: AssistantAuditRunSchema,
  promptVersion: z.number().int(),
  /** 发起时抄下的设置(限额、并发、思考深度) */
  limits: z.record(z.string(), z.unknown()),
  heartbeatAt: z.string().nullable(),
  /** 这一轮的消息(用户说的话、模型每一步的正文和工具调用) */
  messages: z.array(AssistantAuditMessageSchema),
  /** 记在这一轮名下的改动集 */
  changesets: z.array(AssistantChangesetSchema),
  /** 这一轮的模型调用(账本一行一次,含它发起的生成) */
  calls: z.array(LedgerEntrySchema),
});
export type AssistantAuditRunDetail = z.infer<typeof AssistantAuditRunDetailSchema>;

export const AssistantEventStreamSchema = z.custom<ReadableStream<unknown>>((v) => v !== undefined);

const creatorTag = "创作端·小秘书";
const ASSISTANT_ERRORS = { 404: "对话或运行不存在(或不属于你)", 409: "这个对话已经有一轮在进行,或你另一个对话正在进行", 503: "小秘书还没开放" };
const ACTION_ERRORS = {
  400: "媒体生成卡上有要选的项没选(首尾帧和参考图用哪边)",
  404: "对话或确认卡不存在(或不属于你)",
  409: "这张卡已经确认、取消或过期了,这个对话还有一轮在进行,这几镜还有没应用的改动,或分镜内容在出卡之后变了",
  503: "小秘书还没开放",
};
const CHANGESET_ERRORS = { 404: "改动不存在(或不属于你)", 409: "改动的状态不对(已经应用、放弃或撤销过),或小秘书还在改" };

export const assistantEndpoints = [
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/status", summary: "小秘书能不能用,以及我的人设和默认模式", tag: creatorTag, auth: true,
    response: AssistantStatusSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "PATCH", path: "/api/creator/assistant/prefs", summary: "改我的人设、做事侧重、默认模式或每轮点数上限", tag: creatorTag, auth: true,
    body: AssistantPrefsPatchSchema, response: AssistantStatusSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/personas", summary: "人设:预置的、我自定义的、名额和做事侧重", tag: creatorTag, auth: true,
    response: AssistantPersonasSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/personas", summary: "新建一个自定义人设", tag: creatorTag, auth: true,
    body: AssistantPersonaSaveSchema, response: AssistantCustomPersonaSchema, successStatus: 201, extraErrors: { 409: "自定义人设的名额用完了" },
  }),
  defineEndpoint({
    method: "PATCH", path: "/api/creator/assistant/personas/{id}", summary: "修改一个自定义人设(整份替换)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, body: AssistantPersonaSaveSchema, response: AssistantCustomPersonaSchema, successStatus: 200, extraErrors: { 404: "人设不存在(或不属于你)" },
  }),
  defineEndpoint({
    method: "DELETE", path: "/api/creator/assistant/personas/{id}", summary: "删除一个自定义人设(正用着的话换回默认人设)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, response: z.object({ ok: z.boolean() }), successStatus: 200, extraErrors: { 404: "人设不存在(或不属于你)" },
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/personas/preview", summary: "试一句:按填的人设生成一句示例汇报(花一点点数)", tag: creatorTag, auth: true,
    body: CustomPersonaInputSchema, response: AssistantPersonaPreviewSchema, successStatus: 200,
    extraErrors: { 402: "秘书池的点数不够", 503: "小秘书还没开放" },
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/threads", summary: "我和小秘书的对话(最近的在前;给了作品只看这部作品的)", tag: creatorTag, auth: true,
    query: AssistantThreadListQuerySchema, response: AssistantThreadListSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/memos", summary: "各作品的创作备忘(写过的在前,其余按作品最近更新)", tag: creatorTag, auth: true,
    response: z.object({ items: z.array(AssistantMemoViewSchema) }), successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/memos/{projectId}", summary: "一部作品的创作备忘", tag: creatorTag, auth: true,
    params: { projectId: z.uuid() }, response: AssistantMemoViewSchema, successStatus: 200, extraErrors: { 404: "作品不存在(或不属于你)" },
  }),
  defineEndpoint({
    method: "PUT", path: "/api/creator/assistant/memos/{projectId}", summary: "整份替换一部作品的创作备忘(下一句对话起生效)", tag: creatorTag, auth: true,
    params: { projectId: z.uuid() }, body: AssistantMemoPutSchema, response: AssistantMemoViewSchema, successStatus: 200, extraErrors: { 404: "作品不存在(或不属于你)" },
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/changesets", summary: "改动记录:各作品里的改动批次(最近的在前)", tag: creatorTag, auth: true,
    query: AssistantChangeListQuerySchema, response: AssistantChangeListSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/usage", summary: "用量:某个月的合计和每轮明细", tag: creatorTag, auth: true,
    query: AssistantUsageQuerySchema, response: AssistantUsageViewSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/threads", summary: "新开一个对话", tag: creatorTag, auth: true,
    body: AssistantThreadCreateSchema, response: AssistantThreadSchema, successStatus: 201, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/threads/{id}", summary: "一个对话的消息和最近一轮", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, response: AssistantThreadDetailSchema, successStatus: 200, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "PATCH", path: "/api/creator/assistant/threads/{id}", summary: "改对话标题、归档或取消归档", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, body: AssistantThreadPatchSchema, response: AssistantThreadSchema, successStatus: 200, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/threads/{id}/runs", summary: "发起一轮(说一句话,或从上次中断处接着跑)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, body: AssistantRunCreateSchema, response: AssistantRunSchema, successStatus: 201, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/runs/{id}", summary: "一轮的状态与花费", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, response: AssistantRunSchema, successStatus: 200, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "GET", path: "/api/creator/assistant/runs/{id}/events", summary: "一轮的实时事件(text/event-stream;after = 最后收到的序号,缺的补发)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, query: AssistantEventsQuerySchema, response: AssistantEventStreamSchema, successStatus: 200, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/runs/{id}/cancel", summary: "停止这一轮(已经落库的消息保留)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, response: AssistantRunSchema, successStatus: 200, extraErrors: ASSISTANT_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/threads/{id}/actions/{callId}/confirm", summary: "确认一张确认卡:新开一轮去执行(过程看这一轮的事件流)", tag: creatorTag, auth: true,
    params: { id: z.uuid(), callId: z.string() }, body: AssistantActionConfirmSchema, response: AssistantRunSchema, successStatus: 201, extraErrors: ACTION_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/threads/{id}/actions/{callId}/decline", summary: "取消一张确认卡(不执行)", tag: creatorTag, auth: true,
    params: { id: z.uuid(), callId: z.string() }, response: AssistantActionStateSchema, successStatus: 200, extraErrors: ACTION_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/changesets/{id}/apply", summary: "应用一批改动(整体写入;有冲突时一项都不写,除非选择跳过冲突项)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, body: AssistantApplySchema, response: AssistantApplyResultSchema, successStatus: 200, extraErrors: CHANGESET_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/changesets/{id}/discard", summary: "放弃一批还没应用的改动", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, response: AssistantChangesetSchema, successStatus: 200, extraErrors: CHANGESET_ERRORS,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/assistant/changesets/{id}/undo", summary: "撤销一批已应用的改动(逐项判断;之后被改过的项等用户决定)", tag: creatorTag, auth: true,
    params: { id: z.uuid() }, body: AssistantUndoSchema, response: AssistantUndoResultSchema, successStatus: 200, extraErrors: CHANGESET_ERRORS,
  }),
  defineEndpoint({
    method: "GET", path: "/api/admin/assistant/settings", summary: "小秘书设置(总开关与各项限额)", tag: "管理端", auth: true,
    response: AssistantAdminSettingsSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "PATCH", path: "/api/admin/assistant/settings", summary: "改小秘书设置(只改给出的项;正在跑的轮次不受影响)", tag: "管理端", auth: true,
    body: AssistantSettingsPatchSchema, response: AssistantAdminSettingsSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/admin/assistant/runs", summary: "小秘书对话记录(审计):每一轮一行,按发起时间倒序", tag: "管理端", auth: true,
    query: AssistantAuditQuerySchema, response: AssistantAuditPageSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "GET", path: "/api/admin/assistant/runs/{id}", summary: "一轮的审计详情:消息、工具调用、改动集和模型调用", tag: "管理端", auth: true,
    params: { id: z.uuid() }, response: AssistantAuditRunDetailSchema, successStatus: 200, extraErrors: { 404: "这一轮不存在" },
  }),
] as const;
