"use client";

import { usePathname } from "next/navigation";
import { projectIdFromPath } from "@/lib/immersive";
import { usePrefetchProjectTab } from "@/lib/project-prefetch";
import { SidebarShell } from "./sidebar-shell";

/** 创作端侧边栏:配置即用(壳在 sidebar-shell.tsx) */

const ICONS = {
  projects: (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M3.5 9.5h17" />
      <path d="M7 14.5h6M7 16.8h3.5" />
    </svg>
  ),
  assets: (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 16.5V8.2c0-.7.4-1.3 1-1.6l6.5-3.4 6.5 3.4c.6.3 1 .9 1 1.6v8.3" />
      <path d="M4 16.5 12 20l8-3.5" />
      <circle cx="12" cy="11" r="2.2" />
    </svg>
  ),
  codex: (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M5 4.5h11.5a2 2 0 0 1 2 2V19.5H7a2 2 0 0 1-2-2V4.5Z" />
      <path d="M5 17.5a2 2 0 0 1 2-2h11.5" />
      <path d="M9 8.5h5M9 11h3.5" />
    </svg>
  ),
  tasks: (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4.5 6.5h9M4.5 12h9M4.5 17.5h6" />
      <circle cx="17.5" cy="15.5" r="4" />
      <path d="M17.5 13.7v1.8l1.3.9" />
    </svg>
  ),
};

export function CreateSidebar() {
  const id = projectIdFromPath(usePathname());
  const base = id ? `/create/projects/${id}` : "";
  const prefetch = usePrefetchProjectTab(id);
  return (
    <SidebarShell
      areaName="创作中心"
      secondaryItems={
        id
          ? [
              {
                label: "作品概览",
                href: `${base}/overview`,
                matchPrefix: `${base}/overview`,
                live: true,
                icon: ICONS.projects,
                onIntent: () => prefetch("overview"),
              },
              {
                label: "作品结构",
                href: base,
                matchPrefix: base,
                live: true,
                icon: ICONS.projects,
                onIntent: () => prefetch("structure"),
              },
              {
                label: "人物与场景",
                href: `${base}/codex`,
                matchPrefix: `${base}/codex`,
                live: true,
                icon: ICONS.codex,
                onIntent: () => prefetch("codex"),
              },
              {
                label: "剧情分支",
                href: `${base}/graph`,
                matchPrefix: `${base}/graph`,
                live: true,
                icon: ICONS.tasks,
                onIntent: () => prefetch("graph"),
              },
              {
                label: "首帧墙",
                href: `${base}/frames`,
                matchPrefix: `${base}/frames`,
                live: true,
                icon: ICONS.assets,
                onIntent: () => prefetch("frames"),
              },
              {
                label: "路径表",
                href: `${base}/paths`,
                matchPrefix: `${base}/paths`,
                live: true,
                icon: ICONS.tasks,
                onIntent: () => prefetch("paths"),
              },
              {
                label: "翻译",
                href: `${base}/translate`,
                matchPrefix: `${base}/translate`,
                live: true,
                icon: ICONS.codex,
                onIntent: () => prefetch("translate"),
              },
              {
                label: "发布作品",
                href: `${base}/publish`,
                matchPrefix: `${base}/publish`,
                live: true,
                icon: ICONS.assets,
                onIntent: () => prefetch("publish"),
              },
            ]
          : []
      }
      items={[
        {
          label: "开始创作",
          href: "/create/new",
          matchPrefix: "/create/new",
          live: true,
          icon: <span aria-hidden>＋</span>,
        },
        {
          label: "我的作品",
          href: "/create/projects",
          matchPrefix: "/create/projects",
          live: true,
          icon: ICONS.projects,
        },
        {
          label: "任务队列",
          href: "/create/tasks",
          matchPrefix: "/create/tasks",
          live: true,
          icon: ICONS.tasks,
        },
        {
          label: "资产库",
          href: "/create/assets",
          matchPrefix: "/create/assets",
          live: true,
          icon: ICONS.assets,
        },
        {
          label: "设定集模板",
          matchPrefix: "/create/codex-templates",
          live: false,
          icon: ICONS.codex,
        },
      ]}
    />
  );
}
