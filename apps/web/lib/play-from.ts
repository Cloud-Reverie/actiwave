/**
 * 从某一章开始的试玩(ADR-097 第三期):章节路线页备好那一刻的状态,试玩页拿来直接开玩。
 * 只放在这个标签页里(sessionStorage),刷新还在;换了别的开头就盖掉。
 */
import type { EngineState } from "@actiwave/runtime-core";

export interface PlayFrom {
  /** 从哪里开始的,给创作者看:章名,或「选路」 */
  label: string;
  /** 玩完、不玩了回到哪里 */
  back: string;
  state: EngineState;
}

const keyOf = (projectId: string) => `actiwave.play-from.${projectId}`;

/** 备好,返回试玩页的地址 */
export function setPlayFrom(projectId: string, from: PlayFrom): string {
  sessionStorage.setItem(keyOf(projectId), JSON.stringify(from));
  return `/create/projects/${projectId}/play?from=route`;
}

export function getPlayFrom(projectId: string): PlayFrom | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(keyOf(projectId)) ?? "null") as PlayFrom | null;
    return raw && typeof raw.label === "string" && typeof raw.back === "string" && raw.state?.schemaVersion === 1 ? raw : null;
  } catch {
    return null;
  }
}
