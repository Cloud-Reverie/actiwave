import { WORK_STEP_VALUES, type WorkProgress, type WorkStepKey } from "./creator";

/**
 * 作品进度变成五步和「下一步」(ADR-093):只看作品里真实有的东西。
 * 一步算做完,要它自己的条件够了、前面几步也都过了(不会出现第 2 步没做完、第 3 步已经打勾)。
 */
export interface WorkCounts {
  characters: number;
  /** 有定妆照或主图的人物 */
  looks: number;
  beats: number;
  /** 有画面的拍:有首帧,或者有视频 */
  framed: number;
  filmed: number;
  /** 正在出首帧、正在做视频的拍 */
  frameBusy: number;
  videoBusy: number;
}

export function workCounts(p: Pick<WorkProgress, "characters" | "shots">): WorkCounts {
  const beats = p.shots.flatMap((s) => s.beats);
  return {
    characters: p.characters.length,
    looks: p.characters.filter((c) => c.ready).length,
    beats: beats.length,
    framed: beats.filter((b) => b.frameUrl || b.video).length,
    filmed: beats.filter((b) => b.video).length,
    frameBusy: beats.filter((b) => b.busy === "frame").length,
    videoBusy: beats.filter((b) => b.busy === "video").length,
  };
}

export type WorkStepState = "done" | "skipped" | "current" | "todo";

export interface WorkSteps {
  counts: WorkCounts;
  /** 现在该做哪一步:story = 还没有分镜,先写故事;null = 都做完了,已经发布的就是现在这样 */
  current: WorkStepKey | "story" | null;
  steps: Array<{ key: WorkStepKey; state: WorkStepState }>;
}

export function workSteps(p: WorkProgress): WorkSteps {
  const counts = workCounts(p);
  const allFramed = counts.beats > 0 && counts.framed === counts.beats;
  const met: Record<WorkStepKey, WorkStepState | null> = {
    // 首帧已经齐了,再回头定长相就得全部重出,不再催
    looks: counts.looks === counts.characters || (allFramed && counts.looks > 0) ? "done" : p.skipped.includes("looks") || allFramed ? "skipped" : null,
    frames: allFramed ? "done" : null,
    // 做了几拍视频就算过了(剩下的拍玩家看首帧);还在生成时等它出完
    videos: counts.videoBusy > 0 ? null : counts.filmed > 0 ? "done" : p.skipped.includes("videos") ? "skipped" : null,
    playtest: p.playtest === "fresh" ? "done" : null,
    publish: p.published && !p.published.changed ? "done" : null,
  };
  const current = counts.beats === 0 ? "story" : WORK_STEP_VALUES.find((k) => met[k] === null) ?? null;
  const at = current === null ? WORK_STEP_VALUES.length : current === "story" ? -1 : WORK_STEP_VALUES.indexOf(current);
  return {
    counts,
    current,
    steps: WORK_STEP_VALUES.map((key, i) => ({ key, state: i < at ? met[key]! : i === at ? "current" : "todo" })),
  };
}
