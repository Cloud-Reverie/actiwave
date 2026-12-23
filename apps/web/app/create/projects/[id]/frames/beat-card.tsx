"use client";

/**
 * 「画面与视频」里的一拍:状态、画面(有视频时点一下就地播放)、最新一轮的候选(点一张换上)、写的内容和这一拍能做的事。
 * 挑拍模式下整张卡片是一个勾选框,不出按钮。
 */
import Link from "next/link";
import { useState } from "react";
import type { FrameWallAsset, FrameWallItem } from "@actiwave/api";
import { IconPlay } from "@/components/icons";
import { canFrame, canVideo, frameBusy, hasNewRound, mediaChip, mediaError, mediaStage, pickedId, readableText } from "@/lib/media-wall";
import { shotPageHref } from "../graph/shot/[shotId]/canvas-url";

/** 在画布里打开:首帧口上是图片节点就打开那个节点,否则打开这一拍 */
function editHref(projectId: string, i: FrameWallItem): string {
  const ref = i.first.kind === "ai" || i.first.kind === "file" ? `image:${i.first.nodeId}` : `beat:${i.beatId}`;
  return `${shotPageHref(projectId, i.shotId)}?node=${ref}&edit=${ref}`;
}

/** 画面从哪儿来,或者视频有多长 */
function sourceText(i: FrameWallItem): string {
  if (i.playing) return `${Math.round(i.durationMs / 100) / 10} 秒`;
  if (i.first.kind === "file") return "上传的图";
  if (i.first.kind === "entity") return `${i.first.name}的设定图`;
  const at = i.candidates.findIndex((c) => c.id === pickedId(i));
  if (at >= 0) return `第 ${at + 1} 张`;
  return pickedId(i) && i.candidates.length > 0 ? "上一轮的图" : "";
}

export function BeatCard({
  projectId,
  item: i,
  disabled,
  swapping,
  onSwap,
  onFrame,
  onVideo,
  picking,
}: {
  projectId: string;
  item: FrameWallItem;
  disabled: boolean;
  /** 正在换上的那张候选 */
  swapping: string | null;
  onSwap: (assetId: string) => void;
  onFrame: () => void;
  onVideo: () => void;
  /** 挑拍模式:勾没勾上 */
  picking?: { on: boolean; toggle: () => void };
}) {
  const [playing, setPlaying] = useState<string | null>(null);
  const stage = mediaStage(i);
  const chip = mediaChip(i);
  const error = mediaError(i);
  const name = `第 ${i.beatIndex + 1} 拍`;
  const videoUrl = i.playing?.url ?? null;
  const source = sourceText(i);
  // 只有一张、用着的就是它时不必铺出来
  const strip = i.candidates.length > 1 || (i.candidates.length === 1 && i.candidates[0]!.id !== pickedId(i)) ? i.candidates : [];

  const body = (
    <>
      <header className="media-card-head">
        {picking ? (
          <label>
            <input type="checkbox" checked={picking.on} onChange={picking.toggle} />
            {name}
          </label>
        ) : (
          <Link className="media-card-name" href={editHref(projectId, i)} title="在画布里打开这一拍">
            {name}
          </Link>
        )}
        <span className={`media-chip ${chip.tone}`}>{chip.label}</span>
      </header>
      <div className={`media-card-pic${i.frameUrl || videoUrl ? "" : " empty"}`}>
        {videoUrl && playing === videoUrl ? (
          <video src={videoUrl} poster={i.frameUrl ?? undefined} controls autoPlay playsInline />
        ) : i.frameUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
          <img src={i.frameUrl} alt={`${name}的首帧`} loading="lazy" />
        ) : videoUrl ? (
          <video src={videoUrl} preload="metadata" muted playsInline tabIndex={-1} aria-hidden />
        ) : (
          <span>{frameBusy(i) ? "正在出图…" : i.first.kind === "ai" && i.candidates.some((c) => c.status === "ready") ? "出好了，马上换上" : "还没有首帧"}</span>
        )}
        {videoUrl && playing !== videoUrl && !picking && (
          <button type="button" className="media-play" aria-label={`播放${name}的视频`} onClick={() => setPlaying(videoUrl)}>
            <IconPlay size={16} />
          </button>
        )}
      </div>
      {(strip.length > 0 || source) && (
        <div className="media-strip" role="group" aria-label={`${name}的首帧候选`}>
          {strip.map((c, k) => (
            <Candidate key={c.id} c={c} index={k + 1} chosen={c.id === pickedId(i)} busy={swapping === c.id} disabled={swapping !== null || Boolean(picking)} onPick={() => onSwap(c.id)} />
          ))}
          <span>{source}</span>
        </div>
      )}
      <p className="media-card-text" title={readableText(i.description)}>
        {readableText(i.description) || "这一拍还没写内容。"}
      </p>
      {error && <p className="media-card-note error">{error}</p>}
      {hasNewRound(i) && <p className="media-card-note">又出了几张，点一张换上。</p>}
      {i.first.kind === "other" && <p className="media-card-note error">首帧口接的东西拿不到图，去画布里重新接一下。</p>}
      {!picking && (
        <div className="media-card-actions">
          {i.first.kind === "other" ? (
            <Link className="btn btn-secondary btn-sm" href={editHref(projectId, i)}>
              去画布里改
            </Link>
          ) : stage === "missing" ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || !canFrame(i)} onClick={onFrame}>
              {frameBusy(i) ? "正在出图…" : "出首帧"}
            </button>
          ) : (
            <>
              {stage === "framed" && i.first.kind === "ai" && (
                <button type="button" className="btn btn-quiet btn-sm" disabled={disabled || !canFrame(i)} onClick={onFrame}>
                  再出一轮
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || !canVideo(i)} onClick={onVideo}>
                {i.playing ? "重做视频" : "做视频"}
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
  return <article className={`media-card${picking?.on ? " picked" : ""}`}>{body}</article>;
}

function Candidate({ c, index, chosen, busy, disabled, onPick }: { c: FrameWallAsset; index: number; chosen: boolean; busy: boolean; disabled: boolean; onPick: () => void }) {
  if (c.status !== "ready" || !c.url)
    return (
      <span className="media-cand off" title={c.status === "failed" ? (c.error ?? "没出成") : "正在出图"}>
        {c.status === "failed" ? "✕" : "…"}
      </span>
    );
  return (
    <button
      type="button"
      className={`media-cand${chosen ? " chosen" : ""}${busy ? " busy" : ""}`}
      aria-pressed={chosen}
      aria-label={chosen ? `第 ${index} 张，用着的就是它` : `换成第 ${index} 张`}
      title={chosen ? "用着的就是这张" : "点一下换成这张"}
      disabled={disabled || chosen}
      onClick={onPick}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
      <img src={c.url} alt="" loading="lazy" />
    </button>
  );
}
