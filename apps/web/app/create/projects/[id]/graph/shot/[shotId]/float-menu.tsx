"use client";

/**
 * 画布上就地弹出的小菜单(从端口拖到空白处松手、点画面口的标签):挨着松手的地方弹,
 * 样式沿用浮岛的下拉菜单;Esc、点别处关闭;↑ ↓ 在菜单项之间走。
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface FloatItem {
  key: string;
  label: string;
  note?: string;
  disabled?: boolean;
  onSelect: () => void;
}

const MARGIN = 12;

export function FloatMenu({ at, title, items, onClose }: { at: { x: number; y: number }; title: string; items: FloatItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  // 贴着视口边缘时往里收
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(MARGIN, Math.min(at.x, window.innerWidth - r.width - MARGIN)),
      y: Math.max(MARGIN, Math.min(at.y, window.innerHeight - r.height - MARGIN)),
    });
  }, [at, items.length]);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
  }, [items]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
  };
  return (
    <div ref={ref} className="isl-menu shc-float-menu" role="menu" aria-label={title} style={{ left: pos.x, top: pos.y }} onKeyDown={move}>
      <div className="isl-menu-heading">{title}</div>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          <span>
            <strong>{item.label}</strong>
            {item.note && <small>{item.note}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}
