"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isImmersivePath } from "@/lib/immersive";
import { SiteHeader } from "./site-header";
import { SiteFooter } from "./site-footer";
import { SidebarShell } from "./sidebar-shell";
import { DiscardConfirmation } from "./discard-confirmation";

export function SiteFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (isImmersivePath(path))
    return (
      <div className="player-surface" data-surface="player">
        {children}
        <DiscardConfirmation />
      </div>
    );
  const publicArea = path === "/" || path.startsWith("/creator/");
  // 区域标记:非桌面档下创作端与后台不显示固定页脚(ADR-052)
  const area = path.startsWith("/create")
    ? "create"
    : path.startsWith("/admin")
      ? "admin"
      : publicArea
        ? "public"
        : "other";
  return (
    <div className="site-frame" data-area={area}>
      <a href="#main-content" className="skip-link">
        跳到内容
      </a>
      <SiteHeader />
      <div className="site-content" id="main-content" tabIndex={-1}>
        {publicArea ? (
          <div className="admin-shell public-shell">
            <SidebarShell
              areaName="发现故事"
              items={[
                {
                  label: "发现作品",
                  href: "/",
                  matchPrefix: "/",
                  live: true,
                  icon: <span aria-hidden>◈</span>,
                },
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
                  icon: <span aria-hidden>▤</span>,
                },
              ]}
            />
            <div className="admin-main public-main">{children}</div>
          </div>
        ) : (
          children
        )}
      </div>
      <SiteFooter />
      <DiscardConfirmation />
    </div>
  );
}
