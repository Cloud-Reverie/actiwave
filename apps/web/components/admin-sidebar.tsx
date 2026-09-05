"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "./brand-logo";

/**
 * 管理端侧边栏:可折叠(展开 = 图标+标题,收起 = 仅图标;localStorage 记忆)。
 * 菜单项 = 路由,选中态按路径前缀高亮;未上线功能以禁用项占位(不做假路由)。
 */

const STORAGE_KEY = "actiwave.sidebar.collapsed";

/** 菜单图标:16px 线性(内联 path,无外部依赖) */
const ICONS: Record<string, ReactNode> = {
  users: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" />
      <path d="M15.5 5.4a3.2 3.2 0 0 1 0 5.7" />
      <path d="M17.6 14.9c1.7.6 2.7 1.9 3.1 3.6" />
    </svg>
  ),
  roles: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.2 5 5.8v5c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9v-5L12 3.2Z" />
      <path d="M9.2 11.6l2 2 3.6-3.8" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5.5h16v10.5H9.5L5 19.5V16H4Z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </svg>
  ),
  ops: (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="7" width="12" height="9.5" rx="1.5" />
      <path d="M15.5 10.5 20.5 8v7.5l-5-2.5" />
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
  { label: "用户管理", href: "/admin/users", matchPrefix: "/admin/users", live: true, icon: "users" },
  { label: "角色管理", href: "/admin/roles", matchPrefix: "/admin/roles", live: true, icon: "roles" },
  { label: "审核队列", matchPrefix: "/admin/review", live: false, icon: "review" },
  { label: "运营工具", matchPrefix: "/admin/ops", live: false, icon: "ops" },
];

export function AdminSidebar({ areaName = "平台管理" }: { areaName?: string }) {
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
