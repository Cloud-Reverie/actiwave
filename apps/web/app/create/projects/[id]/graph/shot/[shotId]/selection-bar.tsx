"use client";

/**
 * 选中浮条(方案「分镜画布新布局」):单击节点只选中,画布底部中间出现这条,常用的小改动不用开弹层。
 * 节拍:预览、时长;选择:选项数;传送门:进入那一镜;引用:去原处编辑。右边是「编辑 ↵」。
 * 删除要点两次(第二次是「确认删除」);删完底部提示条带「撤销」。生成在第 2B 期接上。
 */
import Link from "next/link";
import { useState } from "react";
import type { Shot } from "@actiwave/dsl";
import { KINDS, editableIn } from "@actiwave/canvas-model";
import { firstFrameSrc } from "@/lib/video-first-frame";
import type { BeatMedia } from "./beat-media";
import type { PlacedNode } from "./shot-layout";

const STEP_MS = 500;

export function SelectionBar({
  placed,
  shot,
  media,
  lockReason,
  confirmDelete,
  onConfirmDelete,
  onDelete,
  onDuration,
  onEdit,
  readOnly = false,
  onEnterShot,
  projectId,
  entityType,
}: {
  placed: PlacedNode;
  shot: Shot;
  media?: BeatMedia;
  lockReason: string | null;
  confirmDelete: boolean;
  onConfirmDelete: (on: boolean) => void;
  onDelete: () => void;
  onDuration: (beatId: string, ms: number) => void;
  /** 没有编辑器的节点不给 */
  onEdit?: () => void;
  /** 手机上只看不改(第 6 期之前):只显示时长,不给加减和删除,「编辑」写成「详情」 */
  readOnly?: boolean;
  onEnterShot: (shotId: string) => void;
  projectId: string;
  /** 设定的类型(人物与场景页按类型分页) */
  entityType?: string;
}) {
  const ref = placed.node.ref;
  const [playing, setPlaying] = useState(false);
  const locked = lockReason !== null;
  const beat = ref.kind === "beat" ? shot.beats.find((b) => b.id === ref.id) : undefined;
  const beatNo = beat ? shot.beats.indexOf(beat) + 1 : 0;
  const card = ref.kind === "choice" ? shot.choices.find((c) => c.id === ref.id) : undefined;
  const deletable = ref.kind === "beat" || ref.kind === "choice" || ref.kind === "image" || ref.kind === "video";
  const editable = editableIn("shot", ref.kind);
  const title = beat ? `第 ${beatNo} 拍` : placed.node.label;
  const kindLabel = ref.kind === "shot" ? (placed.node.band === "entry" ? "入口" : "出口") : KINDS[ref.kind].label;

  return (
    <div className="shc-selbar isl" role="toolbar" aria-label={`选中的${kindLabel}`}>
      {playing && media?.videoUrl && (
        <div className="shc-selbar-preview">
          <video src={firstFrameSrc(media.videoUrl)} controls autoPlay playsInline />
        </div>
      )}
      <span className={`shc-kind-chip kind-${ref.kind}`}>{kindLabel}</span>
      <strong className="shc-selbar-title">{title}</strong>
      {beat && (
        <>
          {media?.videoUrl && (
            <button type="button" className="isl-btn" aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
              {playing ? "收起预览" : "预览"}
            </button>
          )}
          {readOnly ? (
            <span className="shc-selbar-meta">{Number((beat.durationMs / 1000).toFixed(1))} 秒</span>
          ) : (
            <span className="shc-stepper" role="group" aria-label="时长">
              <button
                type="button"
                className="isl-btn icon-only"
                aria-label="缩短半秒"
                disabled={locked || beat.durationMs <= STEP_MS}
                title={lockReason ?? undefined}
                onClick={() => onDuration(beat.id, beat.durationMs - STEP_MS)}
              >
                −
              </button>
              <span className="shc-stepper-value">{Number((beat.durationMs / 1000).toFixed(1))} 秒</span>
              <button
                type="button"
                className="isl-btn icon-only"
                aria-label="加长半秒"
                disabled={locked}
                title={lockReason ?? undefined}
                onClick={() => onDuration(beat.id, beat.durationMs + STEP_MS)}
              >
                +
              </button>
            </span>
          )}
        </>
      )}
      {card && <span className="shc-selbar-meta">{card.options.length} 个选项</span>}
      {ref.kind === "shot" && (
        <button type="button" className="isl-btn" onClick={() => onEnterShot(ref.id)}>
          进入那一镜 ›
        </button>
      )}
      {ref.kind === "entity" && (
        <Link className="isl-btn" href={`/create/projects/${projectId}/codex?${entityType ? `type=${entityType}&` : ""}entity=${encodeURIComponent(ref.id)}`}>
          去人物与场景页 ›
        </Link>
      )}
      {ref.kind === "variable" && (
        <Link className="isl-btn" href={`/create/projects/${projectId}`}>
          去作品结构 ›
        </Link>
      )}
      {deletable && !readOnly && (
        <button
          type="button"
          className={`isl-btn${confirmDelete ? " danger" : ""}`}
          disabled={locked}
          title={lockReason ?? undefined}
          onClick={() => (confirmDelete ? onDelete() : onConfirmDelete(true))}
          onBlur={() => onConfirmDelete(false)}
        >
          {confirmDelete ? "确认删除" : "删除"}
        </button>
      )}
      {onEdit && (
        <button type="button" className="isl-btn primary" onClick={onEdit}>
          {editable && !readOnly ? "编辑" : "详情"} {!readOnly && <kbd>↵</kbd>}
        </button>
      )}
    </div>
  );
}
