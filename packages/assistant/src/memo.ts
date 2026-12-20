/**
 * 创作备忘(方案「创作备忘」,ADR-088):记下长期有效的约定,比如「全篇用第二人称」「女主说话不带语气词」。
 * - memo_save 是交互类工具:当场写进这部作品的备忘,不进改动卡片;
 * - 备忘跟着作品走:一位用户在一部作品上一份,这部作品上的所有对话共用(小秘书区的「创作备忘」页也能改);
 * - 对话第一句的开头带上备忘(<memo>);之后用户在界面上改了备忘,下一句的状态更新里说一次。
 * 全部纯函数。
 */
import { z } from "zod";
import { MEMO_LINE_MAX, MEMO_MAX_LINES, memoLines } from "./memo-limits";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";

export * from "./memo-limits";

export const MemoSaveInput = z.object({
  add: z.array(z.string().trim().min(1).max(MEMO_LINE_MAX)).max(5).optional()
    .describe("要记下的约定,一条一句,写成以后照着做的规矩(如「全篇用第二人称」「顾晚秋说话不带语气词」)"),
  remove: z.array(z.union([z.number().int().min(1).max(MEMO_MAX_LINES), z.string().trim().min(1).max(MEMO_LINE_MAX)])).max(MEMO_MAX_LINES).optional()
    .describe("要去掉的约定:第几条(从 1 数),或这一条的原话"),
}).strict();
export type MemoSaveInput = z.infer<typeof MemoSaveInput>;

export const memoSaveSpec: ToolSpec<MemoSaveInput> = {
  name: "memo_save",
  label: "记进备忘",
  tier: "interactive",
  description:
    "把用户要求以后一直遵守的创作约定(文风、人称、人物口癖、用词禁忌等)记进这部作品的创作备忘,或去掉不再需要的约定。" +
    "备忘当场生效,不进改动卡片;以后在这部作品上的对话开头都会带上。只记用户明确说要一直这样的,一次性的修改要求不记;" +
    `至多 ${MEMO_MAX_LINES} 条,每条至多 ${MEMO_LINE_MAX} 字。`,
  input: MemoSaveInput,
};

const numbered = (lines: readonly string[]) => lines.map((l, i) => `${i + 1}. ${l}`);

/** 改备忘:先去掉、再追加(已有的同一句不重复记);超出上限、要去掉的找不到、什么也没变时抛 ToolInputError */
export function applyMemo(memo: string, input: MemoSaveInput): { memo: string; added: string[]; removed: string[] } {
  if (!input.add?.length && !input.remove?.length) throw new ToolInputError("memo_save 要给 add 或 remove。");
  const lines = memoLines(memo);
  const drop = new Set<number>();
  for (const ref of input.remove ?? []) {
    const i = typeof ref === "number" ? ref - 1 : lines.findIndex((l) => l === ref.trim());
    if (i < 0 || i >= lines.length) {
      throw new ToolInputError(`备忘里没有「${ref}」。现在的备忘:${lines.length ? numbered(lines).join(";") : "(空)"}。`);
    }
    drop.add(i);
  }
  const kept = lines.filter((_l, i) => !drop.has(i));
  const added: string[] = [];
  for (const raw of input.add ?? []) {
    const line = raw.replace(/\s*\n\s*/g, " ").trim();
    if (line && !kept.includes(line) && !added.includes(line)) added.push(line);
  }
  const next = [...kept, ...added];
  if (next.length > MEMO_MAX_LINES) throw new ToolInputError(`备忘最多 ${MEMO_MAX_LINES} 条,现在有 ${kept.length} 条;先去掉不再需要的(remove)再记。`);
  const removed = [...drop].sort((a, b) => a - b).map((i) => lines[i]!);
  if (!added.length && !removed.length) throw new ToolInputError("这些约定备忘里已经有了,没有改动。");
  return { memo: next.join("\n"), added, removed };
}

export function memoOutput(r: { memo: string; added: string[]; removed: string[] }): ToolOutput {
  const lines = memoLines(r.memo);
  const parts = [r.added.length ? `记下 ${r.added.join(";")}` : "", r.removed.length ? `去掉 ${r.removed.length} 条` : ""].filter(Boolean);
  return {
    text: JSON.stringify({ memo: numbered(lines), added: r.added, removed: r.removed, reminder: "备忘已经生效,以后在这部作品上的对话开头都会带上。" }),
    summary: `备忘:${parts.join(",")}`,
    details: { memo: lines.length, added: r.added.length, removed: r.removed.length },
  };
}

/** 对话第一句开头的备忘;空备忘不带 */
export function memoBlock(memo: string): string | undefined {
  const lines = memoLines(memo);
  if (!lines.length) return undefined;
  return `<memo>\n这部作品的创作备忘(用户要求长期遵守的约定;用户这次说的和它冲突时以这次为准,并问要不要改备忘):\n${numbered(lines).join("\n")}\n</memo>`;
}

/** 备忘在这个对话之外改过(用户在界面上改的,或在这部作品的另一个对话里记的)之后,下一句的状态更新 */
export function memoChangedNote(memo: string): string {
  const lines = memoLines(memo);
  return lines.length ? `这部作品的创作备忘改过了,现在是:\n${numbered(lines).join("\n")}` : "这部作品的创作备忘被清空了。";
}
