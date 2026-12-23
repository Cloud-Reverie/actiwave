"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isImmersivePath } from "@/lib/immersive";
import { NavIcon } from "./nav-icons";
import { SiteHeader } from "./site-header";
import { SiteFooter } from "./site-footer";
import { SidebarShell } from "./sidebar-shell";
import { DiscardConfirmation } from "./discard-confirmation";
import { LocalModelPrompt } from "./local-model-prompt";
import { useToken } from "@/lib/token";

export function SiteFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  // 游客侧栏只有「发现作品」:「我的作品」点了也是跳登录,登录后才显示
  const signedIn = typeof useToken() === "string";
  if (isImmersivePath(path))
    return (
      <div className="player-surface" data-surface="player">
        {children}
        <DiscardConfirmation />
        <LocalModelPrompt />
      </div>
    );
  const publicArea = path === "/" || path.startsWith("/creator/");
  // 区域标记:非桌面档下创作端与后台不显示固定页脚(ADR-052);手机上 Wiki 用自己的顶栏(ADR-093)
  const area = path.startsWith("/create")
    ? "create"
    : path.startsWith("/admin")
      ? "admin"
      : path === "/wiki" || path.startsWith("/wiki/")
        ? "wiki"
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
                  icon: <NavIcon name="discover" />,
                  short: "发现",
                },
                ...(signedIn
                  ? [
                      {
                        label: "我的作品",
                        href: "/create/projects",
                        matchPrefix: "/create/projects",
                        live: true,
                        icon: <NavIcon name="projects" />,
                        short: "作品",
                      },
                    ]
                  : []),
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
      <LocalModelPrompt />
    </div>
  );
}
