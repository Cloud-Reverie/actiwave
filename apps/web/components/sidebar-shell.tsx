"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "./brand-logo";

/**
 * 可折叠侧边栏共享壳(admin/create 同构):
 * - 展开态:logo + 区域标题 + 收起钮;菜单项 = 图标 + 标题;
 * - 收起态:顶部仅 logo(居中,与下方图标对齐,点击展开),菜单仅图标(title 提示);
 * - 折叠状态 localStorage 全局共享(跨页/跨区域一致)。
 */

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
}: {
  areaName: string;
  items: SidebarItem[];
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState<boolean | null>(null);

  useEffect(() => {
    setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
  }, []);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !(prev ?? false);
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  };

  const isCollapsed = collapsed === true;

  // 选中态:前缀命中者取最长(否则 /admin/llm 会与 /admin/llm/routes 等子页同时高亮)
  const activePrefix = items
    .filter((i) => i.live && pathname.startsWith(i.matchPrefix))
    .reduce((best, i) => (i.matchPrefix.length > best.length ? i.matchPrefix : best), "");
  const chevron = (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={{
        transform: isCollapsed ? "rotate(180deg)" : "none",
        transition: "transform .2s",
      }}
    >
      <path d="M14.5 6.5 8 12l6.5 5.5" />
    </svg>
  );

  return (
    <aside className={`admin-sidebar${isCollapsed ? " collapsed" : ""}`}>
      <div className="admin-sidebar-head">
        {isCollapsed ? (
          // 收起态:仅 logo,与下方图标对齐;点击即展开
          <button
            type="button"
            className="sidebar-logo-btn"
            onClick={toggle}
            aria-label="展开侧边栏"
            title="展开"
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
              title="收起"
            >
              {chevron}
            </button>
          </>
        )}
      </div>

      <nav className="admin-menu">
        {items.map((item) =>
          item.live && item.href ? (
            <Link
              key={item.matchPrefix}
              href={item.href}
              className={`admin-menu-item${
                item.matchPrefix === activePrefix ? " active" : ""
              }`}
              title={item.label}
            >
              {item.icon}
              {!isCollapsed && <span className="menu-label">{item.label}</span>}
            </Link>
          ) : (
            <span
              key={item.matchPrefix}
              className="admin-menu-item disabled"
              title={`${item.label}(即将上线)`}
            >
              {item.icon}
              {!isCollapsed && (
                <>
                  <span className="menu-label">{item.label}</span>
                  <span className="soon">即将上线</span>
                </>
              )}
            </span>
          ),
        )}
      </nav>
    </aside>
  );
}
