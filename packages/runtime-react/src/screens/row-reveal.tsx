"use client";
/**
 * 一句话折成几行时，一行一行出现（ADR-103）：第一行先亮，念到、读到下一行时下一行再亮，前面的留着。
 * 整句一开始就占好位置，只是还没轮到的行裁掉不显示，所以已经亮着的字不会跳。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { prefersReducedMotion } from "./ambience";
import { readMs } from "./beat-lines";
import { useIsoLayoutEffect } from "./button";

const TICK_MS = 100;

/** 折好的一行：到它底边（与下一行的中线）的距离，以及它占整句长度的份额 */
export interface TextRow {
  bottom: number;
  share: number;
}

/** 把文字的排版矩形归成一行一行；top 是段落的上边，height 是段落看得见的高度（限行时多出来的行不算） */
export function groupRows(rects: readonly Pick<DOMRect, "top" | "bottom" | "width">[], top: number, height: number): TextRow[] {
  const rows: { top: number; bottom: number; width: number }[] = [];
  for (const r of [...rects].filter((r) => r.width > 0).sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const row = rows[rows.length - 1];
    const mid = (r.top + r.bottom) / 2;
    if (mid - top > height) continue;
    if (row && mid < row.bottom) {
      row.top = Math.min(row.top, r.top);
      row.bottom = Math.max(row.bottom, r.bottom);
      row.width += r.width;
    } else rows.push({ top: r.top, bottom: r.bottom, width: r.width });
  }
  const total = rows.reduce((n, r) => n + r.width, 0);
  return rows.map((r, i) => ({ bottom: (rows[i + 1] ? (r.bottom + rows[i + 1]!.top) / 2 : r.bottom) - top, share: total > 0 ? r.width / total : 1 }));
}

/**
 * 每一行从第几毫秒开始亮：按读完整句的时间分给各行；这句实际停留得更短（配音念得快、下一句来得早）就按实际的分，
 * 保证换句之前每一行都亮过
 */
export function rowStarts(rows: readonly TextRow[], text: string, availableMs: number | null): number[] {
  const ms = availableMs !== null && availableMs > 0 ? Math.min(readMs(text), availableMs) : readMs(text);
  let at = 0;
  return rows.map((r) => {
    const start = at * ms;
    at += r.share;
    return Math.round(start);
  });
}

export function RowReveal({
  text,
  style,
  halted,
  availableMs,
  onDone,
  children,
}: {
  /** 整句的文字，算读完要多久 */
  text: string;
  style?: CSSProperties;
  halted: boolean;
  /** 这句能停留多久；还不知道时是 null */
  availableMs: () => number | null;
  /** 每一行都亮了 */
  onDone?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [rows, setRows] = useState<TextRow[] | null>(null);
  const [shown, setShown] = useState(1);
  const elapsed = useRef(0);
  const latest = useRef({ availableMs, onDone });
  latest.current = { availableMs, onDone };

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const next = typeof range.getClientRects === "function" ? groupRows([...range.getClientRects()], el.getBoundingClientRect().top, el.clientHeight) : [];
      setRows((cur) => (cur && cur.length === next.length && cur.every((r, i) => r.bottom === next[i]!.bottom && r.share === next[i]!.share) ? cur : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  // 还没量过：不算亮完
  const done = rows !== null && shown >= rows.length;
  useEffect(() => {
    if (!rows || done || halted) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      elapsed.current += now - last;
      last = now;
      const starts = rowStarts(rows, text, latest.current.availableMs());
      const due = starts.filter((at) => at <= elapsed.current).length;
      // 亮过的行不再收回去（时长后来才知道时可能往后挪）
      setShown((n) => Math.max(n, due));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [done, halted, rows, text]);
  useEffect(() => {
    if (done) latest.current.onDone?.();
  }, [done]);

  const last = rows?.[shown - 1];
  return (
    <p
      ref={ref}
      data-rows={rows ? `${Math.min(shown, rows.length)}/${rows.length}` : undefined}
      // 上、左、右多留一圈给描边；都亮了就不裁
      style={{ ...style, ...(done || !last ? null : { clipPath: `inset(-1em -1em calc(100% - ${last.bottom}px) -1em)` }), ...(prefersReducedMotion() ? null : { transition: "clip-path 200ms ease-out" }) }}
    >
      {children}
    </p>
  );
}
