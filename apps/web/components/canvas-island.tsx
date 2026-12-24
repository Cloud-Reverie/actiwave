"use client";

/**
 * 画布浮岛（ADR-071）：画布四角与底边的浮层控件共用的材质与按钮。
 * 五个固定位置：tl 航标（层级导航）/ tr 编辑 / br 视图 / bc 进度 / bl 提示。
 * 只用 --isl-* 变量；日夜两套由画布容器的 data-stage 决定。
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { IslandIcon, type IslandIconName } from "./icons";

export function Island({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`isl${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </div>
  );
}

export function IslandSep() {
  return <span className="isl-sep" aria-hidden />;
}

type IslandButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: IslandIconName;
  /** 文字；不给则只显示图标（此时必须给 aria-label） */
  label?: ReactNode;
  /** 开关类按钮的「开」态 */
  on?: boolean;
  /** 页面上唯一的实心主色按钮（保存） */
  primary?: boolean;
  chevron?: boolean;
  /** 窄画布时可收成只显示图标 */
  collapsible?: boolean;
};

export const IslandButton = forwardRef<HTMLButtonElement, IslandButtonProps>(
  function IslandButton(
    { icon, label, on, primary, chevron, collapsible, className, type = "button", children, ...rest },
    ref,
  ) {
    const cls = [
      "isl-btn",
      label ? "" : "icon-only",
      on ? "on" : "",
      primary ? "primary" : "",
      collapsible ? "collapsible" : "",
      className ?? "",
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <button
        ref={ref}
        type={type}
        className={cls}
        title={rest.title ?? (typeof label === "string" ? undefined : rest["aria-label"])}
        {...rest}
      >
        {icon && <IslandIcon name={icon} />}
        {children}
        {label && <span className="isl-btn-label">{label}</span>}
        {chevron && <IslandIcon name="chevron" size={14} className="isl-chev" />}
      </button>
    );
  },
);

/** 弹层的点外关闭与 Esc 关闭；Esc 后焦点回到触发按钮 */
export function useDismiss(
  open: boolean,
  close: () => void,
  anchor: React.RefObject<HTMLElement | null>,
  trigger?: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        trigger?.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close, anchor, trigger]);
}

export interface IslandMenuItem {
  key: string;
  label: ReactNode;
  note?: ReactNode;
  icon?: IslandIconName;
  current?: boolean;
  /** 删除、移除一类的操作 */
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

/** 浮岛上的下拉菜单：上下键移动，Enter 选中，Esc 关闭 */
export function IslandMenu({
  icon,
  label,
  ariaLabel,
  items,
  align = "end",
  direction = "down",
  collapsible,
  chevron = true,
  heading,
}: {
  icon?: IslandIconName;
  label?: ReactNode;
  ariaLabel: string;
  items: IslandMenuItem[];
  align?: "start" | "end";
  direction?: "down" | "up";
  collapsible?: boolean;
  chevron?: boolean;
  heading?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useDismiss(open, () => setOpen(false), anchor, trigger);
  useEffect(() => {
    if (open) anchor.current?.querySelector<HTMLButtonElement>(".isl-menu [role=menuitem]:not(:disabled)")?.focus();
  }, [open]);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = [...(anchor.current?.querySelectorAll<HTMLButtonElement>(".isl-menu [role=menuitem]:not(:disabled)") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length];
    next?.focus();
  };
  return (
    <div className="isl-anchor" ref={anchor}>
      <IslandButton
        ref={trigger}
        icon={icon}
        label={label}
        chevron={chevron}
        on={open}
        collapsible={collapsible}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          id={menuId}
          className={`isl-menu align-${align} dir-${direction}`}
          role="menu"
          aria-label={ariaLabel}
          onKeyDown={move}
        >
          {heading && <div className="isl-menu-heading">{heading}</div>}
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={item.danger ? "danger" : item.current ? "current" : undefined}
              aria-current={item.current ? "true" : undefined}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon && <IslandIcon name={item.icon} />}
              <span>
                <strong>{item.label}</strong>
                {item.note && <small>{item.note}</small>}
              </span>
              {item.current && <IslandIcon name="check" className="isl-menu-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 保存状态：没改动时只是一行「已保存」；有改动时琥珀点 + 说明 + 唯一的实心保存按钮。
 */
export function SaveStatus({
  dirty,
  saving,
  dirtyText,
  onSave,
  collapsible,
}: {
  dirty: boolean;
  saving: boolean;
  /** 有改动时的说明，如「布局未保存」 */
  dirtyText: string;
  onSave: () => void;
  collapsible?: boolean;
}) {
  if (!dirty && !saving)
    return (
      <span className="isl-status ok" role="status">
        <IslandIcon name="check" size={16} />
        <span className={collapsible ? "isl-btn-label collapsible-label" : undefined}>已保存</span>
      </span>
    );
  return (
    <>
      <span className="isl-status warn" role="status">
        <i className="isl-dot" aria-hidden />
        <span className={collapsible ? "isl-btn-label collapsible-label" : undefined}>
          {saving ? "保存中…" : dirtyText}
        </span>
      </span>
      <IslandButton primary label={saving ? "保存中…" : "保存"} disabled={saving} onClick={onSave} />
    </>
  );
}
