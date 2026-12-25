/**
 * 需确认的动作(方案「四个分级」里的需确认类,ADR-088、ADR-089):要花点数的批量动作先出一张确认卡,用户点确认才执行。
 * 第二期是批量补翻(l10n_translate),第三期加媒体生成(media_generate:出首帧、生成视频、台词配音)。
 * - 提议:工具在这一轮里算好数量和预估点数,工具结果的 details.action 就是确认卡的内容,这一轮到此结束;
 * - 决定:用户点确认,服务端新开一轮「动作轮」去执行(c_assistant_runs.action 记着执行的是哪张卡);点取消也记一条,不执行;
 * - 结果:动作轮结束后,下一轮开头的状态更新告诉模型做了多少、花了多少。媒体生成受理完动作轮就结束,
 *   生成在后台继续:受理之后先告诉模型一次进度,全部结束后再告诉一次结果。
 * 一张卡只能确认一次;之后用户又说了话,或者同一范围(同一种动作、同一种语言或同几镜)又出了一张新卡,旧卡就过期了。
 */
import { z } from "zod";
import { ACTION_KINDS, ActionProposalSchema, isEntityMedia, MEDIA_KINDS, MediaAnswersSchema, SHOT_MEDIA_KINDS, type ActionProposal, type MediaKind } from "./action-card";
import { BeatRef } from "./edit-refs";
import { langName } from "./l10n";
import type { ToolSpec } from "./tools";

export {
  ACTION_KINDS, ActionProposalSchema, ENTITY_MEDIA_KINDS, isEntityMedia, LocalPlanSchema, MEDIA_ASK_KINDS, MEDIA_ITEM_CATEGORIES, MEDIA_KINDS, SHOT_MEDIA_KINDS, MediaAnswersSchema, MediaItemSchema, MediaProposalSchema,
  PromptsProposalSchema, TranslateProposalSchema, mediaAsks, mediaItemGoes, mediaTotals, proposalScope,
  type ActionKind, type ActionProposal, type EntityMediaKind, type LocalPlan, type MediaAnswers, type MediaAskKind, type MediaItem, type MediaItemCategory, type MediaKind, type MediaProposal, type PromptsProposal, type TranslateProposal,
} from "./action-card";

/** 工具结果的 details 里取确认卡;不是确认卡返回 null */
export function proposalOf(details: unknown): ActionProposal | null {
  const raw = (details as { action?: unknown } | null | undefined)?.action;
  const parsed = ActionProposalSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 小秘书发起的一句配音:生成好之后由服务端写回台词(ADR-089) */
export const VoiceFollowSchema = z.object({
  assetId: z.string(),
  shotId: z.string(),
  beatId: z.string(),
  lineId: z.string(),
  /** 生成时的原文:写回前比对,台词改了就不写 */
  text: z.string(),
  /** pending 还在生成;written 已写回;changed 生成好了但台词改了或不在了,没写回;failed 生成失败 */
  state: z.enum(["pending", "written", "changed", "failed"]),
});
export type VoiceFollow = z.infer<typeof VoiceFollowSchema>;

/**
 * c_assistant_runs.action:动作轮执行的是哪张确认卡,和执行到哪儿了。
 * decision = declined 的那条是用户点了取消(没有执行,运行记录直接是 cancelled)。
 * 补翻:total 是确认时要译的条数;done 已译;remaining 结束时还剩几条没译;issues 译文里需要人看一眼的条数。
 * 批量写提示词(ADR-096):total 要写的拍数;done 写好、放进改动卡片的;remaining 没写成的;skipped 出卡之后不用写了的;stopped 连着出错停下的原因。
 * 媒体生成:media 哪一种;answers 确认时的回答;assets 受理的生成任务(资产 id);skipped 这次跳过的项;
 * voices 配音要写回的各句;toldAccepted 受理后的进度已经告诉过模型。
 * told:最后的结果已经在状态更新里告诉过模型。
 */
export const ActionRecordSchema = z.object({
  kind: z.enum(ACTION_KINDS),
  callId: z.string().min(1),
  lang: z.string().min(1).optional(),
  decision: z.enum(["confirmed", "declined"]),
  total: z.number().int().optional(),
  done: z.number().int().optional(),
  remaining: z.number().int().optional(),
  issues: z.number().int().optional(),
  media: z.enum(MEDIA_KINDS).optional(),
  answers: MediaAnswersSchema.optional(),
  /** 确认卡上选了「改用平台模型」(这次不交给我的 Codex,ADR-092 第四期) */
  route: z.enum(["platform"]).optional(),
  assets: z.array(z.string()).optional(),
  skipped: z.number().int().optional(),
  notices: z.array(z.string()).optional(),
  stopped: z.string().optional(),
  voices: z.array(VoiceFollowSchema).optional(),
  toldAccepted: z.boolean().optional(),
  told: z.boolean().optional(),
});
export type ActionRecord = z.infer<typeof ActionRecordSchema>;

export function readActionRecord(raw: unknown): ActionRecord | null {
  if (raw == null) return null;
  const parsed = ActionRecordSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 媒体生成的进度(从生成任务现在的状态算):出好、失败、还在生成;配音写回了几句、几句因为台词改了没写 */
export interface MediaProgress {
  ready: number;
  failed: number;
  pending: number;
  written: number;
  changed: number;
}

/** 动作轮结束时怎样了(给状态更新):运行状态 + 记录 + 花了多少点 */
export interface ActionOutcome {
  status: string;
  error: string | null;
  record: ActionRecord;
  /** 花了的点数(千分之一点),已经格式化好的文字 */
  spent: string;
  /** 媒体生成:现在的进度 */
  progress?: MediaProgress;
}

/** 生成的是什么、一项的单位(出卡的话、状态更新都用这份) */
export const MEDIA_WHAT: Record<MediaKind, string> = { frame: "出首帧", video: "生成视频", voice: "配音", anchor: "出定妆照", imageset: "出设定图" };
export const MEDIA_COUNTER: Record<MediaKind, string> = { frame: "拍", video: "拍", voice: "句", anchor: "个人物", imageset: "个条目" };
/** 单位当名词用:「没有要生成的人物」 */
export const mediaNoun = (kind: MediaKind): string => MEDIA_COUNTER[kind].replace(/^个/, "");

/** 动作轮的结果写成给模型的一句状态更新 */
export function actionNote(o: ActionOutcome): string {
  if (o.record.kind === "media_generate") return mediaNote(o);
  if (o.record.kind === "prompts_write") return promptsNote(o);
  const what = `补翻${langName(o.record.lang ?? "")}`;
  const r = o.record;
  if (r.decision === "declined") return `你上次提的${what},用户点了取消,没有翻。`;
  const done = r.done ?? 0;
  const tail = [
    r.remaining ? `还剩 ${r.remaining} 条没译` : "",
    r.issues ? `其中 ${r.issues} 条译文有提醒(引用或长度),用户可以在翻译页看` : "",
  ].filter(Boolean).join(";");
  const spent = `花了 ${o.spent}`;
  switch (o.status) {
    case "completed":
      return `你上次提的${what}用户确认了,已经做完:译了 ${done} 条${tail ? `;${tail}` : ""};${spent}。新译文是 AI 译的、还没人确认。`;
    case "cancelled":
      return `你上次提的${what}用户确认后又中途停了:停之前译了 ${done} 条${tail ? `;${tail}` : ""};${spent}。`;
    case "interrupted":
      return `你上次提的${what}被服务重启打断了:译了 ${done} 条${tail ? `;${tail}` : ""};${spent}。要接着译需要再提一次。`;
    default:
      return `你上次提的${what}没做完:译了 ${done} 条后出错(${o.error ?? "未知错误"})${tail ? `;${tail}` : ""};${spent}。`;
  }
}

function promptsNote(o: ActionOutcome): string {
  const r = o.record;
  const what = "批量写视频提示词";
  if (r.decision === "declined") return `你上次提的${what},用户点了取消,没有写。`;
  const done = r.done ?? 0;
  const left = r.remaining ?? 0;
  const why = r.stopped ?? (o.status === "completed" ? "" : o.status === "cancelled" ? "用户中途停了" : o.status === "interrupted" ? "被服务重启打断了" : (o.error ?? "未知错误"));
  const parts = [
    `写好 ${done} 拍${done ? ",已经放进改动卡片,用户应用之后才写进作品、才能按新提示词生成视频" : ""}`,
    left ? `还有 ${left} 拍没写成${why ? `(${why})` : ""},要接着写需要再提一次` : "",
    r.skipped ? `${r.skipped} 拍出卡之后已经不用写了` : "",
    `花了 ${o.spent}`,
  ].filter(Boolean);
  return `你上次提的${what}用户确认了:${parts.join(";")}。`;
}

/** 媒体生成全部结束了吗(没有还在生成的任务) */
export function mediaFinished(p: MediaProgress | undefined): boolean {
  return !p || p.pending === 0;
}

function mediaNote(o: ActionOutcome): string {
  const r = o.record;
  const media = r.media ?? "frame";
  const what = MEDIA_WHAT[media];
  if (r.decision === "declined") return `你上次提的${what},用户点了取消,没有生成。`;
  if (o.status !== "completed") {
    const why = o.status === "interrupted" ? "被服务重启打断了" : `出错了(${o.error ?? "未知错误"})`;
    return `你上次提的${what}用户确认了,但受理时${why},一项都没有生成,没有扣点数。要做的话需要再提一次。`;
  }
  const accepted = r.assets?.length ?? 0;
  if (accepted === 0) return `你上次提的${what}用户确认了,但按确认时的回答没有一${MEDIA_COUNTER[media]}要生成(都跳过了),没有扣点数。`;
  const p = o.progress ?? { ready: 0, failed: 0, pending: 0, written: 0, changed: 0 };
  const skipped = r.skipped ? `(跳过了 ${r.skipped} ${MEDIA_COUNTER[media]})` : "";
  const head = `你上次提的${what}用户确认了,受理了 ${accepted} 个生成任务${skipped}`;
  const counts = [`出好 ${p.ready} 个`, p.failed ? `失败 ${p.failed} 个` : ""].filter(Boolean).join("、");
  if (!mediaFinished(o.progress)) {
    return `${head};现在${counts},还有 ${p.pending} 个在生成;目前记在这次名下 ${o.spent}。生成完卡上会更新,全部结束后会再告诉你一次。`;
  }
  const where: Record<MediaKind, string> = {
    frame: "首帧图在分镜页各拍首帧口接的 AI 图片节点上,用哪一张由用户在分镜页挑",
    video: "视频在各拍上:没指定成片的拍会播最新生成的这一段",
    voice: [`写回台词 ${p.written} 句`, p.changed ? `${p.changed} 句生成好时台词已经改了或不在了,没写回(音频留在素材里)` : ""].filter(Boolean).join(";"),
    anchor: "每个人物先出好的那张已经用上,想换由用户在「人物与场景」点图挑别的;有了定妆照再出其他角度和首帧,人物才像同一个人",
    imageset: "先出好的那张已经用上,想换由用户在「人物与场景」点图挑别的",
  };
  return `${head},已经全部结束:${counts};${where[media]};花了 ${o.spent}。`;
}

// ---------- l10n_translate 的工具定义(处理函数在 server:要算预估、挑额度池) ----------

export const L10nTranslateInput = z.object({
  lang: z.string().max(40).optional().describe("要补翻的语言:代码(en、ja)或名称(英语、日语);只加了一种语言时可以不填"),
}).strict();

export const l10nTranslateSpec: ToolSpec<z.infer<typeof L10nTranslateInput>> = {
  name: "l10n_translate",
  label: "补翻译文",
  tier: "confirm",
  description:
    "用作品翻译技能批量补翻某种语言里还没译的条目,和原文改过、由 AI 译的、还没人确认的条目(人写的和确认过的不动)。" +
    "要花点数:调用后用户会看到一张确认卡,写着要译多少条、预计多少点、扣哪个额度池;用户点确认才在后台开始翻,这一轮到此结束,结果下一轮开头告诉你。" +
    "只改一两句用 l10n_edit;想先看缺多少用 l10n_status。作品还没加的语言不能翻。",
  input: L10nTranslateInput,
};

// ---------- media_generate 的工具定义(处理函数在 server:要按服务端的生成接口预检、估价、挑额度池) ----------

export const MediaGenerateInput = z.object({
  kind: z.enum(SHOT_MEDIA_KINDS).describe("frame 出首帧图;video 生成视频;voice 给台词配音。出首帧和出视频各是一张卡,要两样就分两次提"),
  shots: z.union([z.literal("all"), z.array(z.object({
    shot: z.string().min(1).max(200).describe("分镜标题或 id"),
    beats: z.array(BeatRef).min(1).max(50).optional().describe("第几拍(从 1 数)或拍 id,点名的拍已经有了也重出;不填 = 这一镜所有拍"),
    lines: z.array(z.string().min(1).max(64)).min(1).max(100).optional()
      .describe("只给 voice 用:只配这几句,台词 id 用 shot_get 返回的 lines[].id。点名的句子已经配过也重配;不填 = 所选各拍里还没配好的句子"),
  }).strict()).min(1).max(100)]).optional().describe("要生成的分镜和拍:\"all\" = 全片;或者列出分镜。和 chapter 二选一"),
  chapter: z.string().min(1).max(100).optional().describe("某一章的全部分镜(章节 id 或章节名)"),
  redo: z.boolean().optional().describe("已经有首帧、视频、配音的也重新生成;用户明确说重出、全部重做时才填。不填 = 已经有的、正在生成的不再出"),
  answers: MediaAnswersSchema.omit({ noAnchor: true }).optional().describe(
    "只在用户明确说了时填,卡上会先选好(用户还能改):noImage=go 没接图也按提示词直接出;unusable=drop 接了用不上的图就不带它;prefer=frames/refs 首尾帧和参考图都接了时用哪边。没说就不填,按缺省跳过",
  ),
}).strict();
export type MediaGenerateArgs = z.infer<typeof MediaGenerateInput>;

export const mediaGenerateSpec: ToolSpec<MediaGenerateArgs> = {
  name: "media_generate",
  label: "生成图片、视频或配音",
  tier: "confirm",
  description:
    "替用户发起生成:给指定的拍、某一章或全片出首帧图(frame)或生成视频(video),给台词配音(voice)。全片用 shots=\"all\",一次提完,不用逐镜读、逐镜提;已经有的不重出。" +
    "定妆照和设定图用 codex_generate。模型、分辨率、时长、提示词和接的图都按分镜页上的设置,由服务端组装,你不用也不能指定。" +
    "要花点数:调用后用户会看到一张确认卡,列出每一拍(或每一句)会不会生成、为什么跳过、预计多少点、扣哪个额度池;" +
    "没接图、接的图用不上、首尾帧和参考图都接了的拍,用户在卡上选怎么办。用户点确认才受理,这一轮到此结束;受理后在后台生成,进度和结果下一轮开头告诉你。" +
    "首帧图出好后由用户在分镜页挑用哪张;视频出好后没指定成片的拍会播最新的一段;配音出好后自动写回台词(台词那时已改的不写)。" +
    "这几镜还有暂存的改动时,用户要先应用改动才能确认生成。只想知道已有哪些图、视频、配音时不用调它。",
  input: MediaGenerateInput,
};
