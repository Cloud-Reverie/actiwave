"use client";

import type { AssetFile } from "@actiwave/api";
import { startAssetDrag } from "@/lib/asset-drag";

/** 文件卡唯一键(图组文件按 variant 区分) */
export const assetFileKey = (f: AssetFile) => `${f.assetId}:${f.variant ?? "-"}`;

/**
 * 紧凑文件卡(选图浮层、编辑器资产栏共用):缩略图 + 名称 + 库内路径 + AI 角标。
 * draggable 时可拖到槽位 / 拍上(ADR-051)。
 */
export function AssetFileCard({
  file,
  fresh,
  draggable,
  selected,
  onClick,
}: {
  file: AssetFile;
  fresh?: boolean;
  draggable?: boolean;
  /** 点选放置中被拿起的卡(ADR-052) */
  selected?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`asset-file-card pickable${fresh ? " fresh" : ""}${selected ? " selected" : ""}`}
      title={draggable ? `${file.path}（拖到人物、场景的图或分镜画面上，也可以先点它，再点要放的地方）` : file.path}
      aria-pressed={selected === undefined ? undefined : selected}
      draggable={draggable}
      onDragStart={draggable ? (e) => startAssetDrag(e, file) : undefined}
      onClick={onClick}
    >
      {file.kind === "video" && file.url ? (
        <video src={file.url} muted playsInline preload="metadata" draggable={false} />
      ) : file.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
        <img src={file.url} alt={file.name} loading="lazy" draggable={false} />
      ) : (
        <span className="asset-file-missing">无预览</span>
      )}
      <span className="asset-file-card-caption">
        <span className="asset-file-name">{file.name}</span>
        <span className="asset-file-path">{file.path}</span>
        {file.kind === "video" && <span className="asset-kind-badge">视频</span>}
        {file.source === "ai" && <span className="asset-ai-badge">AI</span>}
      </span>
    </button>
  );
}
