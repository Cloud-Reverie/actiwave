"use client";

import { useState } from "react";
import { AssetFileCard, assetFileKey } from "@/components/asset-file-card";
import { IMAGE_ACCEPT, VIDEO_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { Loading } from "@/components/loading";
import { Overlay } from "@/components/overlay";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";

/**
 * 选图浮层(ADR-025):实体卡槽位换图用,居中大浮层,4 列卡片网格。
 * 数据 = 全项目可引用图片(上传 + AI 生成已采纳,卡片带库内路径);
 * 选中后由调用方弹确认框,本组件只负责「选」。
 * 可直接上传(按钮或拖入,存到项目资产库根目录):新传的排在最前;只传一张时直接进入确认。
 * 经 Overlay 挂到 body:调用方常在侧边面板里,面板滑入动画的 transform 会让 fixed 遮罩只占面板宽度(P-76)。
 * kind = video 时选视频(分镜画布的指定成片,第 2B 期):列全项目可引用视频,上传只收 MP4(H.264,80MB 以内)。
 */
export function AssetPickerOverlay({
  projectId,
  slotName,
  title,
  hint,
  kind = "image",
  onClose,
  onPick,
}: {
  projectId: string;
  /** 正在换图的目标槽位(标题展示) */
  slotName?: string;
  /** 不是换槽位图时的标题和说明(分镜画布从素材库选图) */
  title?: string;
  hint?: string;
  kind?: "image" | "video";
  onClose: () => void;
  onPick: (file: AssetFile) => void;
}) {
  const { data, isLoading } = useCreatorAssetFiles(projectId, kind);
  const video = kind === "video";
  const noun = video ? "视频" : "图片";
  const [fresh, setFresh] = useState<string[]>([]);
  const keyOf = assetFileKey;
  const files = [...(data?.files ?? [])].sort(
    (a, b) =>
      Number(fresh.includes(keyOf(b))) - Number(fresh.includes(keyOf(a))),
  );
  const uploader = useAssetUploader({
    projectId,
    accept: video ? VIDEO_ACCEPT : IMAGE_ACCEPT,
    multiple: !video,
    onUploaded: (uploaded) => {
      setFresh(uploaded.map(keyOf));
      if (uploaded.length === 1) onPick(uploaded[0]!);
    },
  });

  return (
    <Overlay onClose={onClose}>
      <div className="asset-picker-mask" role="presentation" onClick={onClose}>
        <div
          className={`asset-picker${uploader.dragging ? " dragging" : ""}`}
          {...uploader.dropProps}
          role="dialog"
          aria-modal="true"
          aria-label={`选择${noun}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="app-modal-head">
            <h4>
              {title ?? `选择${noun} · 槽位「${slotName ?? ""}」`}
              <span className="hint" style={{ marginLeft: 8, fontWeight: 400 }}>
                上传与 AI 生成，共 {files.length} {video ? "段" : "张"}
              </span>
            </h4>
            <div className="asset-picker-tools">
              {uploader.button(`上传${noun}`, "button-link")}
              <button
                type="button"
                className="side-sheet-close"
                aria-label="关闭"
                onClick={onClose}
              >
                ✕
              </button>
            </div>
          </div>
          <p className="asset-picker-hint">
            {uploader.dragging
              ? "松开即可上传到资产库"
              : (hint ?? `选中后需确认才会切换槽位图。也可以把${noun}直接拖进来上传。`)}
          </p>
          {uploader.error && <p className="form-error">{uploader.error}</p>}
          <div className="asset-picker-scroll">
            {isLoading ? (
              <Loading />
            ) : files.length > 0 ? (
              <div className="asset-grid asset-picker-grid">
                {files.map((f) => (
                  <AssetFileCard
                    key={assetFileKey(f)}
                    file={f}
                    fresh={fresh.includes(assetFileKey(f))}
                    onClick={() => onPick(f)}
                  />
                ))}
              </div>
            ) : video ? (
              <p className="hint">还没有可选视频：点右上角「上传视频」或把 MP4 拖进来，也可以在任务队列采纳 AI 生成的视频。</p>
            ) : (
              <p className="hint">
                还没有可选图片：点右上角「上传图片」或把图片拖进来，也可以在任务队列采纳
                AI 生成图。
              </p>
            )}
          </div>
        </div>
      </div>
    </Overlay>
  );
}
