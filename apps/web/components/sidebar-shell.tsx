"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isCompactFormFactor, useFormFactor, type FormFactor } from "@/lib/form-factor";
import { BrandLogo } from "./brand-logo";
import { useAssistantDock } from "@/lib/assistant-dock";
/** 收起偏好按档位分开记(ADR-052):折叠屏默认收成图标栏,桌面默认展开 */
const storageKey = (ff: FormFactor) =>
  ff === "fold" ? "actiwave.sidebar.collapsed:fold" : "actiwave.sidebar.collapsed";
const defaultCollapsed = (ff: FormFactor) => ff === "fold";
export interface SidebarItem {
  label: string;
  href?: string;
  matchPrefix: string;
  live: boolean;
  /** 直接指定亮不亮(作品里的入口:下面还归着别的页面);缺省按 matchPrefix 对地址 */
  active?: boolean;
  icon: ReactNode;
  /** 收成图标栏时图标下面的两字简称;缺省取 label 前两个字 */
  short?: string;
  /** 用户表现出要去这一项(移上、聚焦、按下)时调用,用来预取目标页的数据 */
  onIntent?: () => void;
  /** 展开时跟在名称后面的小标记(如「我的额度」的可用点数) */
  badge?: ReactNode;
}
export function SidebarShell({
  areaName,
  items,
  secondaryItems = [],
}: {
  areaName: string;
  items: SidebarItem[];
  secondaryItems?: SidebarItem[];
}) {
  const pathname = usePathname();
  const formFactor = useFormFactor();
  const compactNav = isCompactFormFactor(formFactor);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const background = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".admin-main,.site-nav,.site-footer",
      ),
    );
    background.forEach((el) => {
      el.inert = true;
    });
    panelRef.current
      ?.querySelector<HTMLElement>(".sidebar-mobile-close")
      ?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          "a[href],button:not(:disabled)",
        ) ?? [],
      ).filter((el) => el.getClientRects().length);
      const first = nodes[0],
        last = nodes.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      background.forEach((el) => {
        el.inert = false;
      });
      document.removeEventListener("keydown", trap);
      if (previous?.isConnected) previous.focus();
    };
  }, [mobileOpen]);
  // 离开抽屉档位(旋转、拉宽窗口)时关闭抽屉
  useEffect(() => {
    if (!compactNav) setMobileOpen(false);
  }, [compactNav]);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(storageKey(formFactor));
    } catch {}
    setCollapsed(stored === null ? defaultCollapsed(formFactor) : stored === "1");
  }, [formFactor]);
  useEffect(() => {
    const show = () => setMobileOpen((v) => !v);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("actiwave:menu", show);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("actiwave:menu", show);
      window.removeEventListener("keydown", esc);
    };
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  const toggle = () =>
    setCollapsed((v) => {
      try {
        localStorage.setItem(storageKey(formFactor), v ? "0" : "1");
      } catch {}
      return !v;
    });
  const all = [...items, ...secondaryItems];
  const active = all.find((i) => i.active)?.matchPrefix ?? all
    .filter(
      (i) =>
        i.live &&
        (i.matchPrefix === "/"
          ? pathname === "/"
          : pathname === i.matchPrefix ||
            pathname.startsWith(i.matchPrefix + "/")),
    )
    .sort(
      (a, b) => b.matchPrefix.length - a.matchPrefix.length,
    )[0]?.matchPrefix;
  // 小秘书面板开着、桌面又不够宽(< 1600)时自动收成图标栏,不改用户记住的偏好(ADR-086 设计稿)
  const dock = useAssistantDock();
  const [narrowDesktop, setNarrowDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1599px)");
    const sync = () => setNarrowDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const compact = (collapsed || (dock.shown && narrowDesktop && formFactor === "desktop")) && !mobileOpen;
  const render = (item: SidebarItem) =>
    item.live && item.href ? (
      <Link
        key={item.matchPrefix}
        href={item.href}
        onClick={() => setMobileOpen(false)}
        onPointerEnter={item.onIntent}
        onFocus={item.onIntent}
        onTouchStart={item.onIntent}
        className={`admin-menu-item${item.matchPrefix === active ? " active" : ""}`}
        aria-current={item.matchPrefix === active ? "page" : undefined}
        title={item.label}
      >
        {item.icon}
        {compact ? (
          <span className="menu-short">{item.short ?? item.label.slice(0, 2)}</span>
        ) : (
          <>
            <span className="menu-label">{item.label}</span>
            {item.badge}
          </>
        )}
      </Link>
    ) : (
      <span
        key={item.matchPrefix}
        className="admin-menu-item disabled"
        title={`${item.label} · 规划中`}
      >
        {item.icon}
        {compact ? (
          <span className="menu-short">{item.short ?? item.label.slice(0, 2)}</span>
        ) : (
          <>
            <span className="menu-label">{item.label}</span>
            <span className="soon">规划中</span>
          </>
        )}
      </span>
    );
  return (
    <>
      {mobileOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="关闭导航"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        ref={panelRef}
        className={`admin-sidebar${compact ? " collapsed" : ""}${mobileOpen ? " mobile-open" : ""}`}
        aria-label={areaName}
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen || undefined}
      >
        <div className="admin-sidebar-head">
          {compact ? (
            <button
              type="button"
              className="sidebar-logo-btn"
              onClick={toggle}
              aria-label="展开侧边栏"
            >
              <BrandLogo size={24} />
            </button>
          ) : (
            <>
              <BrandLogo size={24} />
              <span className="admin-sidebar-title">{areaName}</span>
              <button
                type="button"
                className="sidebar-toggle"
                onClick={toggle}
                aria-label="收起侧边栏"
              >
                ‹
              </button>
            </>
          )}
          <button
            type="button"
            className="sidebar-mobile-close"
            aria-label="关闭导航"
            onClick={() => setMobileOpen(false)}
          >
            ✕
          </button>
        </div>
        <nav className="admin-menu">{items.map(render)}</nav>
        {secondaryItems.length > 0 && (
          <nav className="sidebar-project-nav" aria-label="当前作品">
            {!compact && <span className="nav-label">当前作品</span>}
            {secondaryItems.map(render)}
          </nav>
        )}
      </aside>
    </>
  );
}
