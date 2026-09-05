"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** 创作端侧边栏:与管理端同构(路由项 + 选中态 + 占位禁用) */
const ITEMS: Array<{ label: string; href?: string; matchPrefix: string; live: boolean }> = [
  { label: "我的作品", href: "/create/projects", matchPrefix: "/create/projects", live: true },
  { label: "资产库", matchPrefix: "/create/assets", live: false },
  { label: "设定集模板", matchPrefix: "/create/codex-templates", live: false },
];

export function CreateSidebar() {
  const pathname = usePathname();
  return (
    <aside className="admin-sidebar">
      <p className="admin-menu-title">创作中心</p>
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
