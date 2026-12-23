"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PROJECT_PAGES, projectPageOf } from "@/lib/project-nav";
import { usePrefetchProjectTab } from "@/lib/project-prefetch";
import { NavIcon } from "./nav-icons";

/**
 * 作品内底部标签栏(手机竖屏,ADR-052;ADR-093 起和侧栏同样五项):各编辑区单手可达。
 * 只在作品的一级页面出现;进入分镜等下一层时由页面自己的返回与保存条接管。
 * 显隐由 CSS 控制(只在宽 ≤ 760 显示),服务端与桌面无差异。
 */
export function ProjectTabBar({ projectId }: { projectId: string }) {
  const page = projectPageOf(usePathname());
  const prefetch = usePrefetchProjectTab(projectId);
  return (
    <nav className="project-tabbar" aria-label="作品内导航">
      {PROJECT_PAGES.map((p) => (
        <Link
          key={p.key}
          href={`/create/projects/${projectId}${p.path}`}
          className={p.key === page ? "active" : undefined}
          aria-current={p.key === page ? "page" : undefined}
          onPointerEnter={() => prefetch(p.key)}
          onFocus={() => prefetch(p.key)}
          onTouchStart={() => prefetch(p.key)}
        >
          <NavIcon name={p.key} size={20} />
          <span>{p.short}</span>
        </Link>
      ))}
    </nav>
  );
}
