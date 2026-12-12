"use client";

/**
 * 章节卷首图与画卷背景(ADR-064 E7,D9):章节面板里每章一页。
 * 卷首图是回廊章节列表的卡片图:从素材库选,或取本章某一幕的首帧;没设时播放器取本章第一幕首帧。
 * 画卷背景是本章分章画卷的底图,设了就优先于剧情线的(横竖版取法同剧情线);生成按本章各幕拼提示词。
 * 改动先留在章节面板里,随「保存章节」整体写入(同结算);生成的图点「用这张」时先采纳进素材库。
 */
import { useState } from "react";
import type { AssetRef, Chapter, StorylineBackdrop } from "@actiwave/dsl";
import type { ShotSummary, StorylineBackdropView } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { useCreatorAssetWatch } from "@actiwave/api/react";
import { AssetPickerOverlay } from "../codex/asset-picker";
import { chapterOrdinal, coverFrames } from "./chapter-view";
import { BackdropSlots } from "./storyline-backdrop-panel";

/** 资产的预览地址:查询中为 undefined,不可用为 null */
function useAssetUrl(projectId: string, assetId: string | undefined): string | null | undefined {
  const { data, isLoading } = useCreatorAssetWatch(projectId, assetId ?? null);
  if (!assetId) return null;
  if (isLoading) return undefined;
  return data?.status === "ready" ? (data.url ?? null) : null;
}

export function ChapterArtEditor({
  projectId,
  chapter,
  index,
  shots,
  onChange,
  onBack,
}: {
  projectId: string;
  chapter: Chapter;
  /** 章序(从 0 起) */
  index: number;
  /** 分支图接口的全作品分镜表(带所属章节与首帧) */
  shots: ShotSummary[];
  /** 改了卷首图或画卷背景(只带改了的那一项);值为 undefined = 去掉 */
  onChange: (patch: { cover?: AssetRef | undefined } | { backdrop?: StorylineBackdrop | undefined }) => void;
  onBack: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [framesOpen, setFramesOpen] = useState(false);
  const coverUrl = useAssetUrl(projectId, chapter.cover?.assetId);
  const landscapeUrl = useAssetUrl(projectId, chapter.backdrop?.landscape.assetId);
  const portraitUrl = useAssetUrl(projectId, chapter.backdrop?.portrait?.assetId);
  const frames = coverFrames(chapter.id, shots);
  const fromFrame = chapter.cover ? frames.find((f) => f.thumbAsset === chapter.cover!.assetId) : undefined;
  const backdrop: StorylineBackdropView | null = chapter.backdrop
    ? {
        landscape: { assetId: chapter.backdrop.landscape.assetId, url: landscapeUrl ?? null },
        ...(chapter.backdrop.portrait ? { portrait: { assetId: chapter.backdrop.portrait.assetId, url: portraitUrl ?? null } } : {}),
      }
    : null;
  const setCover = (assetId: string | null) => onChange({ cover: assetId ? { assetId } : undefined });

  return (
    <div className="recap-editor chapter-art">
      <div className="recap-editor-head">
        <button type="button" className="graph-btn ghost" onClick={onBack}>
          ← 章节列表
        </button>
        <strong>
          {chapterOrdinal(index + 1)}　{chapter.title} · 卷首图与背景
        </strong>
      </div>

      <section className="backdrop-slot" aria-label="卷首图">
        <div className="backdrop-slot-head">
          <strong>卷首图</strong>
          <span className="graph-panel-hint dim">回廊章节列表的卡片图</span>
        </div>
        {chapter.cover ? (
          coverUrl ? (
            <img className="chapter-art-cover" src={coverUrl} alt={`${chapter.title}的卷首图`} />
          ) : coverUrl === null ? (
            <p className="graph-panel-hint">图片不可用（可能已被删除），换一张或恢复缺省。</p>
          ) : null
        ) : (
          <p className="graph-panel-hint">没设：回廊取本章在这条线上第一幕的首帧。</p>
        )}
        {fromFrame && <p className="graph-panel-hint dim">取自「{fromFrame.title || fromFrame.id}」的首帧</p>}
        <div className="graph-panel-actions">
          <button type="button" className="graph-btn ghost" onClick={() => setPicking(true)}>
            从素材库选
          </button>
          <button type="button" className="graph-btn ghost" aria-expanded={framesOpen} disabled={frames.length === 0} title={frames.length === 0 ? "本章的分镜还没有首帧" : undefined} onClick={() => setFramesOpen((v) => !v)}>
            取某一幕的首帧
          </button>
          {chapter.cover && (
            <button type="button" className="graph-btn ghost" onClick={() => setCover(null)}>
              恢复缺省
            </button>
          )}
        </div>
        {framesOpen && (
          <div className="chapter-art-frames" role="list" aria-label="本章各幕首帧">
            {frames.map((f) => (
              <button
                key={f.id}
                type="button"
                role="listitem"
                className={`chapter-art-frame${chapter.cover?.assetId === f.thumbAsset ? " on" : ""}`}
                aria-pressed={chapter.cover?.assetId === f.thumbAsset}
                onClick={() => {
                  setCover(f.thumbAsset);
                  setFramesOpen(false);
                }}
              >
                <img src={f.thumbUrl} alt="" />
                <span>{f.title || f.id}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="chapter-art-backdrop">
        <strong>画卷背景</strong>
        <BackdropSlots
          projectId={projectId}
          backdrop={backdrop}
          busy={false}
          onApply={(next) => onChange({ backdrop: next ?? undefined })}
          onGenerate={(input) => api.creatorGenerateChapterBackdrop(projectId, chapter.id, input)}
          intro="本章分章画卷的底图：设了就用本章的，没设用剧情线的画卷背景，再没有用主题纹样包的全景。"
          footer="生成按作品画风、本章各幕简介与出现的地点拼提示词，约半分钟一张，走作品的生成额度。设好、换掉或移除都要点下面的「保存章节」才写入。"
          emptyLandscape="还没有本章背景，回廊用剧情线的。"
          emptyPortrait="没有竖版：手机竖屏先用纹样包的竖版，再没有就把本章横版裁切铺满。"
        />
      </div>

      {picking && (
        <AssetPickerOverlay
          projectId={projectId}
          slotName={`${chapter.title}·卷首图`}
          onClose={() => setPicking(false)}
          onPick={(file) => {
            setPicking(false);
            setCover(file.assetId);
          }}
        />
      )}
    </div>
  );
}
