"use client";

/**
 * 画布上的视频节点(指定成片,第 2B 期)从哪来:口上的读拍的 Beat.video,草稿读自己的素材;
 * 文件都在素材库里(上传的、采纳过的 AI 视频),从全项目可引用视频里找地址、名字和文件卡。
 */
import { useMemo } from "react";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";
import type { AssetRef } from "@actiwave/dsl";

export interface BoardVideos {
  fileOf: (ref: AssetRef) => AssetFile | undefined;
  urlOf: (ref: AssetRef) => string | undefined;
  nameOf: (ref: AssetRef) => string | undefined;
}

export function useBoardVideos(projectId: string): BoardVideos {
  const files = useCreatorAssetFiles(projectId, "video");
  return useMemo(() => {
    const list = files.data?.files ?? [];
    const fileOf = (ref: AssetRef) => list.find((f) => f.assetId === ref.assetId && (f.variant ?? undefined) === ref.variant) ?? list.find((f) => f.assetId === ref.assetId);
    return {
      fileOf,
      urlOf: (ref) => fileOf(ref)?.url ?? undefined,
      nameOf: (ref) => fileOf(ref)?.name,
    };
  }, [files.data]);
}
