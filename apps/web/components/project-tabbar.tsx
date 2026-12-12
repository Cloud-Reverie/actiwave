"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { usePrefetchProjectTab, type ProjectTab } from "@/lib/project-prefetch";
import { NavIcon } from "./nav-icons";

/**
 * 作品内底部标签栏(手机竖屏,ADR-052):各编辑区单手可达。
 * 只在作品的一级页面出现;进入分镜等下一层时由页面自己的返回与保存条接管。
 * 显隐由 CSS 控制(只在宽 ≤ 760 显示),服务端与桌面无差异。
 */
export function ProjectTabBar({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const base = `/create/projects/${projectId}`;
  const prefetch = usePrefetchProjectTab(projectId);
  const tabs: Array<{ key: ProjectTab; label: string; href: string; match: (p: string) => boolean; icon: ReactNode }> = [
    {
      key: "overview",
      label: "概览",
      href: `${base}/overview`,
      match: (p: string) => p.startsWith(`${base}/overview`),
      icon: <NavIcon name="overview" size={20} />,
    },
    {
      key: "structure",
      label: "结构",
      href: base,
      match: (p: string) => p === base || p === `${base}/`,
      icon: <NavIcon name="structure" size={20} />,
    },
    {
      key: "codex",
      label: "人物",
      href: `${base}/codex`,
      match: (p: string) => p.startsWith(`${base}/codex`),
      icon: <NavIcon name="codex" size={20} />,
    },
    {
      key: "graph",
      label: "分支",
      href: `${base}/graph`,
      match: (p: string) => p.startsWith(`${base}/graph`),
      icon: <NavIcon name="graph" size={20} />,
    },
    {
      key: "frames",
      label: "首帧",
      href: `${base}/frames`,
      match: (p: string) => p.startsWith(`${base}/frames`),
      icon: <NavIcon name="frames" size={20} />,
    },
    {
      key: "translate",
      label: "翻译",
      href: `${base}/translate`,
      match: (p: string) => p.startsWith(`${base}/translate`),
      icon: <NavIcon name="translate" size={20} />,
    },
    {
      key: "publish",
      label: "发布",
      href: `${base}/publish`,
      match: (p: string) => p.startsWith(`${base}/publish`),
      icon: <NavIcon name="publish" size={20} />,
    },
  ];
  return (
    <nav className="project-tabbar" aria-label="作品内导航">
      {tabs.map((t) => {
        const active = t.match(pathname);
        return (
          <Link
            key={t.key}
            href={t.href}
            className={active ? "active" : undefined}
            aria-current={active ? "page" : undefined}
            onPointerEnter={() => prefetch(t.key)}
            onFocus={() => prefetch(t.key)}
            onTouchStart={() => prefetch(t.key)}
          >
            {t.icon}
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
