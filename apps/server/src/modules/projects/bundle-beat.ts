import type { Beat } from "@actiwave/dsl";
import type { BundleBeat } from "@actiwave/runtime-core";

/**
 * 发布包里的一拍按白名单组装:只带下面列出的字段,创作端字段(视频提示词,以后的画布板等)不进发布包;
 * 台词不带 id(玩家端按句序对齐配音与译文);声音(sound)的引用不带,组装时解析成 soundUrl。Beat 加了字段要在这里决定带不带。
 */
export function bundleBeat(b: Beat): BundleBeat {
  return {
    id: b.id,
    durationMs: b.durationMs,
    description: b.description,
    shotSize: b.shotSize,
    cameraMove: b.cameraMove,
    lighting: b.lighting,
    dialogue: b.dialogue.map((l) => ({ speaker: l.speaker, text: l.text, ...(l.voice ? { voice: l.voice } : {}) })),
    sfx: b.sfx,
    ...(b.cameraMoveNote !== undefined ? { cameraMoveNote: b.cameraMoveNote } : {}),
    ...(b.transition !== undefined ? { transition: b.transition } : {}),
    ...(b.video !== undefined ? { video: b.video } : {}),
    ...(b.videoMuted ? { videoMuted: b.videoMuted } : {}),
    ...(b.card !== undefined ? { card: b.card } : {}),
  };
}
