"use client";

import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { ApiError } from "@actiwave/api/client";
import { useCreatorAssetUpload } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";

/** 图片上传白名单(与服务端 assets.service UPLOAD_RULES 同步) */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

/**
 * 素材上传(资产库页、选图浮层共用):按钮选文件或把文件拖进 dropZone。
 * 上传到项目资产库的指定目录(缺省根目录),成功后回调新文件,失败时在原地显示原因。
 */
export function useAssetUploader({
  projectId,
  folderId,
  accept = IMAGE_ACCEPT,
  onUploaded,
}: {
  projectId: string;
  folderId?: string;
  accept?: string;
  onUploaded?: (files: AssetFile[]) => void;
}) {
  const upload = useCreatorAssetUpload();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const allowed = accept.split(",");

  const send = async (list: File[]) => {
    const files = list.filter((f) => allowed.includes(f.type));
    if (files.length === 0) {
      if (list.length > 0) setError("只支持 PNG、JPG、WebP、GIF 图片");
      return;
    }
    setError(null);
    try {
      const res = await upload.mutateAsync({ id: projectId, files, folderId });
      onUploaded?.(res.files);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "上传失败,请重试");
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
        {upload.isPending ? "上传中…" : label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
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
    error,
    clearError: () => setError(null),
  };
}
