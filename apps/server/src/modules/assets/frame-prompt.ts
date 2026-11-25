/** 首帧防文字护栏(P-90):首帧 prompt 末尾固定追加,渠道上限 2000 字,超长先截原文给护栏让位 */
export const FRAME_PROMPT_GUARD = "这是一张单一完整的画面,不是设定稿、分镜板或多格拼图。画面中不能出现任何文字、字母、数字、字幕、水印。";
export function guardFramePrompt(prompt: string, limit = 2000): string {
  if (prompt.includes(FRAME_PROMPT_GUARD)) return prompt;
  const room = limit - FRAME_PROMPT_GUARD.length - 1;
  return `${prompt.slice(0, room).trimEnd()}\n${FRAME_PROMPT_GUARD}`;
}
