"use client";
/**
 * 素材的语言版本(ADR-074):给一个资产挑这种语言下换上的版本(从本作资产里选,或当场上传)。
 * 挂在资产上,作品里所有用到这个资产的地方(封面、标题图、拍视频、设定集图…)在这种语言下一起换。
 * 翻译页「素材」一节与资产库共用。
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";
import { IMAGE_ACCEPT, VIDEO_ACCEPT, AUDIO_ACCEPT, useAssetUploader } from "./asset-upload";
import { Modal } from "./modal";

export type VariantKind = "image" | "video" | "audio";

const ACCEPT: Record<VariantKind, string> = { image: IMAGE_ACCEPT, video: VIDEO_ACCEPT, audio: AUDIO_ACCEPT };
const KIND_NAME: Record<VariantKind, string> = { image: "图片", video: "视频", audio: "音频" };

/** 缩略图:图片直接显示,视频取第一帧,音频只显示名字 */
export function AssetThumb({ kind, url, name }: { kind: VariantKind | "other"; url: string | null; name: string }) {
  if (!url) return <span className="variant-thumb empty">{name}</span>;
  if (kind === "image")
    // eslint-disable-next-line @next/next/no-img-element -- 本地存储/CDN 直出
    return <img className="variant-thumb" src={url} alt={name} loading="lazy" />;
  if (kind === "video") return <video className="variant-thumb" src={`${url}#t=0.1`} preload="metadata" muted playsInline aria-label={name} />;
  return <span className="variant-thumb audio">♪ {name}</span>;
}

export function AssetVariantPicker({
  projectId,
  kind,
  assetId,
  assetName,
  current,
  speech,
  langLabel,
  onPick,
  onClose,
}: {
  projectId: string;
  kind: VariantKind;
  /** 原资产 */
  assetId: string;
  assetName: string;
  /** 现在挂的语言版本 */
  current: string | null;
  speech: boolean;
  /** 「英文版」 */
  langLabel: string;
  /** variant 为 null = 不用语言版本(玩家看到原素材) */
  onPick: (variant: string | null, speech: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const files = useQuery({
    queryKey: ["creator", "projects", projectId, "asset-files", kind],
    queryFn: () => api.creatorAssetFiles(projectId, kind),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [withSpeech, setWithSpeech] = useState(speech);
  const pick = async (variant: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await onPick(variant, kind === "video" && variant ? withSpeech : false);
      onClose();
    } catch (err) {
      setError((err as Error).message || "保存失败");
    } finally {
      setBusy(false);
    }
  };
  const uploader = useAssetUploader({
    projectId,
    accept: ACCEPT[kind],
    multiple: false,
    onUploaded: (list: AssetFile[]) => {
      void files.refetch();
      const f = list[0];
      if (f) void pick(f.assetId);
    },
  });
  // 图组资产只出首张(同发布页封面选择)
  const options = (files.data?.files ?? []).filter((f, i, arr) => f.assetId !== assetId && arr.findIndex((x) => x.assetId === f.assetId) === i);

  return (
    <Modal title={`「${assetName}」的${langLabel}`} onClose={onClose} width={640}>
      <p className="graph-panel-hint">
        挑一个{KIND_NAME[kind]}当{langLabel}:作品里所有用到「{assetName}」的地方,在这种语言下都换成它。不选 = 和原文一样。
      </p>
      {kind === "video" ? (
        <label className="publish-remix variant-speech">
          <input type="checkbox" checked={withSpeech} disabled={busy} onChange={(e) => setWithSpeech(e.target.checked)} />
          <span>
            这个版本带{langLabel.replace(/版$/, "")}人声<small>带人声的视频跟着播放器的「配音」设置走;画面里有字的版本不勾。</small>
          </span>
        </label>
      ) : null}
      <div className="variant-grid" {...uploader.dropProps}>
        <button type="button" className={`variant-cell${current === null ? " selected" : ""}`} disabled={busy} onClick={() => void pick(null)}>
          <span className="variant-thumb empty">和原文一样</span>
        </button>
        {options.map((f) => (
          <button
            type="button"
            key={f.assetId}
            className={`variant-cell${current === f.assetId ? " selected" : ""}`}
            disabled={busy}
            title={f.path}
            onClick={() => void pick(f.assetId)}
          >
            <AssetThumb kind={f.kind} url={f.url} name={f.name} />
            <span className="variant-name">{f.name}</span>
          </button>
        ))}
      </div>
      {files.isLoading ? <p className="graph-panel-hint">正在读素材…</p> : null}
      <div className="variant-foot">
        {uploader.button(`上传新的${KIND_NAME[kind]}`, "graph-btn")}
        {uploader.error ? <span className="form-error">{uploader.error}</span> : null}
        {error ? <span className="form-error">{error}</span> : null}
      </div>
    </Modal>
  );
}
