"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "./brand-logo";

/** 创作端侧边栏:与管理端同构(可折叠 + 路由项 + 选中态 + 占位禁用) */

const STORAGE_KEY = "actiwave.sidebar.collapsed";

const ICONS: Record<string, ReactNode> = {
  projects: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 9.5h17" />
      <path d="M7 14.5h6M7 16.8h3.5" />
    </svg>
  ),
  assets: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 16.5V8.2c0-.7.4-1.3 1-1.6l6.5-3.4 6.5 3.4c.6.3 1 .9 1 1.6v8.3" />
      <path d="M4 16.5 12 20l8-3.5" />
      <circle cx="12" cy="11" r="2.2" />
    </svg>
  ),
  codex: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 4.5h11.5a2 2 0 0 1 2 2V19.5H7a2 2 0 0 1-2-2V4.5Z" />
      <path d="M5 17.5a2 2 0 0 1 2-2h11.5" />
      <path d="M9 8.5h5M9 11h3.5" />
    </svg>
  ),
};

const ITEMS: Array<{
  label: string;
  href?: string;
  matchPrefix: string;
  live: boolean;
  icon: string;
}> = [
  { label: "我的作品", href: "/create/projects", matchPrefix: "/create/projects", live: true, icon: "projects" },
  { label: "资产库", matchPrefix: "/create/assets", live: false, icon: "assets" },
  { label: "设定集模板", matchPrefix: "/create/codex-templates", live: false, icon: "codex" },
];

export function CreateSidebar({ areaName = "创作中心" }: { areaName?: string }) {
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

  return (
    <aside className={`admin-sidebar${isCollapsed ? " collapsed" : ""}`}>
      <div className="admin-sidebar-head">
        <BrandLogo size={24} />
        {!isCollapsed && <span className="admin-sidebar-title">{areaName}</span>}
        <button
          type="button"
          className="sidebar-toggle"
          onClick={toggle}
          aria-label={isCollapsed ? "展开侧边栏" : "收起侧边栏"}
          title={isCollapsed ? "展开" : "收起"}
        >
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
        </button>
      </div>

      <nav className="admin-menu">
        {ITEMS.map((item) =>
          item.live && item.href ? (
            <Link
              key={item.matchPrefix}
              href={item.href}
              className={`admin-menu-item${
                pathname.startsWith(item.matchPrefix) ? " active" : ""
              }`}
              title={item.label}
            >
              {ICONS[item.icon]}
              {!isCollapsed && <span className="menu-label">{item.label}</span>}
            </Link>
          ) : (
            <span
              key={item.matchPrefix}
              className="admin-menu-item disabled"
              title={`${item.label}(即将上线)`}
            >
              {ICONS[item.icon]}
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
