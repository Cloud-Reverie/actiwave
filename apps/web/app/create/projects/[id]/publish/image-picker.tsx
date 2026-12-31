"use client";

/** 从作品的图(或视频)里挑一个,或当场上传一个用上;多的时候先露一排,点开看全部 */
import { useState } from "react";
import { IMAGE_ACCEPT, VIDEO_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { IconPublish } from "@/components/icons";

export interface PickImage {
  assetId: string;
  url: string;
  name: string;
}

const FIRST = 5;

export function ImagePicker({
  projectId,
  images,
  value,
  none,
  shape = "cover",
  kind = "image",
  onPick,
  onUploaded,
}: {
  projectId: string;
  images: readonly PickImage[];
  value: string | null;
  /** 「不用」这一项的叫法;选着图时才出现 */
  none: string;
  shape?: "cover" | "title";
  /** video:列的是视频,缩略图是视频的第一个画面 */
  kind?: "image" | "video";
  onPick: (assetId: string | null) => void;
  onUploaded: () => void;
}) {
  const [all, setAll] = useState(false);
  const upload = useAssetUploader({
    projectId,
    accept: kind === "video" ? VIDEO_ACCEPT : IMAGE_ACCEPT,
    multiple: false,
    onUploaded: (files) => {
      onUploaded();
      if (files[0]) onPick(files[0].assetId);
    },
  });
  // 用着的那张永远在第一排
  const chosen = images.find((i) => i.assetId === value);
  const sorted = chosen && images.indexOf(chosen) >= FIRST ? [chosen, ...images.filter((i) => i !== chosen)] : images;
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <div className={`image-picker ${shape}`} {...upload.dropProps}>
      <div className="image-picker-list">
        {shown.map((i) => (
          <button key={i.assetId} type="button" aria-pressed={i.assetId === value} className={i.assetId === value ? "on" : undefined} title={i.name} onClick={() => i.assetId !== value && onPick(i.assetId)}>
            {kind === "video" ? (
              <video src={`${i.url}#t=0.1`} aria-label={i.name} muted playsInline preload="metadata" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
              <img src={i.url} alt={i.name} loading="lazy" />
            )}
          </button>
        ))}
        {upload.button(<><IconPublish size={15} /> 上传</>, "btn btn-secondary btn-sm")}
      </div>
      {(images.length > FIRST || value) && (
        <div className="image-picker-links">
          {images.length > FIRST && (
            <button type="button" className="text-link" onClick={() => setAll((v) => !v)}>
              {all ? "收起" : `看全部 ${images.length} ${kind === "video" ? "段" : "张"}`}
            </button>
          )}
          {value && (
            <button type="button" className="text-link" onClick={() => onPick(null)}>
              {none}
            </button>
          )}
        </div>
      )}
      {upload.error && (
        <p className="form-error" role="alert">
          {upload.error}
        </p>
      )}
    </div>
  );
}
