import type { EngineCommand } from "@actiwave/runtime-core";

/** 播放器当前显示的画面 */
export type Screen = "title" | "game" | "ended" | "gallery";

/** 引擎最后一条指令决定游戏画面显示什么 */
export type View =
  | { kind: "select"; cmd: Extract<EngineCommand, { type: "SELECT_STORYLINE" }> }
  | { kind: "beat"; cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }> }
  | { kind: "choices"; cmd: Extract<EngineCommand, { type: "SHOW_CHOICES" }> }
  | { kind: "end"; cmd: Extract<EngineCommand, { type: "END" }> };

export function viewOf(commands: EngineCommand[]): View | null {
  const last = commands[commands.length - 1];
  if (!last) return null;
  if (last.type === "SELECT_STORYLINE") return { kind: "select", cmd: last };
  if (last.type === "RENDER_BEAT") return { kind: "beat", cmd: last };
  if (last.type === "SHOW_CHOICES") return { kind: "choices", cmd: last };
  if (last.type === "END") return { kind: "end", cmd: last };
  // 章节结算(ADR-064):结算页在 E5 接入;之前播放器用 skipRecap 跳过,不会走到这里
  return null;
}

/** 拍的入场过渡（fade 交叉淡化 / cut 硬切 / black 黑场） */
export type BeatTransition = Extract<EngineCommand, { type: "RENDER_BEAT" }>["transition"];
