"use client";

import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { ApiError } from "@actiwave/api/client";
import { useCreatorAssetUpload } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";

/** 上传白名单(与服务端 assets.service UPLOAD_RULES 同步) */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
/** 拍视频(ADR-050):只收 H.264 编码的 MP4,单文件 80MB */
export const VIDEO_ACCEPT = "video/mp4";
const VIDEO_MAX_BYTES = 80 * 1024 * 1024;
/** 资产库通用:图片 + 视频 */
export const MEDIA_ACCEPT = `${IMAGE_ACCEPT},${VIDEO_ACCEPT}`;

/**
 * 素材上传(资产库页、选图浮层共用):按钮选文件或把文件拖进 dropZone。
 * 上传到项目资产库的指定目录(缺省根目录),成功后回调新文件,失败时在原地显示原因。
 */
export function useAssetUploader({
  projectId,
  folderId,
  accept = IMAGE_ACCEPT,
  multiple = true,
  onUploaded,
}: {
  projectId: string;
  folderId?: string;
  accept?: string;
  /** false:只取第一个文件(拍视频) */
  multiple?: boolean;
  onUploaded?: (files: AssetFile[]) => void;
}) {
  const upload = useCreatorAssetUpload();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** 上行进度 0~1;不在上传时为 null */
  const [progress, setProgress] = useState<number | null>(null);
  const allowed = accept.split(",");
  const typeHint =
    accept === VIDEO_ACCEPT
      ? "只支持 MP4 视频(H.264 编码)"
      : accept === IMAGE_ACCEPT
        ? "只支持 PNG、JPG、WebP、GIF 图片"
        : "只支持 PNG、JPG、WebP、GIF 图片或 MP4(H.264)视频";

  const send = async (list: File[]) => {
    let files = list.filter((f) => allowed.includes(f.type));
    if (!multiple) files = files.slice(0, 1);
    if (files.length === 0) {
      if (list.length > 0) setError(typeHint);
      return;
    }
    if (files.some((f) => f.type === VIDEO_ACCEPT && f.size > VIDEO_MAX_BYTES)) {
      setError("视频超过 80MB,请压缩后再上传");
      return;
    }
    setError(null);
    setProgress(0);
    try {
      const res = await upload.mutateAsync({ id: projectId, files, folderId, onProgress: setProgress });
      onUploaded?.(res.files);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "上传失败,请重试");
    } finally {
      setProgress(null);
    }
  };

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(false);
      void send(Array.from(e.dataTransfer.files));
    },
  };

  const button = (label: ReactNode = "上传图片", className = "button-link") => (
    <>
      <button
        type="button"
        className={className}
        onClick={() => input.current?.click()}
        disabled={upload.isPending}
      >
        {upload.isPending
          ? progress !== null && progress > 0
            ? `上传中 ${Math.round(progress * 100)}%`
            : "上传中…"
          : label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          void send(Array.from(e.target.files ?? []));
          e.target.value = ""; // 允许连续选同一文件
        }}
      />
    </>
  );

  return {
    button,
    dropProps,
    dragging,
    uploading: upload.isPending,
    progress,
    error,
    clearError: () => setError(null),
  };
}
