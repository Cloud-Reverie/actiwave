"use client";
/**
 * 一拍里的台词一次只显示一句（ADR-101），全程自动往后走，不用点。换句按这个顺序取：
 *  1. 有配音：念到哪句显示哪句（没配音的句子按读完的时间停留）；
 *  2. 视频里有人在说这些台词：发布包带每句的开始时间（beat.lineCues），跟着视频的播放位置换；
 *  3. 都没有：把这一拍的时间按各句长短分给它们。
 * 一拍太短、读不完时（只有第 3 种会遇到），每句按读完的时间给足，视频停在最后一帧等台词走完。
 */
import { useEffect, useRef, useState } from "react";

/** 每秒读几个汉字；西文字母按 0.4 个汉字算 */
const UNITS_PER_SECOND = 6;
const LATIN_UNIT = 0.4;
/** 再短的一句也至少停留这么久 */
export const MIN_LINE_MS = 1200;
/** 视频里的说话声比字幕早到一点也不突兀，字幕晚了才显得没对上：提前这么多显示 */
const CUE_LEAD_MS = 120;
/** 看播放位置的间隔 */
const TICK_MS = 100;

/** 读完一句要多久；标点与空白不算 */
export function readMs(text: string): number {
  const chars = text.replace(/[\p{P}\p{S}\s]/gu, "");
  let units = 0;
  for (const c of chars) units += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 1 : LATIN_UNIT;
  return Math.max(MIN_LINE_MS, Math.round((units / UNITS_PER_SECOND) * 1000));
}

export interface LineTimeline {
  /** 每句从哪一刻开始显示（毫秒，从这一拍开播算起） */
  starts: number[];
  /** 到这一刻台词才算走完 */
  endMs: number;
}

/** 按这一拍的时间依次展示：时间够就按长短分完整拍，不够就每句给足读完的时间，超出这一拍 */
export function spreadLines(texts: readonly string[], beatMs: number): LineTimeline {
  const need = texts.map(readMs);
  const total = need.reduce((a, b) => a + b, 0);
  const scale = total > 0 ? Math.max(1, beatMs / total) : 1;
  let at = 0;
  const starts = need.map((ms) => {
    const start = at;
    at += ms * scale;
    return Math.round(start);
  });
  return { starts, endMs: Math.max(Math.round(at), beatMs) };
}

/** 跟着视频里的说话声：每句的开始时间已经知道，视频播完就算走完 */
export function cuedLines(cues: readonly number[]): LineTimeline {
  return { starts: cues.map((ms) => Math.max(0, ms - CUE_LEAD_MS)), endMs: 0 };
}

/** 第 index 句能停留多久：到下一句开始，最后一句到这一拍走完；videoMs 是跟着视频走时视频的长度，还不知道时返回 null */
export function lineSpan({ starts, endMs }: LineTimeline, index: number, videoMs: number | null): number | null {
  const start = starts[index];
  if (start === undefined) return null;
  const end = starts[index + 1] ?? (endMs > 0 ? endMs : videoMs);
  return end === null ? null : Math.max(0, end - start);
}

/** 这一刻显示第几句；还没轮到第一句是 -1 */
export function lineAt(starts: readonly number[], t: number): number {
  let line = -1;
  while (line + 1 < starts.length && starts[line + 1]! <= t) line++;
  return line;
}

/** 台词走到哪了 */
export interface LineProgress {
  line: number;
  /** 台词都走完了，可以进下一拍 */
  done: boolean;
}

/**
 * 按时间轴换句（上面的第 2、3 种）。clock 给出这一拍播到哪（毫秒）：视频在播就是它的播放位置，
 * 返回 null 表示没有画面可跟（没有视频、已经播完、放不出来），从上一次的位置接着自己计时。
 */
export function useLineTimeline({
  playId,
  enabled,
  halted,
  clock,
  timeline,
}: {
  playId: number | null;
  enabled: boolean;
  halted: boolean;
  clock: () => number | null;
  timeline: () => LineTimeline;
}): LineProgress {
  const [state, setState] = useState<LineProgress & { play: number | null }>({ play: null, line: -1, done: false });
  // 每次渲染换成最新的闭包，计时器不用跟着重建
  const latest = useRef({ clock, timeline });
  latest.current = { clock, timeline };
  const position = useRef<{ play: number | null; ms: number }>({ play: null, ms: 0 });
  useEffect(() => {
    if (!enabled) return;
    if (position.current.play !== playId) position.current = { play: playId, ms: 0 };
    let last = performance.now();
    const step = () => {
      const now = performance.now();
      const at = latest.current.clock();
      position.current.ms = at ?? position.current.ms + (now - last);
      last = now;
      const { starts, endMs } = latest.current.timeline();
      const line = lineAt(starts, position.current.ms);
      const done = position.current.ms >= endMs;
      setState((s) => (s.play === playId && s.line === line && s.done === done ? s : { play: playId, line, done }));
    };
    step();
    if (halted) return;
    const timer = setInterval(step, TICK_MS);
    return () => clearInterval(timer);
  }, [playId, enabled, halted]);
  // 换拍后、第一次计时之前：还是上一拍的进度，不能拿来用
  return state.play === playId ? state : { line: -1, done: false };
}
