/**
 * 游玩埋点(ADR-062)的播放器一侧:只把引擎步骤翻成事件,上报由宿主决定(网页播放页传 onTelemetry,
 * 导出 App 不传 = 不上报)。事件不含任何玩家身份,宿主自己加作品、版本、会话 id。
 */
import type { EngineCommand, EngineEvent } from "@actiwave/runtime-core";

/** 播放器自己产生的事件;首屏加载时长由宿主量(它知道页面何时开始取数据) */
export type PlayTelemetryType = "start" | "shot" | "choice" | "ending" | "gallery" | "codex";

export interface PlayTelemetryEvent {
  type: PlayTelemetryType;
  /** 分镜 id、选项 id、结局分镜 id,或 start 的来源(new / resume / replay) */
  key?: string;
  /** 选择卡停留时长,毫秒 */
  ms?: number;
  /** 当时显示的内容语言(ADR-074 第 5 期);播放器发出时补上,作品只有原文时没有 */
  lang?: string;
}

/** 一次引擎步骤产生的事件:做出选择(带停留时长)、进入新分镜(第一拍)、到达结局 */
export function telemetryOfStep(event: EngineEvent | null, commands: readonly EngineCommand[], choiceMs?: number): PlayTelemetryEvent[] {
  const out: PlayTelemetryEvent[] = [];
  if (event?.type === "SELECT_OPTION") out.push({ type: "choice", key: event.optionId, ...(choiceMs !== undefined ? { ms: Math.max(0, Math.round(choiceMs)) } : {}) });
  for (const c of commands) {
    if (c.type === "RENDER_BEAT" && c.beatIndex === 0) out.push({ type: "shot", key: c.shot });
    else if (c.type === "END") out.push({ type: "ending", key: c.endingShot });
  }
  return out;
}

/** 事件补上当时显示的内容语言(ADR-074 第 5 期);作品只有原文(lang 为空)时原样 */
export function withContentLang(events: readonly PlayTelemetryEvent[], lang: string | undefined): PlayTelemetryEvent[] {
  return lang ? events.map((e) => ({ ...e, lang })) : [...events];
}
