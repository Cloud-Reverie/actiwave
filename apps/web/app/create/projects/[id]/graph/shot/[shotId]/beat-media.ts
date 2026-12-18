"use client";

/**
 * 节拍卡上的画面与状态:读首帧墙(一拍一行,带首帧口上的图、那个 AI 节点最新一轮候选和视频的状态,
 * 有进行中的任务时自己刷新),拍上指定的视频从素材文件里找地址。
 * 缩略图 = 视频的第一帧,没有视频时用首帧口上的图(方案「首帧墙、缩略图与卷首图」)。
 */
import { useMemo } from "react";
import { useCreatorAssetFiles, useCreatorFrameWall } from "@actiwave/api/react";
import type { FrameWallItem } from "@actiwave/api";
import type { Beat, Shot } from "@actiwave/dsl";

/** 无画面、首帧待挑、有首帧(等出视频)、生成中、已就绪;需重新配音另算(看台词) */
export type BeatMediaStatus = "none" | "pick" | "frame" | "busy" | "ready";

export const BEAT_STATUS_LABEL: Record<BeatMediaStatus, string> = {
  none: "无画面",
  pick: "首帧待挑",
  frame: "有首帧",
  busy: "生成中",
  ready: "已就绪",
};

export interface BeatMedia {
  status: BeatMediaStatus;
  /** 视频地址(有就播这个) */
  videoUrl?: string;
  /** 首帧图 */
  frameUrl?: string;
}

const busy = (s: string | undefined) => s === "pending" || s === "generating";

export function beatMediaOf(beat: Beat, item: FrameWallItem | undefined, videoUrlOf: (assetId: string) => string | undefined): BeatMedia {
  const frame = item?.frameUrl ?? undefined;
  // 拍上指定的视频优先;null = 明确不放视频;缺省 = 最新的 AI 视频
  const video =
    beat.video === null ? undefined
      : beat.video ? videoUrlOf(beat.video.assetId)
        : item?.video?.status === "ready" ? item.video.url ?? undefined : undefined;
  const generating = busy(item?.video?.status) || (item?.candidates ?? []).some((c) => busy(c.status));
  // 首帧口上的 AI 节点出了图还没挑
  const unpicked = item?.first.kind === "ai" && !item.first.picked && item.candidates.some((c) => c.status === "ready");
  const status: BeatMediaStatus = generating ? "busy"
    : video ? "ready"
      : frame ? "frame"
        : unpicked ? "pick"
          : "none";
  return { status, ...(video ? { videoUrl: video } : {}), ...(frame ? { frameUrl: frame } : {}) };
}

/** 台词改过、配音还是旧的那几句 */
export function staleVoices(beat: Beat): number {
  return beat.dialogue.filter((l) => l.voice && l.voice.text !== l.text).length;
}

export function useBeatMedia(projectId: string, shot: Shot | undefined): ReadonlyMap<string, BeatMedia> {
  const wall = useCreatorFrameWall(projectId);
  const needFiles = Boolean(shot?.beats.some((b) => b.video));
  const files = useCreatorAssetFiles(needFiles ? projectId : "", "video");
  return useMemo(() => {
    const out = new Map<string, BeatMedia>();
    if (!shot) return out;
    const items = new Map((wall.data?.items ?? []).filter((i) => i.shotId === shot.id).map((i) => [i.beatId, i]));
    const urlOf = (assetId: string) => files.data?.files.find((f) => f.assetId === assetId)?.url ?? undefined;
    for (const b of shot.beats) out.set(b.id, beatMediaOf(b, items.get(b.id), urlOf));
    return out;
  }, [shot, wall.data, files.data]);
}
