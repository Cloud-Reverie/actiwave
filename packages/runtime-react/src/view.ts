import type { EngineCommand, EnginePhase, RecapCommand, RouteCommand } from "@actiwave/runtime-core";

/** 播放器当前显示的画面 */
export type Screen = "title" | "game" | "ended" | "recap" | "route" | "gallery";

/** 引擎最后一条指令决定游戏画面显示什么 */
export type View =
  | { kind: "select"; cmd: Extract<EngineCommand, { type: "SELECT_STORYLINE" }> }
  | { kind: "beat"; cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }> }
  | { kind: "choices"; cmd: Extract<EngineCommand, { type: "SHOW_CHOICES" }> }
  | { kind: "end"; cmd: Extract<EngineCommand, { type: "END" }> }
  | { kind: "recap"; cmd: RecapCommand }
  | { kind: "route"; cmd: RouteCommand };

/** 游戏画面（GameScreen）显示的：结算页、选路页各是单独的画面 */
export type GameView = Exclude<View, { kind: "recap" | "route" }>;

/** 引擎阶段对应的画面：结局页、结算页、选路页各自单独一个，其余都在游戏画面里 */
export function screenOfPhase(phase: EnginePhase): Screen {
  return phase === "ended" || phase === "recap" || phase === "route" ? phase : "game";
}

export function viewOf(commands: EngineCommand[]): View | null {
  const last = commands[commands.length - 1];
  if (!last) return null;
  if (last.type === "SELECT_STORYLINE") return { kind: "select", cmd: last };
  if (last.type === "RENDER_BEAT") return { kind: "beat", cmd: last };
  if (last.type === "SHOW_CHOICES") return { kind: "choices", cmd: last };
  if (last.type === "END") return { kind: "end", cmd: last };
  if (last.type === "SHOW_RECAP") return { kind: "recap", cmd: last };
  if (last.type === "SHOW_ROUTE") return { kind: "route", cmd: last };
  return null;
}

/** 拍的入场过渡（fade 交叉淡化 / cut 硬切 / black 黑场） */
export type BeatTransition = Extract<EngineCommand, { type: "RENDER_BEAT" }>["transition"];
