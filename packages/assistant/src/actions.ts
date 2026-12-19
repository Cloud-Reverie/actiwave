/**
 * 需确认的动作(方案「四个分级」里的需确认类,ADR-088):要花点数的批量动作先出一张确认卡,用户点确认才执行。
 * 第二期只有批量补翻(l10n_translate);第三期的媒体生成沿用同一套。
 * - 提议:工具在这一轮里算好数量、字数和预估点数,工具结果的 details.action 就是确认卡的内容,这一轮到此结束;
 * - 决定:用户点确认,服务端新开一轮「动作轮」去执行(c_assistant_runs.action 记着执行的是哪张卡);点取消也记一条,不执行;
 * - 结果:动作轮结束后,下一轮开头的状态更新告诉模型做了多少、花了多少。
 * 一张卡只能确认一次;之后用户又说了话,或者同一种动作、同一种语言又出了一张新卡,旧卡就过期了。
 */
import { z } from "zod";
import { ACTION_KINDS, ActionProposalSchema, type ActionProposal } from "./action-card";
import { langName } from "./l10n";
import type { ToolSpec } from "./tools";

export { ACTION_KINDS, ActionProposalSchema, TranslateProposalSchema, type ActionKind, type ActionProposal, type TranslateProposal } from "./action-card";

/** 工具结果的 details 里取确认卡;不是确认卡返回 null */
export function proposalOf(details: unknown): ActionProposal | null {
  const raw = (details as { action?: unknown } | null | undefined)?.action;
  const parsed = ActionProposalSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * c_assistant_runs.action:动作轮执行的是哪张确认卡,和执行到哪儿了。
 * decision = declined 的那条是用户点了取消(没有执行,运行记录直接是 cancelled)。
 * total 是确认时要译的条数;done 已译;remaining 结束时还剩几条没译;issues 译文里需要人看一眼的条数;
 * told:结果已经在状态更新里告诉过模型。
 */
export const ActionRecordSchema = z.object({
  kind: z.enum(ACTION_KINDS),
  callId: z.string().min(1),
  lang: z.string().min(1),
  decision: z.enum(["confirmed", "declined"]),
  total: z.number().int().optional(),
  done: z.number().int().optional(),
  remaining: z.number().int().optional(),
  issues: z.number().int().optional(),
  told: z.boolean().optional(),
});
export type ActionRecord = z.infer<typeof ActionRecordSchema>;

export function readActionRecord(raw: unknown): ActionRecord | null {
  if (raw == null) return null;
  const parsed = ActionRecordSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 动作轮结束时怎样了(给状态更新):运行状态 + 记录 + 花了多少点 */
export interface ActionOutcome {
  status: string;
  error: string | null;
  record: ActionRecord;
  /** 花了的点数(千分之一点),已经格式化好的文字 */
  spent: string;
}

/** 动作轮的结果写成给模型的一句状态更新 */
export function actionNote(o: ActionOutcome): string {
  const what = `补翻${langName(o.record.lang)}`;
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
