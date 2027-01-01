/**
 * 分镜里引用素材的位置(ADR-080):保存时服务端只对「这次操作新接上的素材」查属于本作品并且可用,
 * 要求按位置不同:拍的视频和待机片段要已就绪、在素材库里的视频(拍的视频生成好就在);配音要已就绪的音频;配乐和拍的声音要已就绪、已采纳的音频(早期作品有用视频封装音频的配乐);
 * 画布板上的图(上传或素材库的图、AI 图片节点挑中的那张)要本作品已就绪的图片,和生成接口收图的规矩一样(assertUsableImage);
 * 画布板上还没指定给哪一拍的视频要已就绪的视频。
 */
import type { Shot } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";

export type AssetUse = "video" | "voice" | "bgm" | "sound" | "image" | "boardVideo";

export interface ShotAssetUse {
  assetId: string;
  use: AssetUse;
  /** 给人看的位置,报错时用 */
  at: string;
}

export function shotAssetUses(shot: Shot | ShotDoc): ShotAssetUse[] {
  const out: ShotAssetUse[] = [];
  shot.beats.forEach((beat, i) => {
    if (beat.video) out.push({ assetId: beat.video.assetId, use: "video", at: `第 ${i + 1} 拍的视频` });
    if (beat.sound) out.push({ assetId: beat.sound.assetId, use: "sound", at: `第 ${i + 1} 拍的声音` });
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
  if ("board" in shot) {
    shot.board.nodes.forEach((n, i) => {
      if (n.kind === "image") out.push({ assetId: n.asset.assetId, use: "image", at: `画布上第 ${i + 1} 个图片节点的文件` });
      else if (n.kind === "video") out.push({ assetId: n.asset.assetId, use: "boardVideo", at: `画布上第 ${i + 1} 个视频节点的文件` });
      else if (n.picked) out.push({ assetId: n.picked.assetId, use: "image", at: `画布上第 ${i + 1} 个 AI 图片节点挑中的图` });
    });
  }
  return out;
}
