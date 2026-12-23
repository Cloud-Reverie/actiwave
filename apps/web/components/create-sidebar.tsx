"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { workSteps, type WorkProgress } from "@actiwave/api";
import { useCan, useCodexLinkStatus, useCreatorCredits, useWorkProgress } from "@actiwave/api/react";
import { points } from "@/lib/usage-format";
import { shortPoints } from "@/lib/credits-format";
import { projectIdFromPath } from "@/lib/immersive";
import { usePrefetchProjectTab } from "@/lib/project-prefetch";
import { PROJECT_PAGES, projectPageOf, type ProjectPage } from "@/lib/project-nav";
import { IconCheck } from "./icons";
import { NavIcon } from "./nav-icons";
import { SidebarShell } from "./sidebar-shell";

/** 创作端侧边栏:配置即用(壳在 sidebar-shell.tsx) */

/**
 * 「我的额度」后面的可用点数(ADR-085):手动发起能用的额度池合计(负数按 0),低于本期发放的一成时标黄。
 * 没有套餐(还不是创作者)时不显示。30 秒刷新一次。
 */
function CreditsBadge() {
  const { data } = useCreatorCredits();
  if (!data?.plan) return null;
  const granted = data.pools.filter((p) => p.kind !== "compensation" && p.manualRank !== null).reduce((n, p) => n + p.grantedMpt, 0);
  const low = granted > 0 && data.generateMpt < granted / 10;
  return (
    <span className={`menu-credits${low ? " low" : ""}`} title={`${low ? "可用于生成的点数不多了" : "可用于生成的点数"}：${points(data.generateMpt)}`}>
      {shortPoints(data.generateMpt)}
    </span>
  );
}

/** 作品入口右边的真实进度(ADR-094):人物有几个定了长相,几拍有画面;做完了打勾 */
function ProgressBadge({ page, progress }: { page: ProjectPage["key"]; progress: WorkProgress }) {
  const { counts: c, steps } = workSteps(progress);
  const done = (title: string) => (
    <span className="menu-progress done" title={title}>
      <IconCheck size={14} aria-label="已完成" />
    </span>
  );
  if (page === "codex" && c.characters > 0)
    return c.looks === c.characters ? done(`${c.characters} 个人物都定了长相`) : <span className="menu-progress" title={`${c.characters} 个人物里 ${c.looks} 个定了长相`}>{c.looks}/{c.characters}</span>;
  if (page === "frames" && c.beats > 0)
    return c.framed === c.beats && steps[2]!.state === "done"
      ? done(`${c.beats} 拍都有画面，${c.filmed} 拍有视频`)
      : <span className="menu-progress" title={`${c.beats} 拍里 ${c.framed} 拍有画面`}>{c.framed}/{c.beats}</span>;
  if (page === "publish" && progress.published && !progress.published.changed) return done(`第 ${progress.published.version} 版已经发布，草稿没有新改动`);
  return null;
}

export function CreateSidebar() {
  const pathname = usePathname();
  const id = projectIdFromPath(pathname);
  const page = projectPageOf(pathname);
  const { data: progress, refetch } = useWorkProgress(id ?? "");
  // 侧栏一直挂着不重新取数:换页时补取一次,刚在上一页做的改动这里才看得到
  useEffect(() => {
    if (id) void refetch();
  }, [pathname, id, refetch]);
  const base = id ? `/create/projects/${id}` : "";
  const prefetch = usePrefetchProjectTab(id);
  // 「规划中」的入口点进去没有东西,只给管理员看(UI 巡检 2026-12)
  const canAdmin = useCan("/admin").data?.allowed === true;
  // 「自带模型」只给套餐开了这项功能的创作者看(ADR-092)
  const ownModels = useCodexLinkStatus().data?.allowed === true;
  return (
    <SidebarShell
      areaName="创作中心"
      secondaryItems={
        id
          ? PROJECT_PAGES.map((p) => ({
              label: p.label,
              href: `${base}${p.path}`,
              matchPrefix: `${base}${p.path}`,
              active: page === p.key,
              live: true,
              icon: <NavIcon name={p.key} />,
              short: p.short,
              badge: progress ? <ProgressBadge page={p.key} progress={progress} /> : undefined,
              onIntent: () => prefetch(p.key),
            }))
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
          badge: <CreditsBadge />,
        },
        ...(ownModels
          ? [
              {
                label: "自带模型",
                href: "/create/own-models",
                matchPrefix: "/create/own-models",
                live: true,
                icon: <NavIcon name="own-models" />,
                short: "自带",
                badge: <span className="menu-tag">实验</span>,
              },
            ]
          : []),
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
