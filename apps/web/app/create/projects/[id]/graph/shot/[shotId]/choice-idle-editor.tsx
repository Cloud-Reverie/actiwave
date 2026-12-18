"use client";

/**
 * 选择时的待机画面(ADR-063 C8):选择卡等待期间循环播放的片段。片段取本幕某一拍正在用的视频,
 * 或素材库里的视频;每段可以截一个区间,预览按区间循环。改动是选择卡 idle 字段的一次操作,随分镜页自动保存。
 */
import { useEffect, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { MAX_IDLE_CLIPS, type Beat, type ChoiceIdle, type IdleClip } from "@actiwave/dsl";
import { api } from "@actiwave/api/client";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import { Select } from "@/components/select";
import { setClipRange, suggestIdleClips } from "./idle-clips";

interface Source {
  key: string;
  label: string;
  url?: string;
  /** 拍的分镜时长(秒);视频元数据没到之前拿来当滑块上限 */
  beatSec?: number;
}

const brief = (text: string, n = 14) => {
  const t = text.replace(/@/g, "").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t || "（未写描述）";
};
const keyOf = (clip: IdleClip) => ("beat" in clip.src ? `beat:${clip.src.beat}` : `asset:${clip.src.asset.assetId}`);
const srcOf = (key: string): IdleClip["src"] =>
  key.startsWith("beat:") ? { beat: key.slice(5) } : { asset: { assetId: key.slice(6) } };
const sec = (n: number) => `${n.toFixed(1)} 秒`;

export function ChoiceIdleEditor({
  projectId,
  shotId,
  beats,
  anchorBeat,
  value,
  onChange,
}: {
  projectId: string;
  shotId: string;
  beats: Beat[];
  anchorBeat: string;
  value: ChoiceIdle | undefined;
  onChange: (next: ChoiceIdle | undefined) => void;
}) {
  const clips = value?.clips ?? [];
  const [note, setNote] = useState<string | null>(null);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const videoFiles = useCreatorAssetFiles(projectId, "video");
  const files = (videoFiles.data?.files ?? []).filter((f) => f.url);
  // 拍正在用的视频:拍上引用的优先;null=明确不放视频;缺省沿用这一拍最新的 AI 视频(同分镜工作台)
  const beatAssets = useQueries({
    queries: beats.map((b) => ({
      queryKey: ["creator", "projects", projectId, "beat-preview", shotId, b.id],
      queryFn: () => api.creatorBeatAssets(projectId, shotId, b.id!),
      enabled: Boolean(b.id) && b.video === undefined,
      staleTime: 30_000,
    })),
  });
  const beatUrl = (b: Beat, i: number) =>
    b.video === null
      ? undefined
      : b.video
        ? (files.find((f) => f.assetId === b.video!.assetId)?.url ?? undefined)
        : (beatAssets[i]?.data?.assets.find((a) => a.kind === "video" && a.status === "ready" && a.url)?.url ?? undefined);

  const beatSources: Source[] = beats.flatMap((b, i) =>
    b.id
      ? [{ key: `beat:${b.id}`, label: `第 ${i + 1} 拍${b.id === anchorBeat ? "（选择卡前这一拍）" : ""} · ${brief(b.description)}`, url: beatUrl(b, i), beatSec: b.durationMs / 1000 }]
      : [],
  );
  const sources: Source[] = [
    ...beatSources,
    ...files.map((f) => ({ key: `asset:${f.assetId}`, label: `素材 · ${f.name}`, url: f.url ?? undefined })),
  ];
  const playable = sources.filter((s) => s.url);
  const sourceOf = (key: string) => sources.find((s) => s.key === key);

  const setClips = (next: IdleClip[]) => {
    setNote(null);
    onChange(next.length ? { clips: next } : undefined);
  };
  const patch = (index: number, clip: IdleClip) => setClips(clips.map((c, i) => (i === index ? clip : c)));

  const suggest = () => {
    const next = suggestIdleClips(beats, anchorBeat, (id) => !!sourceOf(`beat:${id}`)?.url);
    if (!next.length) {
      setNote("这一幕的拍还没有视频：先在分镜工作台生成或选用拍视频，也可以直接从素材库挑。");
      return;
    }
    setClips(next);
  };
  const add = () => {
    const first = playable.find((s) => s.key === `beat:${anchorBeat}`) ?? playable[0];
    if (first) setClips([...clips, { src: srcOf(first.key) }]);
  };

  return (
    <div className="graph-panel-field choice-idle">
      待机画面（可选）
      <p className="graph-panel-hint">
        选择卡等着玩家时循环播放这些片段，盖住停住的画面。只有一段时结尾淡回开头；几段时按顺序轮换，每次换段交叉淡化约 0.4 秒。片段静音播放。
      </p>
      {clips.map((clip, i) => {
        const key = keyOf(clip);
        const source = sourceOf(key);
        const duration = (source?.url && durations[source.url]) || source?.beatSec || 10;
        const options = source ? sources : [...sources, { key, label: "beat" in clip.src ? "（这一拍已删除）" : "（素材不可用）" }];
        return (
          <div key={i} className="choice-idle-clip">
            <div className="choice-idle-head">
              <span className="choice-opt-no">{i + 1}</span>
              <Select<string>
                size="sm"
                value={key}
                ariaLabel={`第 ${i + 1} 段待机片段的来源`}
                options={options.map((s) => ({ value: s.key, label: s.url ? s.label : `${s.label}（还没有视频）` }))}
                onChange={(next) => patch(i, { src: srcOf(next) })}
              />
              <button type="button" className="graph-btn ghost" aria-label={`删除第 ${i + 1} 段待机片段`} onClick={() => setClips(clips.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
            {source?.url ? (
              <>
                <ClipPreview
                  url={source.url}
                  from={clip.from}
                  to={clip.to}
                  onDuration={(d) => setDurations((m) => (m[source.url!] === d ? m : { ...m, [source.url!]: d }))}
                />
                <label className="choice-idle-range">
                  <span>开始 {sec(clip.from ?? 0)}</span>
                  <input
                    type="range"
                    min={0}
                    max={duration}
                    step={0.1}
                    value={clip.from ?? 0}
                    aria-label={`第 ${i + 1} 段从第几秒开始`}
                    onChange={(e) => patch(i, setClipRange(clip, "from", Number(e.target.value), duration))}
                  />
                </label>
                <label className="choice-idle-range">
                  <span>结束 {clip.to === undefined ? "到末尾" : sec(clip.to)}</span>
                  <input
                    type="range"
                    min={0}
                    max={duration}
                    step={0.1}
                    value={clip.to ?? duration}
                    aria-label={`第 ${i + 1} 段到第几秒结束`}
                    onChange={(e) => patch(i, setClipRange(clip, "to", Number(e.target.value), duration))}
                  />
                </label>
              </>
            ) : (
              <p className="graph-panel-hint">这一段还没有视频，播放时会跳过；换一个来源或先给这一拍配上视频。</p>
            )}
          </div>
        );
      })}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" disabled={clips.length >= MAX_IDLE_CLIPS || playable.length === 0} onClick={add}>
          ➕ 加一段（最多 {MAX_IDLE_CLIPS}）
        </button>
        <button type="button" className="graph-btn ghost" title="按镜头固定、没有对白、动作少的拍挑一到两段，替换上面的片段" onClick={suggest}>
          推荐片段
        </button>
      </div>
      {note && <p className="graph-panel-hint">{note}</p>}
      <p className="graph-panel-hint dim">推荐按分镜字段挑动得少的拍：选择卡前这一拍取最后三秒，与停住的画面衔接最自然。</p>
    </div>
  );
}

/** 预览:按区间循环(创作端不做交叉淡化,播放器里换段时会淡化) */
function ClipPreview({ url, from, to, onDuration }: { url: string; from?: number; to?: number; onDuration: (sec: number) => void }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const range = useRef({ from, to });
  range.current = { from, to };
  // 拖开始:跳到开始;拖结束:跳到结束前一秒,方便看收尾那一帧
  useEffect(() => {
    const el = ref.current;
    if (el && el.readyState >= 1) el.currentTime = from ?? 0;
  }, [from]);
  useEffect(() => {
    const el = ref.current;
    if (el && el.readyState >= 1 && to !== undefined) el.currentTime = Math.max(from ?? 0, to - 1);
  }, [to]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在结束点变化时跳
  const restart = (el: HTMLVideoElement) => {
    el.currentTime = range.current.from ?? 0;
    void el.play().catch(() => undefined);
  };
  return (
    <video
      ref={(el) => {
        ref.current = el;
        el?.setAttribute("muted", "");
      }}
      className="choice-idle-preview"
      src={url}
      muted
      playsInline
      autoPlay
      preload="metadata"
      onLoadedMetadata={(e) => {
        onDuration(e.currentTarget.duration);
        e.currentTarget.currentTime = range.current.from ?? 0;
      }}
      onTimeUpdate={(e) => {
        const el = e.currentTarget;
        if (el.currentTime >= (range.current.to ?? el.duration) - 0.05) restart(el);
      }}
      onEnded={(e) => restart(e.currentTarget)}
    />
  );
}
