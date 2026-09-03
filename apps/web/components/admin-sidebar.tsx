"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * 管理端侧边栏:菜单项 = 路由,选中态按路径前缀高亮。
 * 未上线的功能以禁用项占位(不做假路由)。
 */
const ITEMS: Array<{ label: string; href?: string; matchPrefix: string; live: boolean }> = [
  { label: "用户管理", href: "/admin/users", matchPrefix: "/admin/users", live: true },
  { label: "角色管理", href: "/admin/roles", matchPrefix: "/admin/roles", live: true },
  { label: "审核队列", matchPrefix: "/admin/review", live: false },
  { label: "运营工具", matchPrefix: "/admin/ops", live: false },
];

export function AdminSidebar() {
  const pathname = usePathname();
  return (
    <aside className="admin-sidebar">
      <p className="admin-menu-title">平台管理</p>
      <nav className="admin-menu">
        {ITEMS.map((item) =>
          item.live && item.href ? (
            <Link
              key={item.matchPrefix}
              href={item.href}
              className={`admin-menu-item${
                pathname.startsWith(item.matchPrefix) ? " active" : ""
              }`}
            >
              {item.label}
            </Link>
          ) : (
            <span key={item.matchPrefix} className="admin-menu-item disabled" title="即将上线">
              {item.label}
              <span className="soon">即将上线</span>
            </span>
          ),
        )}
      </nav>
    </aside>
  );
}
