"use client";

/**
 * 编辑弹层的外壳(方案「节点编辑弹层：统一外壳」,ADR-080、ADR-098):分镜页的节点和「人物与场景」的图共用,
 * 换一种内容,位置、按键和保存方式都不变。
 * - 页头:类型标签、名称、一行状态;同类内容 ← →(「2 / 3」);⋯ 菜单;✕ / Esc 关闭。
 * - 返回条:从别处跳过来时出现「‹ 返回」,一层层退回;Esc 一次全部关闭。
 * - 正文三栏(没有左栏宽度时两栏):左栏主体 + 低频设置,中栏高频字段,右栏关联;高度最多到屏幕的 88%,各栏自己滚动。
 * - 页脚:左边保存状态和提示,右边唯一的主操作(⌘↵)。
 * - 弹层和遮罩只盖内容区:AI 小秘书停靠时让出 --assistant-dock-width;不把焦点锁在弹层里。
 * - 快捷键只在焦点位于这个页面(scope)里时响应;输入框里用 Alt + ← → 切换。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export interface ModalAction {
  label: string;
  run: () => void;
}

/** 页脚的主操作:生成类的在跑时显示进行中,点不了时说明原因 */
export interface PrimaryAction extends ModalAction {
  busy?: boolean;
  disabled?: string | null;
  /** 主按钮左边的一行小字(模型摘要、几张约多少点) */
  aside?: ReactNode;
}

export interface MenuItem {
  key: string;
  label: ReactNode;
  run: () => void;
  /** 点不了的原因,写在这一项下面 */
  disabled?: string | null;
  danger?: boolean;
  /** 要点第二次才执行;第一次点了以后显示这句 */
  confirm?: string;
}

export interface EditorModalShellProps {
  /** 类型标签和它的颜色家族(setting = 设定、interaction、logic,缺省是主色) */
  kind: string;
  family?: string;
  /** 名称;要在页头直接改时给一个输入框,另给 titleText 当读屏名 */
  title: ReactNode;
  titleText: string;
  meta: ReactNode;
  /** 弹层最多多宽、左栏多宽;left = null 是两栏 */
  width: { width: number; left: number | null };
  step: { index: number; count: number; go: (d: -1 | 1) => void } | null;
  /** 页头右边、← → 之前的东西(编辑语言) */
  tools?: ReactNode;
  menu: readonly MenuItem[];
  crumb?: { label: string; back: () => void } | null;
  /** 换了内容(换节点、换一张图)就把焦点放回来 */
  focusKey: string;
  /** 快捷键在哪个范围里有效:焦点在这个选择器匹配的祖先里 */
  scope: string;
  /** 页脚左边:保存状态、问题、提示 */
  foot: ReactNode;
  primary: PrimaryAction;
  onClose: () => void;
  children: ReactNode;
}

export function EditorModalShell(props: EditorModalShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { step } = props;

  // 打开、换内容时:中栏第一个输入框空着就把光标放进去;否则落在弹层上(快捷键才有落点)
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      const first = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(".shc-col.mid textarea, .shc-col.mid input:not([type=checkbox])");
      if (first && !first.disabled && !first.readOnly && first.value === "") first.focus({ preventScroll: true });
      else el.querySelector<HTMLElement>(".shc-modal")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.focusKey]);

  // 弹层的快捷键:Esc 关闭、← → / Alt+← → 切换、⌘↵ 主操作
  const live = useRef(props);
  live.current = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const root = rootRef.current;
      const p = live.current;
      const area = root?.closest(p.scope);
      const active = document.activeElement;
      // 弹层上面还盖着别的框(选图、确认)时焦点不在这一页里,按键归它
      if (!root || (active && active !== document.body && !area?.contains(active))) return;
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable=true]") !== null;
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      if (e.key === "Escape") {
        // 弹层里还开着的小浮层(@ 补全、下拉、菜单)先关它们
        if (root.querySelector(".mention-popover, [data-shc-popover]")) return;
        e.preventDefault();
        p.onClose();
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        if (!p.primary.busy && !p.primary.disabled) p.primary.run();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (e.altKey || !typing) && !mod) {
        if (!p.step || p.step.count < 2) return;
        e.preventDefault();
        const d = e.key === "ArrowLeft" ? -1 : 1;
        if (p.step.index + d >= 0 && p.step.index + d < p.step.count) p.step.go(d);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const cols = props.width.left === null ? "two" : "three";
  const { primary } = props;
  return (
    <div ref={rootRef} className="shc-modal-mask" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        className={`shc-modal ${cols}`}
        role="dialog"
        aria-modal="false"
        aria-label={`${props.kind} · ${props.titleText}`}
        tabIndex={-1}
        style={{ ["--shc-modal-w" as string]: `${props.width.width}px`, ["--shc-modal-left" as string]: props.width.left === null ? "1fr" : `${props.width.left}px` }}
      >
        <header className="shc-modal-head">
          <span className={`shc-m-kind${props.family ? ` f-${props.family}` : ""}`}>{props.kind}</span>
          {typeof props.title === "string" ? <h3 className="shc-modal-title">{props.title}</h3> : props.title}
          <span className="shc-modal-meta">{props.meta}</span>
          <span className="shc-modal-head-tools">
            {props.tools}
            {step && step.count > 1 && step.index >= 0 && (
              <span className="shc-modal-step">
                <button type="button" className="shc-icon-btn" aria-label="上一个" disabled={step.index <= 0} onClick={() => step.go(-1)}>
                  ←
                </button>
                <span>
                  {step.index + 1} / {step.count}
                </span>
                <button type="button" className="shc-icon-btn" aria-label="下一个" disabled={step.index >= step.count - 1} onClick={() => step.go(1)}>
                  →
                </button>
              </span>
            )}
            {props.menu.length > 0 && <MoreMenu items={props.menu} />}
            <button type="button" className="shc-modal-close" aria-label="关闭（Esc）" onClick={props.onClose}>
              ✕ <kbd>Esc</kbd>
            </button>
          </span>
        </header>
        {props.crumb && (
          <div className="shc-modal-crumb">
            <button type="button" className="shc-crumb-btn" onClick={props.crumb.back}>
              ‹ 返回 {props.crumb.label}
            </button>
          </div>
        )}
        <div className={`shc-modal-grid ${cols}`}>{props.children}</div>
        <footer className="shc-modal-foot">
          {props.foot}
          <span className="shc-foot-spacer" />
          {primary.aside && <div className="shc-foot-aside">{primary.aside}</div>}
          <button
            type="button"
            className="btn btn-primary"
            disabled={Boolean(primary.busy || primary.disabled)}
            title={primary.disabled ?? undefined}
            aria-busy={primary.busy || undefined}
            onClick={primary.run}
          >
            {primary.busy ? "正在提交…" : primary.label} <kbd>{isMac() ? "⌘↵" : "Ctrl+↵"}</kbd>
          </button>
        </footer>
      </div>
    </div>
  );
}

/** ⋯ 菜单;要确认的那一项第一次点只换成确认的话,第二次才执行 */
export function MoreMenu({ items, label = "更多", className = "shc-icon-btn" }: { items: readonly MenuItem[]; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      setConfirming(null);
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    box.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <div
      className="shc-more"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button type="button" className={className} aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {open && (
        <div className="shc-more-menu" role="menu" data-shc-popover>
          {items.map((m) => (
            <button
              key={m.key}
              type="button"
              role="menuitem"
              className={m.danger ? "danger" : undefined}
              disabled={Boolean(m.disabled)}
              title={m.disabled ?? undefined}
              onClick={() => {
                if (m.confirm && confirming !== m.key) return setConfirming(m.key);
                setOpen(false);
                m.run();
              }}
            >
              {confirming === m.key ? m.confirm : m.label}
              {m.disabled && <small>{m.disabled}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
