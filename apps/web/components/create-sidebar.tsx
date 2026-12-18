"use client";

import { usePathname } from "next/navigation";
import { useCan } from "@actiwave/api/react";
import { projectIdFromPath } from "@/lib/immersive";
import { usePrefetchProjectTab } from "@/lib/project-prefetch";
import { NavIcon } from "./nav-icons";
import { SidebarShell } from "./sidebar-shell";

/** 创作端侧边栏:配置即用(壳在 sidebar-shell.tsx) */

export function CreateSidebar() {
  const id = projectIdFromPath(usePathname());
  const base = id ? `/create/projects/${id}` : "";
  const prefetch = usePrefetchProjectTab(id);
  // 「规划中」的入口点进去没有东西,只给管理员看(UI 巡检 2026-12)
  const canAdmin = useCan("/admin").data?.allowed === true;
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
                icon: <NavIcon name="overview" />,
                short: "概览",
                onIntent: () => prefetch("overview"),
              },
              {
                label: "作品结构",
                href: base,
                matchPrefix: base,
                live: true,
                icon: <NavIcon name="structure" />,
                short: "结构",
                onIntent: () => prefetch("structure"),
              },
              {
                label: "人物与场景",
                href: `${base}/codex`,
                matchPrefix: `${base}/codex`,
                live: true,
                icon: <NavIcon name="codex" />,
                short: "人物",
                onIntent: () => prefetch("codex"),
              },
              {
                label: "剧情分支",
                href: `${base}/graph`,
                matchPrefix: `${base}/graph`,
                live: true,
                icon: <NavIcon name="graph" />,
                short: "分支",
                onIntent: () => prefetch("graph"),
              },
              {
                label: "首帧墙",
                href: `${base}/frames`,
                matchPrefix: `${base}/frames`,
                live: true,
                icon: <NavIcon name="frames" />,
                short: "首帧",
                onIntent: () => prefetch("frames"),
              },
              {
                label: "路径表",
                href: `${base}/paths`,
                matchPrefix: `${base}/paths`,
                live: true,
                icon: <NavIcon name="paths" />,
                short: "路径",
                onIntent: () => prefetch("paths"),
              },
              {
                label: "翻译",
                href: `${base}/translate`,
                matchPrefix: `${base}/translate`,
                live: true,
                icon: <NavIcon name="translate" />,
                short: "翻译",
                onIntent: () => prefetch("translate"),
              },
              {
                label: "发布作品",
                href: `${base}/publish`,
                matchPrefix: `${base}/publish`,
                live: true,
                icon: <NavIcon name="publish" />,
                short: "发布",
                onIntent: () => prefetch("publish"),
              },
            ]
          : []
      }
      items={[
        {
          label: "我的作品",
          href: "/create/projects",
          matchPrefix: "/create/projects",
          live: true,
          icon: <NavIcon name="projects" />,
          short: "作品",
        },
        {
          label: "任务队列",
          href: "/create/tasks",
          matchPrefix: "/create/tasks",
          live: true,
          icon: <NavIcon name="tasks" />,
          short: "任务",
        },
        {
          label: "我的额度",
          href: "/create/quota",
          matchPrefix: "/create/quota",
          live: true,
          icon: <NavIcon name="quota" />,
          short: "额度",
        },
        {
          label: "资产库",
          href: "/create/assets",
          matchPrefix: "/create/assets",
          live: true,
          icon: <NavIcon name="assets" />,
          short: "资产",
        },
        ...(canAdmin
          ? [
              {
                label: "设定集模板",
                matchPrefix: "/create/codex-templates",
                live: false,
                icon: <NavIcon name="templates" />,
                short: "模板",
              },
            ]
          : []),
      ]}
    />
  );
}
