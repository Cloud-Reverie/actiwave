"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isCanvasPath, isImmersivePath, projectIdFromPath } from "@/lib/immersive";
import { AssetDock } from "./asset-dock";
import { SurfaceProvider } from "./surface";
import { CreateSidebar } from "@/components/create-sidebar";
import { ProjectTabBar } from "./project-tabbar";

/** 创作端壳:沉浸式路由(如分支图画布)下退壳全屏,否则侧边栏 + 主内容。 */
export function CreateShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (isImmersivePath(pathname)) return <>{children}</>;
  const surface = /\/graph\/?$/.test(pathname) ? "canvas" : "workbench";
  // 编辑器路由带右侧资产栏(ADR-051);作品概览页(/create/projects/{id})不带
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
          data-surface={surface}
          className={`admin-main${isCanvasPath(pathname) ? " canvas-main" : ""}`}
        >
          {children}
        </div>
      </SurfaceProvider>
      {/* 作品一级页面带底部标签栏(手机竖屏显示,ADR-052);分镜工作台是下一层,不带 */}
      {tabProject && <ProjectTabBar projectId={tabProject} />}
      {dockProject && <AssetDock key={dockProject} projectId={dockProject} surface={surface} />}
    </div>
  );
}
