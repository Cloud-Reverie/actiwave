/**
 * 创作备忘的上限和形状(ADR-088):接口契约(改备忘的请求)和 memo_save 共用,所以单独一个文件,经 contract 入口进契约。
 * 备忘一行一条约定,存成换行分隔的文字。
 */
import { z } from "zod";

export const MEMO_MAX_LINES = 20;
export const MEMO_LINE_MAX = 100;

/** 一份备忘的行:去掉首尾空白和空行 */
export function memoLines(memo: string): string[] {
  return memo.split("\n").map((l) => l.trim()).filter(Boolean);
}

/** 用户在界面上改的整份备忘:按行整理,至多 20 条、每条至多 100 字 */
export const AssistantMemoSchema = z
  .string()
  .max(MEMO_MAX_LINES * (MEMO_LINE_MAX + 1))
  .transform((s) => memoLines(s).join("\n"))
  .refine((s) => memoLines(s).length <= MEMO_MAX_LINES, `备忘最多 ${MEMO_MAX_LINES} 条`)
  .refine((s) => memoLines(s).every((l) => [...l].length <= MEMO_LINE_MAX), `备忘每条最多 ${MEMO_LINE_MAX} 字`);
