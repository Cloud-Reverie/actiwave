"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { usePrefetchProjectTab, type ProjectTab } from "@/lib/project-prefetch";

const icon = (d: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {d}
  </svg>
);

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
      icon: icon(
        <>
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M8 9h8M8 13h5" />
        </>,
      ),
    },
    {
      key: "structure",
      label: "结构",
      href: base,
      match: (p: string) => p === base || p === `${base}/`,
      icon: icon(<path d="M5 6h14M5 12h14M5 18h9" />),
    },
    {
      key: "codex",
      label: "设定",
      href: `${base}/codex`,
      match: (p: string) => p.startsWith(`${base}/codex`),
      icon: icon(
        <>
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20c1.5-4 4-6 7-6s5.5 2 7 6" />
        </>,
      ),
    },
    {
      key: "graph",
      label: "分支",
      href: `${base}/graph`,
      match: (p: string) => p.startsWith(`${base}/graph`),
      icon: icon(
        <>
          <circle cx="6" cy="6" r="2.2" />
          <circle cx="18" cy="9" r="2.2" />
          <circle cx="12" cy="18" r="2.2" />
          <path d="M8 7l8 1.5M7 8l4 8M17 11l-4 5" />
        </>,
      ),
    },
    {
      key: "frames",
      label: "首帧",
      href: `${base}/frames`,
      match: (p: string) => p.startsWith(`${base}/frames`),
      icon: icon(
        <>
          <rect x="3.5" y="5" width="7.5" height="6" rx="1.2" />
          <rect x="13" y="5" width="7.5" height="6" rx="1.2" />
          <rect x="3.5" y="13" width="7.5" height="6" rx="1.2" />
          <rect x="13" y="13" width="7.5" height="6" rx="1.2" />
        </>,
      ),
    },
    {
      key: "translate",
      label: "翻译",
      href: `${base}/translate`,
      match: (p: string) => p.startsWith(`${base}/translate`),
      icon: icon(
        <>
          <path d="M4 6h9M8.5 4v2M6 6c.5 3 2.5 5.5 5 7M11 6c-.7 3.2-3 6-6.5 7.5" />
          <path d="M12.5 20l3.5-8 3.5 8M13.6 17.5h4.8" />
        </>,
      ),
    },
    {
      key: "publish",
      label: "发布",
      href: `${base}/publish`,
      match: (p: string) => p.startsWith(`${base}/publish`),
      icon: icon(<path d="M12 16V4M7 9l5-5 5 5M5 20h14" />),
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
