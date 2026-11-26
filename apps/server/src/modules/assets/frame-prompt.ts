import { REFERENCE_SHOT_SIZES, WAIST_UP_SHOT_SIZES, type AssetRef, type ShotSize } from "@actiwave/dsl";

/** 首帧防文字护栏(P-90):首帧 prompt 末尾固定追加,渠道上限 2000 字,超长先截原文给护栏让位 */
export const FRAME_PROMPT_GUARD = "这是一张单一完整的画面,不是设定稿、分镜板或多格拼图。画面中不能出现任何文字、字母、数字、字幕、水印。";

/** 带人物参考的近景构图约束(P-88 补充):不写明时主体参考会把近景画成正脸大头照 */
export const WAIST_UP_FRAME_HINT = "中近景,腰部以上;人物的手和动作涉及的道具清晰入画。";

/** hint:护栏之前追加的构图约束(带参考的近景用);同样给它预留字数 */
export function guardFramePrompt(prompt: string, limit = 2000, hint?: string): string {
  if (prompt.includes(FRAME_PROMPT_GUARD)) return prompt;
  const tail = hint && !prompt.includes(hint) ? `\n${hint}\n${FRAME_PROMPT_GUARD}` : `\n${FRAME_PROMPT_GUARD}`;
  return `${prompt.slice(0, limit - tail.length).trimEnd()}${tail}`;
}

/**
 * 首帧按景别决定人物参考(ADR-056,P-88):近景类带参考,其中近景/中近景/半身景追加腰部以上的构图约束;
 * 中景及更远的镜头不带参考,靠文字描述外观,保住构图。
 */
export function frameReferencePlan(shotSize: ShotSize, ref: AssetRef | undefined): { ref?: AssetRef; hint?: string } {
  if (!ref || !REFERENCE_SHOT_SIZES.has(shotSize)) return {};
  return { ref, hint: WAIST_UP_SHOT_SIZES.has(shotSize) ? WAIST_UP_FRAME_HINT : undefined };
}
