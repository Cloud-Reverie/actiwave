"use client";
import { useEffect, useRef, useState } from "react";
import type { PlayIdleClip } from "@actiwave/runtime-core";
import { useS } from "../styles-context";

/** 片段之间（和单段回到开头时）交叉淡化的时长（ADR-063 D1） */
export const IDLE_FADE_MS = 400;
/** 夹到视频时长以后短于这个就用整段，避免几帧来回闪 */
const MIN_WINDOW_S = 0.5;

/** 片段在视频里实际播放的区间：from/to 按视频时长夹住；时长未知时原样，区间太短时用整段 */
export function idleWindow(clip: PlayIdleClip, duration: number): { start: number; end: number } {
  if (!Number.isFinite(duration) || duration <= 0) return { start: Math.max(clip.from ?? 0, 0), end: clip.to ?? Infinity };
  const start = Math.min(Math.max(clip.from ?? 0, 0), duration);
  const end = Math.min(Math.max(clip.to ?? duration, 0), duration);
  return end - start >= MIN_WINDOW_S ? { start, end } : { start: 0, end: duration };
}

/** 开始淡到下一段的时刻：结束前一个淡化时长；区间不到两个淡化时长时取中点 */
export function idleFadeAt(w: { start: number; end: number }): number {
  return w.end - Math.min(IDLE_FADE_MS / 1000, (w.end - w.start) / 2);
}

export const nextIdleIndex = (index: number, count: number) => (count > 0 ? (index + 1) % count : 0);

type Slot = { index: number; src: string };

/**
 * 选择时的待机画面（ADR-063 C8）：选择卡等待期间循环播放作者挑的片段，盖在停帧画面上。
 * 两个 video 轮流：一个在播，另一个停在下一段的起点；快到结尾时交叉淡化过去（只有一段时淡回它自己的开头）。
 * 静音播放；暂停或设置页开着时停下。第一段真正开播前整层透明，起播被拒时玩家看到的仍是停帧画面。
 * visible 为 false 时淡出（离开选择卡），由父级在淡出后卸载。
 */
export function IdleLoop({
  clips,
  srcOf,
  visible,
  halted,
}: {
  clips: PlayIdleClip[];
  /** 原始地址 → 预载好的 Blob 地址（没有就原样）；每段换进槽位时取一次，播放中不换 src */
  srcOf: (url: string) => string;
  visible: boolean;
  halted: boolean;
}) {
  const s = useS();
  const refs = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null]);
  const [slots, setSlots] = useState<[Slot, Slot]>(() => [
    { index: 0, src: srcOf(clips[0]!.url) },
    { index: nextIdleIndex(0, clips.length), src: srcOf(clips[nextIdleIndex(0, clips.length)]!.url) },
  ]);
  const [active, setActive] = useState<0 | 1>(0);
  const [started, setStarted] = useState(false);
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (swapTimer.current && clearTimeout(swapTimer.current)), []);

  const windowOf = (i: 0 | 1) => idleWindow(clips[slots[i].index]!, refs.current[i]?.duration ?? NaN);

  const swap = () => {
    if (swapTimer.current) return;
    const from = active;
    const to = (active === 0 ? 1 : 0) as 0 | 1;
    const next = refs.current[to];
    if (!next || next.readyState < 2) return; // 下一段还没就绪：本段停在结尾那一帧等它
    next.play().catch(() => undefined);
    setActive(to);
    swapTimer.current = setTimeout(() => {
      swapTimer.current = null;
      const index = nextIdleIndex(slots[to].index, clips.length);
      const clip = clips[index]!;
      const old = refs.current[from];
      old?.pause();
      if (clip.url === clips[slots[from].index]!.url) {
        // 同一个视频（只有一段，或两段取自同一拍）：不换 src，倒回新区间的起点
        if (old) old.currentTime = idleWindow(clip, old.duration).start;
        setSlots((prev) => (from === 0 ? [{ ...prev[0], index }, prev[1]] : [prev[0], { ...prev[1], index }]));
      } else {
        const slot = { index, src: srcOf(clip.url) };
        setSlots((prev) => (from === 0 ? [slot, prev[1]] : [prev[0], slot]));
      }
    }, IDLE_FADE_MS);
  };

  // 盯着在播的那段：到淡化点就换；下一段没就绪时停在区间末尾。
  // 逐帧检查求准；页面在后台或嵌入式环境里 rAF 会停，视频却照播，所以 timeupdate（约每秒四次）与下一段就绪时也查一次
  const running = visible && !halted && started;
  const check = () => {
    const el = refs.current[active];
    if (!running || !el) return;
    const w = windowOf(active);
    if (!el.paused && el.currentTime >= w.end - 0.03) el.pause();
    if (el.currentTime >= idleFadeAt(w) || el.ended) swap();
  };
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = () => {
      check();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  // 暂停 / 离开选择卡：停下；恢复时接着播
  useEffect(() => {
    const el = refs.current[active];
    if (!el) return;
    if (halted || !visible) el.pause();
    else if (el.readyState >= 1 && el.currentTime < windowOf(active).end - 0.03) el.play().catch(() => undefined);
  }, [halted, visible]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在暂停或显隐切换时动作

  return (
    <div aria-hidden="true" data-idle-loop={started ? "playing" : "loading"} style={{ ...s.videoStage, opacity: visible && started ? 1 : 0, transition: `opacity ${IDLE_FADE_MS}ms ease` }}>
      {slots.map((slot, i) => {
        const isActive = i === active;
        return (
          <video
            key={i}
            ref={(el) => {
              refs.current[i] = el;
              el?.setAttribute("muted", ""); // 同拍视频：Chromium 按 attribute 判定静音自动播放
            }}
            src={slot.src}
            muted
            playsInline
            preload="auto"
            style={{ ...s.bgVideo, opacity: isActive ? 1 : 0, zIndex: isActive ? 2 : 1 }}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              el.currentTime = idleWindow(clips[slot.index]!, el.duration).start;
              if (isActive && !started && !halted && visible) el.play().catch(() => undefined);
            }}
            onPlaying={() => {
              if (isActive) setStarted(true);
            }}
            onTimeUpdate={isActive ? check : undefined}
            onEnded={isActive ? check : undefined}
            onCanPlay={isActive ? undefined : check}
          />
        );
      })}
    </div>
  );
}
