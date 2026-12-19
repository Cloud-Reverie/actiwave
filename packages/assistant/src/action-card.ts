/**
 * 确认卡的形状(ADR-088):接口契约和服务端共用,单独一个文件,契约入口只带它不带工具。
 */
import { z } from "zod";

export const ACTION_KINDS = ["l10n_translate"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** 确认卡的内容(工具结果的 details.action);点数都是千分之一点 */
export const TranslateProposalSchema = z.object({
  kind: z.literal("l10n_translate"),
  lang: z.string(),
  langName: z.string(),
  /** 要译的条数和原文字数 */
  count: z.number().int(),
  chars: z.number().int(),
  /** 分几批调翻译技能(一批一次模型调用) */
  batches: z.number().int(),
  /** 预估点数(按技能现在的默认模型、乘了模型折扣) */
  estimateMpt: z.number().int(),
  /** 按挑池顺序会先扣的额度池和它现在的余额;没有能用的为 null */
  pool: z.object({ name: z.string(), balanceMpt: z.number().int() }).nullable(),
  /** 能用的额度池里没有一个够付预估 */
  short: z.boolean(),
});
export type TranslateProposal = z.infer<typeof TranslateProposalSchema>;
export const ActionProposalSchema = TranslateProposalSchema;
export type ActionProposal = TranslateProposal;

