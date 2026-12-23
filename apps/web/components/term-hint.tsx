"use client";

/**
 * 页面上难懂的词:带虚线,移上去、按 Tab 选中或点一下,弹出 Wiki 里的短解释(ADR-094)。
 * 解释只有一份,在 @actiwave/wiki 的名词目录里;那里没有的词按普通文字显示。
 * href 给了就是一个链接(Wiki 正文里用),点它直接去那篇;没给时点它只开关小窗。
 */
import { termOf, wikiHref } from "@actiwave/wiki/meta";
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconChevronRight } from "./icons";
import { useSurface } from "./surface";

const WIDTH = 380;
const GAP = 8;
const EDGE = 12;
/** 移上去停这么久才弹,扫过去不打扰;移开后留一点时间,让人能移到小窗里点链接 */
const OPEN_MS = 180;
const CLOSE_MS = 160;

const PICTURES: Record<string, string> = { "first-frame": "/illustrations/wiki/night-door.svg" };

/** 一句话里,words 里的每个词第一次出现时带上小窗 */
export function TermText({ text, words }: { text: string; words: string[] }) {
  const parts: ReactNode[] = [];
  let rest = text;
  const left = new Set(words);
  while (left.size) {
    const hits = [...left].map((w) => [rest.indexOf(w), w] as const).filter(([i]) => i >= 0);
    if (!hits.length) break;
    const [i, word] = hits.sort((a, b) => a[0] - b[0] || b[1].length - a[1].length)[0]!;
    parts.push(rest.slice(0, i), <TermHint key={word} word={word} />);
    rest = rest.slice(i + word.length);
    left.delete(word);
  }
  return (
    <>
      {parts}
      {rest}
    </>
  );
}

export function TermHint({ word, href, children }: { word: string; href?: string; children?: ReactNode }) {
  const term = termOf(word);
  const surface = useSurface();
  const id = useId();
  const anchor = useRef<HTMLElement | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);

  const later = useCallback((next: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), ms);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  // 放在词的下面;下面放不下就放上面,左右不出屏幕
  useLayoutEffect(() => {
    if (!open || !anchor.current) return setAt(null);
    const r = anchor.current.getBoundingClientRect();
    const width = Math.min(WIDTH, window.innerWidth - EDGE * 2);
    const height = pop.current?.offsetHeight ?? 0;
    const below = r.bottom + GAP;
    const top = below + height > window.innerHeight - EDGE && r.top - GAP - height > EDGE ? r.top - GAP - height : below;
    setAt({ left: Math.min(Math.max(EDGE, r.left - 20), window.innerWidth - EDGE - width), top, width });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    const outside = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  if (!term) return <>{children ?? word}</>;
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => e.pointerType === "mouse" && later(true, OPEN_MS),
    onPointerLeave: (e: React.PointerEvent) => e.pointerType === "mouse" && later(false, CLOSE_MS),
  };
  const shared = {
    className: "term-hint",
    "aria-describedby": open ? id : undefined,
    onFocus: (e: React.FocusEvent<HTMLElement>) => e.currentTarget.matches(":focus-visible") && later(true, 0),
    onBlur: (e: React.FocusEvent<HTMLElement>) => !pop.current?.contains(e.relatedTarget as Node | null) && later(false, CLOSE_MS),
    ...hover,
  };
  const picture = PICTURES[term.slug];
  return (
    <>
      {href ? (
        <Link ref={(el) => void (anchor.current = el)} href={href} {...shared}>
          {children ?? word}
        </Link>
      ) : (
        <button
          ref={(el) => void (anchor.current = el)}
          type="button"
          aria-expanded={open}
          {...shared}
          onClick={() => {
            clearTimeout(timer.current);
            setOpen((v) => !v);
          }}
        >
          {children ?? word}
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={pop}
            id={id}
            role="tooltip"
            className="term-pop"
            data-surface={surface}
            style={at ? { left: at.left, top: at.top, width: at.width } : { left: 0, top: 0, width: WIDTH, visibility: "hidden" }}
            {...hover}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && later(false, CLOSE_MS)}
          >
            <p className="term-pop-head">
              <b>{term.title}</b>
              <span>名词解释</span>
            </p>
            <div className="term-pop-body">
              {/* eslint-disable-next-line @next/next/no-img-element -- 站内 SVG,不需要压缩 */}
              {picture && <img src={picture} alt="" width={116} height={66} />}
              <p>{term.term.short}</p>
            </div>
            <Link href={wikiHref(term.slug)} target={href ? undefined : "_blank"}>
              在 Wiki 里看完整说明 <IconChevronRight size={13} />
            </Link>
          </div>,
          document.body,
        )}
    </>
  );
}
