"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSurface } from "./surface";
import { IconChevronDown } from "./icons";
import { useDraftChange } from "./draft-change";

export interface SelectOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

/**
 * 统一下拉选择:替代原生 <select>(系统弹层不吃深水主题,跨平台外观不可控)。
 * 受控组件,value/onChange 语义与原生一致,泛型 T 保住字面量联合类型(免 as 断言)。
 * 弹层必须走 createPortal(document.body):①编辑器面板多为 overflow:auto 容器,原地弹会被裁剪;
 * ②表单里组件常在 <label> 内,内联弹层的点击冒泡会穿过 label,浏览器把 click 转发给
 * label 关联控件(触发钮)造成「选完又弹开」——body portal 的 DOM 路径不含 label,天然免疫。
 * 键盘:↑↓ 移动、Enter/Space 选中、Esc 关闭、Home/End 跳首尾;焦点始终留在触发钮
 * (combobox + aria-activedescendant 模式),Tab 关闭交还自然焦点序。
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  size = "md",
  className,
  title,
  ariaLabel,
}: {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** value 不在 options 中(如 "")时触发钮显示的占位文案 */
  placeholder?: string;
  disabled?: boolean;
  size?: "md" | "sm";
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const surface = useSurface();
  const markChanged = useDraftChange();
  const rootRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listboxId = useId();

  const selected = options.find((o) => o.value === value);
  const enabled = options.map((o) => !o.disabled);

  useEffect(() => setMounted(true), []);

  const place = useCallback(() => {
    const trigger =
      rootRef.current?.querySelector<HTMLButtonElement>(".select-trigger");
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    // 翻转判定用行高估算(选项可换行,按偏高的单行估计;实际高度随后用 offsetHeight 精确落位)
    const estHeight = Math.min(280, options.length * 36 + 12);
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const flip = below < Math.min(estHeight, 200) && above > below;
    const maxHeight = Math.min(280, flip ? above : below);
    menu.style.maxHeight = `${Math.max(maxHeight, 80)}px`;
    // 宽度策略(业界惯例):菜单 max-content 自适应最长选项、不窄于触发钮,
    // 上限在 CSS(max-width)——菜单可以比触发钮宽,长选项靠换行看全
    menu.style.minWidth = `${rect.width}px`;
    const width = menu.offsetWidth;
    // 左对齐触发钮;右缘将溢出视口时整体左移,不贴死 8px 边距
    const maxLeft = window.innerWidth - width - 8;
    menu.style.left = `${Math.max(Math.min(rect.left, maxLeft), 8)}px`;
    // 先按向下占位测出实际高度,再决定贴上还是贴下
    const height = menu.offsetHeight;
    menu.style.top = `${flip ? rect.top - height - 6 : rect.bottom + 6}px`;
  }, [options.length]);

  // 打开后:先渲染再精确落位,并把选中项滚进可视区
  useLayoutEffect(() => {
    if (!open) return;
    place();
    requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector(".selected")
        ?.scrollIntoView({ block: "nearest" });
    });
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      )
        return;
      setOpen(false);
    };
    // 捕获滚动脉冲:面板内滚动也要跟着重新落位,否则触发钮与弹层脱节
    const onReposition = () => place();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open, place]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const moveActive = (from: number, delta: 1 | -1) => {
    if (options.length === 0) return;
    let i = from;
    for (let step = 0; step < options.length; step++) {
      i = (i + delta + options.length) % options.length;
      if (enabled[i]) break;
    }
    setActiveIndex(i);
    requestAnimationFrame(() => {
      menuRef.current?.children[i]?.scrollIntoView({ block: "nearest" });
    });
  };

  const commit = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.value !== value) markChanged();
    onChange(option.value);
    setOpen(false);
  };

  const openMenu = (initialDelta?: 1 | -1) => {
    const current = options.findIndex((o) => o.value === value);
    setActiveIndex(current);
    setOpen(true);
    if (initialDelta && current >= 0) moveActive(current, initialDelta);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        if (open) moveActive(activeIndex, delta);
        else openMenu(delta);
        break;
      }
      case "Enter":
      case " ":
        e.preventDefault();
        if (open) commit(activeIndex);
        else openMenu();
        break;
      case "Escape":
        if (open) {
          e.preventDefault();
          setOpen(false);
        }
        break;
      case "Tab":
        setOpen(false);
        break;
      case "Home":
        if (open) {
          e.preventDefault();
          moveActive(-1, 1);
        }
        break;
      case "End":
        if (open) {
          e.preventDefault();
          moveActive(options.length, -1);
        }
        break;
    }
  };

  const triggerLabel = selected ? selected.label : (placeholder ?? value);
  // 触发钮内 label 省略是常态,悬停补全文(仅当 label 是纯文本;显式 title 优先)
  const labelTitle =
    typeof triggerLabel === "string" ? triggerLabel : undefined;
  const optionId = (i: number) => `${listboxId}-opt-${i}`;

  return (
    <span
      ref={rootRef}
      className={`select-field${size === "sm" ? " size-sm" : ""}${className ? ` ${className}` : ""}`}
    >
      <button
        type="button"
        role="combobox"
        className={`select-trigger${open ? " open" : ""}`}
        disabled={disabled}
        title={title ?? labelTitle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && activeIndex >= 0 ? optionId(activeIndex) : undefined
        }
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span
          className={`select-trigger-label${selected ? "" : " select-placeholder"}`}
        >
          {triggerLabel}
        </span>
        <IconChevronDown size={14} className="select-trigger-chevron" />
      </button>
      {mounted &&
        open &&
        createPortal(
          <ul
            ref={menuRef}
            id={listboxId}
            role="listbox"
            className="select-menu"
            data-surface={surface}
          >
            {options.length === 0 && <li className="select-empty">暂无选项</li>}
            {options.map((option, i) => (
              <li
                key={option.value}
                id={optionId(i)}
                role="option"
                aria-selected={option.value === value}
                className={
                  "select-option" +
                  (i === activeIndex ? " active" : "") +
                  (option.value === value ? " selected" : "") +
                  (option.disabled ? " disabled" : "")
                }
                onMouseEnter={() => !option.disabled && setActiveIndex(i)}
                onClick={() => commit(i)}
              >
                <span className="select-option-label">{option.label}</span>
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </span>
  );
}
