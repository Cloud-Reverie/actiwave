"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BrandLogo } from "./brand-logo";
const STORAGE_KEY = "actiwave.sidebar.collapsed";
export interface SidebarItem {
  label: string;
  href?: string;
  matchPrefix: string;
  live: boolean;
  icon: ReactNode;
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
    const resize = () => {
      if (innerWidth > 760) setMobileOpen(false);
    };
    document.addEventListener("keydown", trap);
    window.addEventListener("resize", resize);
    return () => {
      background.forEach((el) => {
        el.inert = false;
      });
      document.removeEventListener("keydown", trap);
      window.removeEventListener("resize", resize);
      if (previous?.isConnected) previous.focus();
    };
  }, [mobileOpen]);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {}
  }, []);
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
        localStorage.setItem(STORAGE_KEY, v ? "0" : "1");
      } catch {}
      return !v;
    });
  const active = [...items, ...secondaryItems]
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
  const compact = collapsed && !mobileOpen;
  const render = (item: SidebarItem) =>
    item.live && item.href ? (
      <Link
        key={item.matchPrefix}
        href={item.href}
        onClick={() => setMobileOpen(false)}
        className={`admin-menu-item${item.matchPrefix === active ? " active" : ""}`}
        aria-current={item.matchPrefix === active ? "page" : undefined}
        title={item.label}
      >
        {item.icon}
        {!compact && <span className="menu-label">{item.label}</span>}
      </Link>
    ) : (
      <span
        key={item.matchPrefix}
        className="admin-menu-item disabled"
        title={`${item.label} · 规划中`}
      >
        {item.icon}
        {!compact && (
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
        {!compact && !pathname.startsWith("/admin") && (
          <div className="sidebar-invite">
            <strong>让灵感，开始起浪。</strong>
            <p>从一个念头，到可以亲自走进的故事。</p>
            <Link className="btn btn-primary btn-sm" href="/create/new">
              开始创作 →
            </Link>
          </div>
        )}
      </aside>
    </>
  );
}
