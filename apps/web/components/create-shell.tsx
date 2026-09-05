"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isImmersivePath } from "@/lib/immersive";
import { CreateSidebar } from "@/components/create-sidebar";

/** 创作端壳:沉浸式路由(如分支图画布)下退壳全屏,否则侧边栏 + 主内容。 */
export function CreateShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (isImmersivePath(pathname)) return <>{children}</>;
  return (
    <div className="admin-shell">
      <CreateSidebar />
      <div className="admin-main">{children}</div>
    </div>
  );
}
