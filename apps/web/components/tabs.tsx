"use client";

/**
 * 全站统一的切换组件。两种形态:
 * - seg(分段,默认):在原地切换筛选、视图、选项。浅色轨道里一块浮起的滑块,选中项随点击滑过去。
 * - line(页签):切换页面里的分区或子页面。底部一条细线,选中项下面一道主色短线。
 * 给了 href 的一组渲染成导航链接(<nav>,aria-current)。否则分段是单选组(radiogroup / radio,aria-checked),
 * 页签是 tablist / tab(aria-selected);两者都用左右方向键、Home、End 切换,只有选中项在 Tab 键顺序里。
 * 样式在 styles/tabs.css,只用主题变量,跟着亮暗表面和作品主题走。
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type TabItem<V extends string = string> = {
  value: V;
  label: ReactNode;
  /** 数字角标,0 也显示;不给就不显示 */
  count?: number;
  /** 角标用提醒色:等用户处理的数量 */
  attention?: boolean;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  /** 给了 href 就是导航链接 */
  href?: string;
};

type TabsProps<V extends string> = {
  items: readonly TabItem<V>[];
  value: V;
  onChange?: (value: V) => void;
  /** 无障碍名称 */
  label: string;
  variant?: "seg" | "line";
  size?: "sm" | "md";
  /** 撑满父容器,各项等分(手机上的两三项切换) */
  stretch?: boolean;
  className?: string;
};

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function Tabs<V extends string>({
  items,
  value,
  onChange,
  label,
  variant = "seg",
  size = "md",
  stretch = false,
  className,
}: TabsProps<V>) {
  const rootRef = useRef<HTMLElement | null>(null);
  const setRoot = (el: HTMLElement | null) => {
    rootRef.current = el;
  };
  const itemRefs = useRef(new Map<V, HTMLElement>());
  // 0 = 还没量过(选中项自己画底),1 = 量过、首帧不做动画,2 = 之后切换都滑动
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  // 一行放不下、能横着滑时,哪一头还有被藏住的项(那一头淡出)
  const [edge, setEdge] = useState<"" | "start" | "end" | "both">("");
  const asLinks = items.some((it) => it.href);
  const radio = variant === "seg";
  // 没有选中项时(值对不上任何一项),让第一个可用项进 Tab 键顺序
  const focusValue = items.some((it) => it.value === value && !it.disabled) ? value : items.find((it) => !it.disabled)?.value;

  const updateEdge = () => {
    const root = rootRef.current;
    if (!root) return;
    const max = root.scrollWidth - root.clientWidth;
    const before = max > 1 && root.scrollLeft > 1;
    const after = max > 1 && root.scrollLeft < max - 1;
    setEdge(before && after ? "both" : before ? "start" : after ? "end" : "");
  };

  const measure = () => {
    updateEdge();
    const root = rootRef.current;
    const el = itemRefs.current.get(value);
    if (!root) return;
    if (!el) {
      root.style.removeProperty("--tab-w");
      return;
    }
    root.style.setProperty("--tab-x", `${el.offsetLeft}px`);
    root.style.setProperty("--tab-w", `${el.offsetWidth}px`);
    setStage((s) => (s === 0 ? 1 : s));
  };

  useIsoLayoutEffect(measure);

  useEffect(() => {
    if (stage !== 1) return;
    const id = requestAnimationFrame(() => setStage(2));
    return () => cancelAnimationFrame(id);
  }, [stage]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    itemRefs.current.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  });

  // 选中项滚出可见区时,把它带回来(只动这一行的横向滚动,不动页面)
  useEffect(() => {
    const root = rootRef.current;
    const el = itemRefs.current.get(value);
    if (!root || !el || root.scrollWidth <= root.clientWidth) return;
    const left = el.offsetLeft - 16;
    const right = el.offsetLeft + el.offsetWidth + 16 - root.clientWidth;
    if (root.scrollLeft > left) root.scrollLeft = left;
    else if (root.scrollLeft < right) root.scrollLeft = right;
    updateEdge();
  }, [value]);

  const enabled = items.filter((it) => !it.disabled);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (asLinks || enabled.length === 0) return;
    const at = enabled.findIndex((it) => it.value === value);
    let next: TabItem<V> | undefined;
    if (e.key === "ArrowRight") next = enabled[(at + 1) % enabled.length];
    else if (e.key === "ArrowLeft") next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (!next) return;
    e.preventDefault();
    onChange?.(next.value);
    itemRefs.current.get(next.value)?.focus();
  };

  const cls = [
    "tabs",
    variant === "line" ? "tabs-line" : "tabs-seg",
    size === "sm" ? "tabs-sm" : "",
    stretch ? "tabs-stretch" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const body = items.map((it) => {
    const selected = it.value === value;
    const inner = (
      <>
        {it.icon ? <span className="tabs-icon" aria-hidden>{it.icon}</span> : null}
        <span className="tabs-label">{it.label}</span>
        {it.count !== undefined ? (
          <span className={`tabs-count${it.attention && it.count > 0 ? " attn" : ""}`}>{it.count}</span>
        ) : null}
      </>
    );
    const ref = (el: HTMLElement | null) => {
      if (el) itemRefs.current.set(it.value, el);
      else itemRefs.current.delete(it.value);
    };
    if (asLinks && it.href && !it.disabled) {
      return (
        <Link
          key={it.value}
          ref={ref}
          href={it.href}
          className="tabs-item"
          aria-current={selected ? "page" : undefined}
          data-selected={selected || undefined}
          title={it.title}
        >
          {inner}
        </Link>
      );
    }
    return (
      <button
        key={it.value}
        ref={ref}
        type="button"
        role={asLinks ? undefined : radio ? "radio" : "tab"}
        className="tabs-item"
        aria-checked={!asLinks && radio ? selected : undefined}
        aria-selected={!asLinks && !radio ? selected : undefined}
        data-selected={selected || undefined}
        tabIndex={asLinks ? undefined : it.value === focusValue ? 0 : -1}
        disabled={it.disabled}
        title={it.title}
        onClick={() => !selected && onChange?.(it.value)}
      >
        {inner}
      </button>
    );
  });

  const marker = <span className={variant === "line" ? "tabs-bar" : "tabs-thumb"} aria-hidden />;

  if (asLinks) {
    return (
      <nav ref={setRoot} className={cls} aria-label={label} data-stage={stage} data-edge={edge || undefined} onScroll={updateEdge}>
        {marker}
        {body}
      </nav>
    );
  }
  return (
    <div
      ref={setRoot}
      className={cls}
      role={radio ? "radiogroup" : "tablist"}
      aria-label={label}
      data-stage={stage}
      data-edge={edge || undefined}
      onScroll={updateEdge}
      onKeyDown={onKeyDown}
    >
      {marker}
      {body}
    </div>
  );
}
