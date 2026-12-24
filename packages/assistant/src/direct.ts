/**
 * 直接应用(方案「先预览还是直接应用」,ADR-088):用户在偏好里选了直接应用时,一轮结束后待应用的那一批如果全是文字修改,
 * 就自动应用(卡片上留着撤销);有结构改动、增删、改设置的,整批仍等用户确认。这里只判断「是不是全是文字修改」。
 * 文字修改 = 改下面这些字段的 set:台词文字、拍的情节音效光影题卡运镜补充和视频提示词、分镜标题导演意图简介和结局提示、
 * 选择卡叙述和选项文案、设定条目的简介外观结构化设定和图鉴资料、作品标题简介世界设定画风、章节名和题记、变量说明,以及译文。
 * 说话人、名称(会影响台词引用)、跳转、条件、效果、章节归属、结局基调和关键选择、回响、章节结算都不算。
 * 告诉模型这个模式的那一行在 prompt.ts 的 composeUserMessage(direct)。
 */
import type { StagedChange } from "./changeset";

const SHOT_TEXT: Record<string, ReadonlySet<string>> = {
  shot: new Set(["title", "intent", "summary", "ending.hint"]),
  beat: new Set(["description", "sfx", "lighting", "card", "cameraMoveNote", "videoprompt"]),
  line: new Set(["text"]),
  choice: new Set(["narration"]),
  option: new Set(["label", "lockedHint"]),
};
const PROJECT_TEXT: Record<string, ReadonlySet<string>> = {
  project: new Set(["title", "synopsis", "premise", "stylePrompt"]),
  chapter: new Set(["title", "epigraph"]),
  variable: new Set(["description"]),
};
const CODEX_TEXT = (field: string) => field === "profile" || field === "visual.prompt" || field.startsWith("text.") || field.startsWith("player.");

/** 一项改动是不是纯文字修改 */
export function isTextChange(change: StagedChange): boolean {
  switch (change.res) {
    case "l10n": return true;
    case "graph":
    case "route":
    case "newshot":
    case "gen": return false;
    case "shot": return change.ops.every((op) => op.op === "set" && !!SHOT_TEXT[op.target.kind]?.has(op.field));
    case "project": return change.ops.every((op) => op.op === "set" && !!PROJECT_TEXT[op.target.kind]?.has(op.field));
    case "codex": return change.ops.every((op) => op.op === "set" && CODEX_TEXT(op.field));
  }
}

/** 这一批能不能直接应用:全是文字修改才行 */
export function directApplicable(staged: readonly StagedChange[]): boolean {
  return staged.length > 0 && staged.every(isTextChange);
}
