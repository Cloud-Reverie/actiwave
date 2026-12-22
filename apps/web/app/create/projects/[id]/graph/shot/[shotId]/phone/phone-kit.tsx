"use client";

/**
 * 手机版分镜的零件(方案第 6 期,设计稿「第五轮 · 手机版」):页头、段落、列表行、底部弹出、冲突框。
 * - 全部点击目标不小于 44px;
 * - 底部弹出和全屏写文字画在页面同级的一层里(ShpLayers),打开时下面的页面不能点(inert);
 *   系统的返回先收起它(phone-history.ts)。
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { OpTarget, SessionConflict } from "@actiwave/canvas-model";
import { IslandIcon, type IslandIconName } from "@/components/icons";
import { conflictOf, showValue, useEditorEnv, type LowRow } from "../editor-kit";
import type { PhoneHistory } from "./phone-history";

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

/** 底部弹出。done = 右上角是「完成」,否则是 ✕;点遮罩、往下拖把手、Esc、系统返回都收起 */
export function Sheet({ title, label, head, done, routed, onClose, children }: { title?: ReactNode; label?: string; head?: ReactNode; done?: boolean; routed?: boolean; onClose: () => void; children: ReactNode }) {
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
          if (el && !box.current) el.focus({ preventScroll: true });
          box.current = el;
        }}
        className="shp-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        tabIndex={-1}
        style={dy > 0 ? { transform: `translateY(${dy}px)`, transition: "none" } : undefined}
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

/** 列表里的一行:左边项目名,右边现在的值,› 表示能点开;没有 onClick 就只是显示 */
export function Row({ k, v, lead, tone, onClick, disabled }: { k: ReactNode; v?: ReactNode; lead?: ReactNode; tone?: "issue" | "conflict"; onClick?: () => void; disabled?: boolean }) {
  const body = (
    <>
      {lead}
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {tone && <span className={`shp-dot ${tone}`} role="img" aria-label={tone === "conflict" ? "两边都改了，要选一个" : "有待处理问题"} />}
      {onClick && <IslandIcon name="next" size={16} className="shp-chev" />}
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

/** 低频设置的列表:点一行从底部弹出它的编辑(和电脑上弹层左栏里展开的是同一个);bare = 已经在一个列表里 */
export function LowRows({ rows, bare }: { rows: readonly LowRow[]; bare?: boolean }) {
  const env = useEditorEnv();
  const [open, setOpen] = useState<string | null>(null);
  const current = rows.find((r) => r.key === open);
  const list = (
    <>
      {rows.map((r) => (
        <Row key={r.key} k={r.label} v={r.value} tone={r.conflict ? "conflict" : r.issue ? "issue" : undefined} disabled={env.lockReason !== null} onClick={r.editor !== undefined ? () => setOpen(r.key) : undefined} />
      ))}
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
export function ConfirmRow({ label, again = "再点一次确认", disabled, onConfirm }: { label: string; again?: string; disabled?: string | null; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button type="button" className="shp-li danger" disabled={Boolean(disabled)} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      <span className="shp-sp">{armed ? again : label}</span>
      {disabled && <small>{disabled}</small>}
    </button>
  );
}

/** 同一处在别处也改了:两个值上下摆,点「用这个」留下一个 */
export function PhoneConflict({ conflict, label, format = showValue }: { conflict: SessionConflict; label: string; format?: (v: unknown) => string }) {
  const env = useEditorEnv();
  const mine = conflict.op.op === "set" ? conflict.op.value : undefined;
  const side = (who: string, value: unknown, run: () => void) => (
    <div className="shp-card">
      <strong>{who}</strong>
      <p>{withMentions(format(value))}</p>
      <button type="button" className="shp-sm" onClick={run}>
        用这个
      </button>
    </div>
  );
  return (
    <div className="shp-wbox conflict" role="alert">
      <p>
        <strong>「{label}」在别处也改了。</strong>选一个留下，其它改动都已经存好。
      </p>
      {side("这台手机上的", mine, () => env.keepMine(conflict.id))}
      {side("别处改成的", conflict.current, () => env.dismiss(conflict.id))}
    </div>
  );
}

/** 有冲突就显示冲突框,没有就显示原来的内容 */
export function OrConflict({ target, field, label, format, children }: { target: OpTarget; field: string; label: string; format?: (v: unknown) => string; children: ReactNode }) {
  const env = useEditorEnv();
  const conflict = conflictOf(env.conflicts, target, field);
  return conflict ? <PhoneConflict conflict={conflict} label={label} format={format} /> : <>{children}</>;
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
