"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isCanvasPath, isImmersivePath } from "@/lib/immersive";
import { SurfaceProvider } from "./surface";
import { CreateSidebar } from "@/components/create-sidebar";

/** 创作端壳:沉浸式路由(如分支图画布)下退壳全屏,否则侧边栏 + 主内容。 */
export function CreateShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (isImmersivePath(pathname)) return <>{children}</>;
  const surface = /\/graph\/?$/.test(pathname) ? "canvas" : "workbench";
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
    </div>
  );
}
