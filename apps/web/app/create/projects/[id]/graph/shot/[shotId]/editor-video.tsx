"use client";

/**
 * 视频节点的编辑器(方案「指定成片：这一拍直接播的视频」,第 2B 期,880):主体是能播的大视频;详情是用在哪一拍、来源、
 * 时长、尺寸、大小(只读)。主操作「替换文件」在页脚(口上的改 Beat.video,草稿改自己的素材;页面负责打开素材库)。
 * 「封面取哪一帧」第一批不做,缩略图取视频第一帧。
 */
import { useEffect, useMemo, useState } from "react";
import { videoNodeAsset, wiredVideoBeat, type ShotDoc } from "@actiwave/canvas-model";
import { LowList, type LowRow } from "@/components/editor-modal/parts";
import { Columns, useEditorEnv } from "./editor-kit";

const sizeText = (bytes: number | null) => (bytes === null ? "—" : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** 视频节点要显示的东西(弹层和手机版共用);null = 节点不在了 */
export function useVideoFile(nodeId: string) {
  const env = useEditorEnv();
  const doc = env.shot as ShotDoc;
  const asset = "board" in doc ? videoNodeAsset(doc, nodeId) : undefined;
  const url = asset ? env.board.videos.urlOf(asset) : undefined;
  const file = useMemo(() => (asset ? env.board.videos.fileOf(asset) : undefined), [env.board.videos, asset]);
  const [meta, setMeta] = useState<{ w: number; h: number; sec: number } | null>(null);
  useEffect(() => setMeta(null), [url]);
  if (!asset) return null;
  const beatId = wiredVideoBeat(nodeId);
  const beatNo = beatId !== undefined ? doc.beats.findIndex((b) => b.id === beatId) + 1 : 0;
  const rows: LowRow[] = [
    { key: "use", label: "用在", value: beatNo > 0 ? `第 ${beatNo} 拍的指定成片` : "还没指定给哪一拍（草稿）" },
    { key: "source", label: "来源", value: file ? `${file.source === "ai" ? "AI 生成" : "上传"} · ${file.path}` : "素材库里找不到这段视频" },
    { key: "duration", label: "时长", value: meta ? `${Number(meta.sec.toFixed(1))} 秒` : "—" },
    { key: "dims", label: "尺寸", value: meta ? `${meta.w} × ${meta.h}` : "—" },
    { key: "size", label: "大小", value: sizeText(file?.size ?? null) },
  ];
  return { url, file, rows, setMeta, beatNo };
}

export function VideoEditor({ nodeId }: { nodeId: string }) {
  const view = useVideoFile(nodeId);
  if (!view) return <Columns body={<p className="shc-hint-text">这个节点已经不在画布上了。</p>} />;
  const { url, file, rows, setMeta } = view;
  return (
    <Columns
      body={
        <div className="shc-preview">
          {url ? (
            <video
              className="shc-preview-media contain"
              src={url}
              controls
              playsInline
              preload="metadata"
              aria-label={file?.name ?? "视频"}
              onLoadedMetadata={(e) => setMeta({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight, sec: e.currentTarget.duration })}
            />
          ) : (
            <div className="shc-preview-empty">视频读不到：素材可能删了，换一段</div>
          )}
        </div>
      }
      low={<LowList title="详情" rows={rows} />}
    />
  );
}
