/**
 * 分镜里引用素材的位置(ADR-080):保存时服务端只对「这次操作新接上的素材」查属于本作品并且可用,
 * 要求按位置不同:拍的视频和待机片段要已就绪、已采纳的视频;配音要已就绪的音频;配乐要已就绪、已采纳的音频(早期作品有用视频封装音频的)。
 */
import type { Shot } from "@actiwave/dsl";

export type AssetUse = "video" | "voice" | "bgm";

export interface ShotAssetUse {
  assetId: string;
  use: AssetUse;
  /** 给人看的位置,报错时用 */
  at: string;
}

export function shotAssetUses(shot: Shot): ShotAssetUse[] {
  const out: ShotAssetUse[] = [];
  shot.beats.forEach((beat, i) => {
    if (beat.video) out.push({ assetId: beat.video.assetId, use: "video", at: `第 ${i + 1} 拍的视频` });
    beat.dialogue.forEach((line, j) => {
      if (line.voice) out.push({ assetId: line.voice.asset.assetId, use: "voice", at: `第 ${i + 1} 拍第 ${j + 1} 句的配音` });
    });
  });
  shot.choices.forEach((choice, i) => {
    choice.idle?.clips.forEach((clip, j) => {
      if ("asset" in clip.src) out.push({ assetId: clip.src.asset.assetId, use: "video", at: `第 ${i + 1} 个选择第 ${j + 1} 段待机片段` });
    });
  });
  shot.echoes?.forEach((echo, i) => {
    if (echo.voice) out.push({ assetId: echo.voice.asset.assetId, use: "voice", at: `第 ${i + 1} 条回响的配音` });
  });
  if (shot.bgm?.asset) out.push({ assetId: shot.bgm.asset.assetId, use: "bgm", at: "本镜配乐" });
  return out;
}
