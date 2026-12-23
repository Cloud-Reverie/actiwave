"use client";

import { useAssistantStatus, useCan, useMe } from "@actiwave/api/react";
import Link from "next/link";
import Form from "next/form";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { isImmersivePath, projectIdFromPath } from "@/lib/immersive";
import { IconSearch } from "@/components/icons";
import { WorkSearch } from "@/components/work-search";
import { tokenStore, useToken } from "@/lib/token";
import { currentPath, loginHref } from "@/lib/login-redirect";
import { useLogout } from "@/lib/logout";
import { AssistantEntry } from "@/components/assistant/assistant-entry";
import { useAssistantDock } from "@/lib/assistant-dock";
import { PersonaAvatar } from "@/components/assistant/assistant-parts";

/** 头像底色:按用户名稳定取色,同一用户恒定(深水剧场色板,ADR-037) */
const AVATAR_COLORS = [1, 2, 3, 4, 5].map((i) => `var(--avatar-${i})`);

function pickColor(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

function Avatar({
  nickname,
  username,
  avatarUrl,
}: {
  nickname: string;
  username: string;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    // 头像是任意外链,走原生 img(next/image 需要预配远程域名)
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="avatar-img" src={avatarUrl} alt="" />;
  }
  const initial = (nickname || username).trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      className="avatar-fallback"
      style={{ background: pickColor(username) }}
    >
      {initial}
    </span>
  );
}

/**
 * 全站头部:未登录显示 登录/注册;登录后头像 + hover 下拉
 * (创作端 / 小秘书[对这个账号开放时] / 管理端[按策略 /admin 判定,ADR-012] / 账号设置 / 帮助)。
 * token 三态:undefined=水合中(占位防闪动) / null=未登录 / string=已登录。
 */
export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };
    if (!menuOpen) return;
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menuOpen]);
  const logout = useLogout();
  const token = useToken();
  const me = useMe(typeof token === "string");
  const canAdmin = useCan("/admin", typeof token === "string");
  // 小秘书区的入口:小秘书对这个账号开放时才显示(总开关、模型、创作者身份)
  const assistant = useAssistantStatus(typeof token === "string");
  const assistantHere = useAssistantDock().hosted;
  // 在作品页里时,顶栏搜索改搜本作品(人物、场景、分镜)
  const projectId = projectIdFromPath(pathname ?? "");
  const workId = projectId && projectId !== "new" && typeof token === "string" ? projectId : null;
  const wiki = pathname === "/wiki" || pathname.startsWith("/wiki/");
  // 沉浸式路由(画布等)隐藏顶部栏,让内容铺满视口
  if (isImmersivePath(pathname)) return null;

  return (
    <nav className="site-nav" aria-label="主导航">
      <button
        type="button"
        className="mobile-menu-toggle"
        aria-label="打开导航"
        onClick={() => window.dispatchEvent(new Event("actiwave:menu"))}
      >
        ☰
      </button>
      <Link className="brand" href="/" aria-label="凌波 ActiWave 首页">
        <BrandLogo wordmark />
        <span className="brand-compact">
          <BrandLogo size={36} />
        </span>
      </Link>
      <Link href="/" className="site-nav-link" aria-current={pathname === "/" ? "page" : undefined}>
        作品
      </Link>
      <Link href="/wiki" className="site-nav-link" aria-current={wiki ? "page" : undefined}>
        帮助
      </Link>
      {workId ? (
        <WorkSearch key={workId} projectId={workId} />
      ) : wiki ? (
        <Form className="header-search" action="/wiki" role="search">
          <input name="q" aria-label="搜索 Wiki" placeholder="搜索 Wiki…" maxLength={60} />
          <button type="submit" aria-label="搜索">
            <IconSearch size={15} />
          </button>
        </Form>
      ) : (
        <form className="header-search" action="/" method="get" role="search">
          <input
            name="q"
            aria-label="搜索公开作品"
            placeholder="搜索公开作品…"
            maxLength={100}
          />
          <button type="submit" aria-label="搜索">
            <IconSearch size={15} />
          </button>
        </form>
      )}
      <span className="spacer" />
      {/* 小秘书入口:这一页挂着小秘书时才有(ADR-086;ADR-094 起不在作品里也能问) */}
      {assistantHere && <AssistantEntry />}
      <Link className="btn btn-primary nav-create" href="/create/new">
        ＋ 开始创作
      </Link>
      {token === null && (
        <>
          <Link href={loginHref(pathname)}>登录</Link>
          <Link href="/register">注册</Link>
        </>
      )}
      {token === undefined && (
        <span className="avatar-placeholder" aria-hidden />
      )}
      {typeof token === "string" &&
        (me.data ? (
          <div
            ref={menu}
            className={`user-menu${menuOpen ? " menu-open" : ""}`}
          >
            <button
              type="button"
              className="user-trigger"
              aria-haspopup="menu"
              aria-label="打开用户菜单"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <Avatar
                nickname={me.data.nickname}
                username={me.data.username}
                avatarUrl={me.data.avatarUrl}
              />
              <span className="user-name">
                {me.data.nickname || me.data.username}
              </span>
              <span className="caret" aria-hidden>
                ▾
              </span>
            </button>
            <div className="user-dropdown" role="menu">
              <div className="dropdown-header">
                <div className="dropdown-name">{me.data.nickname}</div>
                <div className="dropdown-username">@{me.data.username}</div>
              </div>
              <Link role="menuitem" href="/create">
                创作端
              </Link>
              {assistant.data?.enabled && (
                <Link role="menuitem" href="/assistant" className="dropdown-assistant">
                  小秘书
                  <span className="dropdown-asst-face">
                    <PersonaAvatar persona={assistant.data.persona} size={20} />
                  </span>
                </Link>
              )}
              {canAdmin.data?.allowed && (
                <Link role="menuitem" href="/admin">
                  管理端
                </Link>
              )}
              <Link role="menuitem" href="/account">
                账号设置
              </Link>
              <Link role="menuitem" href="/wiki">
                帮助
              </Link>
              <button
                type="button"
                role="menuitem"
                className="dropdown-logout"
                onClick={() => {
                  setMenuOpen(false);
                  void logout();
                }}
              >
                退出登录
              </button>
            </div>
          </div>
        ) : me.isError ? (
          // 有令牌但取不到账号信息(服务出错、网络断开):给一个出口,不挂着点不动的空头像
          <button
            type="button"
            className="nav-relogin"
            title="读取账号信息失败"
            onClick={() => {
              tokenStore.clear();
              window.location.assign(loginHref(currentPath()));
            }}
          >
            重新登录
          </button>
        ) : (
          <span className="avatar-placeholder" aria-hidden />
        ))}
    </nav>
  );
}
