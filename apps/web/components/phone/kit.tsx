"use client";

/**
 * 手机整页的零件(ADR-080,设计稿「第五轮 · 手机版」):页头、段落、列表行、底部弹出。分镜页和「人物与场景」共用,样式在 styles/shot-phone.css。
 * - 全部点击目标不小于 44px;
 * - 底部弹出和全屏写文字画在页面同级的一层里(ShpLayers),打开时下面的页面不能点(inert);
 *   系统的返回先收起它(history.ts)。
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import type { LowRow } from "@/components/editor-modal/parts";
import { IslandIcon, type IslandIconName } from "@/components/icons";
import { PhoneHistory } from "./history";

/** 这一页的返回;on = 现在排的是手机版 */
export function usePhoneHistory(on: boolean): PhoneHistory | null {
  const pathname = usePathname();
  const history = useMemo(() => (typeof window === "undefined" || !pathname ? null : new PhoneHistory(window)), [pathname]);
  useEffect(() => {
    if (!on || !history) return;
    const onPop = () => history.onPop();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [on, history]);
  return history;
}

/** 这一页自己滚,浏览器的地址栏和站点页头不参与 */
export function usePhonePage(on = true): void {
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add("shp-open");
    return () => document.documentElement.classList.remove("shp-open");
  }, [on]);
}

/** 键盘弹出时能看见的那一块(iOS 的键盘不缩页面,要自己量) */
export function useVisibleBox(): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const measure = () => setBox({ top: Math.round(vv.offsetTop), height: Math.round(vv.height) });
    measure();
    vv.addEventListener("resize", measure);
    vv.addEventListener("scroll", measure);
    return () => {
      vv.removeEventListener("resize", measure);
      vv.removeEventListener("scroll", measure);
    };
  }, []);
  return box;
}

interface LayersValue {
  history: PhoneHistory;
  host: HTMLElement | null;
  /** 打开了一层;返回收起时调的函数 */
  enter: () => () => void;
}

const LayersContext = createContext<LayersValue | null>(null);

/** 页面放在 children;弹出层画在它上面,开着的时候页面不能点 */
export function ShpLayers({ history, children }: { history: PhoneHistory; children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(0);
  const enter = useCallback(() => {
    setCount((n) => n + 1);
    return () => setCount((n) => n - 1);
  }, []);
  return (
    <LayersContext.Provider value={{ history, host, enter }}>
      <div className="shp-pages" inert={count > 0}>
        {children}
      </div>
      <div className="shp-layers" ref={setHost} />
    </LayersContext.Provider>
  );
}

/** 一层弹出:占一条历史,画在页面上面,Esc 收起,关掉后焦点回到原处。routed = 它自己就是一条网址(设定、出口),不另占历史 */
export function Layer({ onClose, routed, children }: { onClose: () => void; routed?: boolean; children: ReactNode }) {
  const ctx = useContext(LayersContext);
  if (!ctx) throw new Error("Layer outside ShpLayers");
  const { history, host, enter } = ctx;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const leave = enter();
    const release = routed ? undefined : history.openLayer(() => close.current());
    return () => {
      release?.();
      leave();
      requestAnimationFrame(() => {
        if (before?.isConnected && !before.closest("[inert]")) before.focus({ preventScroll: true });
      });
    };
  }, [history, enter, routed]);
  return host ? createPortal(children, host) : null;
}

/** 底部弹出。done = 右上角是「完成」,否则是 ✕;keyboard = 里面要打字,键盘弹出来时抬到键盘上面;点遮罩、往下拖把手、Esc、系统返回都收起 */
export function Sheet({ title, label, head, done, keyboard, routed, onClose, children }: { title?: ReactNode; label?: string; head?: ReactNode; done?: boolean; keyboard?: boolean; routed?: boolean; onClose: () => void; children: ReactNode }) {
  const seen = useVisibleBox();
  const lift = keyboard && seen ? Math.max(0, window.innerHeight - seen.top - seen.height) : 0;
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; id: number } | null>(null);
  const [dy, setDy] = useState(0);
  const settle = (e: React.PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    if (dy > 80) onClose();
    else setDy(0);
  };
  return (
    <Layer onClose={onClose} routed={routed}>
      <button type="button" className="shp-scrim" aria-label="关闭" tabIndex={-1} onClick={onClose} />
      <div
        ref={(el) => {
          // 里面有自动聚焦的输入框就留给它
          if (el && !box.current && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
          box.current = el;
        }}
        className="shp-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        tabIndex={-1}
        style={{ ...(lift > 0 ? { bottom: lift, maxHeight: seen!.height - 12 } : {}), ...(dy > 0 ? { transform: `translateY(${dy}px)`, transition: "none" } : {}) }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.defaultPrevented) return;
          e.preventDefault();
          onClose();
        }}
      >
        <span
          className="shp-grab"
          aria-hidden
          onPointerDown={(e) => {
            drag.current = { y: e.clientY, id: e.pointerId };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => drag.current?.id === e.pointerId && setDy(Math.max(0, e.clientY - drag.current.y))}
          onPointerUp={settle}
          onPointerCancel={settle}
        />
        {head ?? (
          <div className="shp-sheet-head">
            <h2>{title}</h2>
            {done ? (
              <button type="button" className="shp-link strong" onClick={onClose}>
                完成
              </button>
            ) : (
              <IconButton icon="close" label="关闭" onClick={onClose} />
            )}
          </div>
        )}
        <div className="shp-sheet-body">{children}</div>
      </div>
    </Layer>
  );
}

export function IconButton({ icon, label, size = 20, className, ...rest }: { icon: IslandIconName; label: string; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`shp-ib${className ? ` ${className}` : ""}`} aria-label={label} {...rest}>
      <IslandIcon name={icon} size={size} />
    </button>
  );
}

const scrolls = new Map<string, number>();

/** 页面中间会滚动的一块;记着滚到哪里,从详情退回来还在原处 */
export function PageBody({ page, className, children, ...rest }: { page: string } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = scrolls.get(page) ?? 0;
  }, [page]);
  return (
    <div ref={ref} className={`shp-body${className ? ` ${className}` : ""}`} onScroll={(e) => e.target === ref.current && scrolls.set(page, ref.current!.scrollTop)} {...rest}>
      {children}
    </div>
  );
}

/** 页头:‹ 返回、标题两行、右边的按钮 */
export function TopBar({ back, onBack, title, sub, children }: { back: string; onBack: () => void; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="shp-top">
      <IconButton icon="back" label={back} onClick={onBack} />
      <div className="shp-tt">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </header>
  );
}

export type ChipTone = "ok" | "warn" | "run" | "bad";

export function Chip({ tone, children }: { tone?: ChipTone; children: ReactNode }) {
  return <span className={`shp-chip${tone ? ` ${tone}` : ""}`}>{children}</span>;
}

export function Sect({ title, chip, action, children }: { title: string; chip?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="shp-sect">
      <div className="shp-sh">
        <h2>{title}</h2>
        {chip}
        <span className="shp-sp" />
        {action}
      </div>
      {children}
    </section>
  );
}

/** 点一下就写的文字;空着时显示提示 */
export function TextButton({ value, empty = "没写", label, disabled, onClick, children }: { value: string; empty?: string; label: string; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  const blank = !value.trim();
  return (
    <button type="button" className={`shp-txt${blank ? " empty" : ""}`} aria-label={`${label}：${blank ? empty : value}`} disabled={disabled} onClick={onClick}>
      {children ?? (blank ? empty : withMentions(value))}
    </button>
  );
}

/** @名字 标成设定色 */
export function withMentions(text: string): ReactNode[] {
  return text.split(/(@[^\s@,，。;；:：!！?？()（）【】"“”'‘’]+)/g).map((part, i) => (part.startsWith("@") ? <span key={i} className="shp-at">{part}</span> : part));
}

/** 列表里的一行:左边项目名,右边现在的值,› 表示能点开;没有 onClick 就只是显示;act = 点一下就做完了,不带 › */
export function Row({ k, v, lead, tone, act, onClick, disabled }: { k: ReactNode; v?: ReactNode; lead?: ReactNode; tone?: "issue" | "conflict"; act?: boolean; onClick?: () => void; disabled?: boolean }) {
  const body = (
    <>
      {lead}
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {tone && <span className={`shp-dot ${tone}`} role="img" aria-label={tone === "conflict" ? "两边都改了，要选一个" : "有待处理问题"} />}
      {onClick && !act && <IslandIcon name="next" size={16} className="shp-chev" />}
    </>
  );
  return onClick ? (
    <button type="button" className="shp-li" disabled={disabled} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="shp-li">{body}</div>
  );
}

/** 低频设置的列表:点一行从底部弹出它的编辑(和电脑上弹层左栏里展开的是同一个);bare = 已经在一个列表里;children 接在后面几行 */
export function LowRows({ rows, bare, locked, children }: { rows: readonly LowRow[]; bare?: boolean; locked?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const current = rows.find((r) => r.key === open);
  const list = (
    <>
      {rows.map((r) => (
        <Row key={r.key} k={r.label} v={r.value} tone={r.conflict ? "conflict" : r.issue ? "issue" : undefined} disabled={locked} onClick={r.editor !== undefined ? () => setOpen(r.key) : undefined} />
      ))}
      {children}
      {current?.editor !== undefined && (
        <Sheet title={current.label} done onClose={() => setOpen(null)}>
          {current.editor}
        </Sheet>
      )}
    </>
  );
  return bare ? list : <div className="shp-list">{list}</div>;
}

/** 弹出里的一个选项:图标、标题、说明 */
export function Opt({ icon, tone, thumb, title, note, on, tag, disabled, onClick }: { icon?: IslandIconName; tone?: "v" | "a" | "g"; thumb?: ReactNode; title: ReactNode; note?: ReactNode; on?: boolean; tag?: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`shp-opt${on ? " on" : ""}`} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {icon && (
        <span className={`shp-ic${tone ? ` ${tone}` : ""}`}>
          <IslandIcon name={icon} size={20} />
        </span>
      )}
      {thumb}
      <span className="shp-opt-body">
        <span>{title}</span>
        {note && <small>{note}</small>}
      </span>
      {tag}
    </button>
  );
}

/** 一组只能选一个的按钮 */
export function Pick<T extends string>({ label, options, value, cols, onPick, disabled }: { label: string; options: ReadonlyArray<{ value: T; label: ReactNode }>; value: T | undefined; cols?: number; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="shp-pick" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${cols ?? options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? "on" : undefined} disabled={disabled} onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 菜单里要再点一次才生效的一行(删除) */
export function ConfirmRow({ label, again = "再点一次确认", disabled, onConfirm }: { label: ReactNode; again?: string; disabled?: string | null; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button type="button" className="shp-li danger" disabled={Boolean(disabled)} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      <span className="shp-sp">{armed ? again : label}</span>
      {disabled && <small>{disabled}</small>}
    </button>
  );
}

/** 画面;没有图时给占位的字 */
export function Thumb({ url, className = "shp-th", empty, children }: { url?: string | null; className?: string; empty?: ReactNode; children?: ReactNode }) {
  return (
    <span className={className}>
      {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
      {url ? <img src={url} alt="" loading="lazy" /> : empty}
      {children}
    </span>
  );
}
