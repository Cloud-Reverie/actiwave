"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useCoarsePointer } from "@/lib/form-factor";
import { useLongPressContextMenu } from "@/lib/long-press";
import { isCanvasPath, isImmersivePath, projectIdFromPath } from "@/lib/immersive";
import { AssetDock } from "./asset-dock";
import { SurfaceProvider } from "./surface";
import { CreateSidebar } from "@/components/create-sidebar";
import { ProjectTabBar } from "./project-tabbar";
import { useWorkTheme } from "./work-theme";
import { useIdlePrefetchProject } from "@/lib/project-prefetch";
import { recordLastEdit } from "@/lib/last-edit";
import { NavProgress, useContentTransition } from "./content-transition";
import { AssistantHost } from "./assistant/assistant-dock";

/** 创作端壳:沉浸式路由(如分支图画布)下退壳全屏,否则侧边栏 + 主内容。 */
export function CreateShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const mainRef = useRef<HTMLDivElement>(null);
  const coarse = useCoarsePointer();
  // 触屏长按 = 右键:设定集 / 作品结构 / 剧情画布的右键菜单统一由这里接上(ADR-052)
  const canvasRoute = isCanvasPath(pathname) && !isImmersivePath(pathname);
  useLongPressContextMenu(mainRef, coarse && canvasRoute);
  const workTheme = useWorkTheme(pathname);
  // 切页时只有内容区有反馈：顶部进度条 + 旧内容变淡 + 新内容淡入（壳不动，PR 18 / P-124）
  const transition = useContentTransition(mainRef, pathname, workTheme.pending);
  // 作品内切页面时内容直接用缓存画出来,不整块换成加载态(见 lib/project-prefetch.ts)
  useIdlePrefetchProject(projectIdFromPath(pathname));
  // 概览「继续编辑」回到这里(只记编辑类页面,见 lib/last-edit.ts)
  useEffect(() => {
    if (pathname) recordLastEdit(pathname, window.location.search);
  }, [pathname]);
  if (isImmersivePath(pathname)) return <>{children}</>;
  // 作品页跟主题明暗（ADR-053 修订）：深色主题的作品页用夜色表面
  const surface = workTheme.dark ? "player" : "workbench";
  // 编辑器路由带右侧资产栏(ADR-051);概览页(/create/projects/{id})不带
  const dockProject =
    isCanvasPath(pathname) && /\/(codex|graph)(\/|$)/.test(pathname) ? projectIdFromPath(pathname) : null;
  const projectId = projectIdFromPath(pathname);
  const tabProject =
    projectId && projectId !== "new" && !/\/graph\/shot\//.test(pathname) ? projectId : null;
  return (
    <div className="admin-shell">
      <CreateSidebar />
      <SurfaceProvider value={surface}>
        <div
          ref={mainRef}
          data-surface={surface}
          data-theme-tier={workTheme.style ? workTheme.tier : undefined}
          data-theme-pending={workTheme.pending || undefined}
          data-nav-pending={transition.navPending || undefined}
          style={workTheme.style}
          className={`admin-main${isCanvasPath(pathname) ? " canvas-main" : ""}`}
        >
          {children}
        </div>
      </SurfaceProvider>
      <NavProgress busy={transition.busy} anchorRef={mainRef} />
      {/* 作品一级页面带底部标签栏(手机竖屏显示,ADR-052);分镜工作台是下一层,不带 */}
      {tabProject && <ProjectTabBar projectId={tabProject} />}
      {dockProject && <AssetDock key={dockProject} projectId={dockProject} surface={surface} />}
      {/* 小秘书面板(ADR-086),桌面占右侧一列;不在作品里时只回答平台怎么用(ADR-094) */}
      <AssistantHost projectId={projectId && projectId !== "new" ? projectId : null} />
    </div>
  );
}
