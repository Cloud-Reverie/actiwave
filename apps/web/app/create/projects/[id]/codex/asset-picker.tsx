"use client";

import Link from "next/link";
import { Loading } from "@/components/loading";
import { Overlay } from "@/components/overlay";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import type { AssetFile } from "@actiwave/api";

/**
 * 选图浮层(ADR-025):实体卡槽位换图用,居中大浮层,4 列卡片网格。
 * 数据 = 全项目可引用图片(上传 + AI 生成已采纳,卡片带库内路径);
 * 选中后由调用方弹确认框,本组件只负责「选」。
 * 经 Overlay 挂到 body:调用方常在侧边面板里,面板滑入动画的 transform 会让 fixed 遮罩只占面板宽度(P-76)。
 */
export function AssetPickerOverlay({
  projectId,
  slotName,
  onClose,
  onPick,
}: {
  projectId: string;
  /** 正在换图的目标槽位(标题展示) */
  slotName: string;
  onClose: () => void;
  onPick: (file: AssetFile) => void;
}) {
  const { data, isLoading } = useCreatorAssetFiles(projectId, "image");
  const files = data?.files ?? [];

  return (
    <Overlay onClose={onClose}>
      <div className="asset-picker-mask" role="presentation" onClick={onClose}>
        <div
          className="asset-picker"
          role="dialog"
          aria-modal="true"
          aria-label="选择图片"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="app-modal-head">
            <h4>
              选择图片 · 槽位「{slotName}」
              <span className="hint" style={{ marginLeft: 8, fontWeight: 400 }}>
                上传与 AI 生成,共 {files.length} 张
              </span>
            </h4>
            <button
              type="button"
              className="side-sheet-close"
              aria-label="关闭"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
          <p className="asset-picker-hint">选中后需确认才会切换槽位图。</p>
          <div className="asset-picker-scroll">
            {isLoading ? (
              <Loading />
            ) : files.length > 0 ? (
              <div className="asset-grid asset-picker-grid">
                {files.map((f) => (
                  <button
                    type="button"
                    key={`${f.assetId}:${f.variant ?? "-"}`}
                    className="asset-file-card pickable"
                    title={f.path}
                    onClick={() => onPick(f)}
                  >
                    {f.url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
                      <img src={f.url} alt={f.name} loading="lazy" />
                    ) : (
                      <span className="asset-file-missing">无预览</span>
                    )}
                    <span className="asset-file-card-caption">
                      <span className="asset-file-name">{f.name}</span>
                      <span className="asset-file-path">{f.path}</span>
                      {f.source === "ai" && (
                        <span className="asset-ai-badge">AI</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="hint">
                还没有可选图片:去<Link href="/create/assets">资产库</Link>
                上传,或在任务队列采纳 AI 生成图。
              </p>
            )}
          </div>
        </div>
      </div>
    </Overlay>
  );
}
