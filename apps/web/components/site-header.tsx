"use client";

import { useCan, useMe } from "@actiwave/api/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { isImmersivePath } from "@/lib/immersive";
import { useToken } from "@/lib/token";

/** 头像底色:按用户名稳定取色,同一用户恒定(深水剧场色板,ADR-037) */
const AVATAR_COLORS = ["#0e7490", "#7c66e8", "#b45309", "#be185d", "#0d9488"];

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
    <span className="avatar-fallback" style={{ background: pickColor(username) }}>
      {initial}
    </span>
  );
}

/**
 * 全站头部:未登录显示 登录/注册;登录后头像 + hover 下拉
 * (创作端 / 管理端[按策略 /admin 判定,ADR-012] / 账号设置)。
 * token 三态:undefined=水合中(占位防闪动) / null=未登录 / string=已登录。
 */
export function SiteHeader() {
  const token = useToken();
  const me = useMe(typeof token === "string");
  const canAdmin = useCan("/admin", typeof token === "string");
  // 沉浸式路由(画布等)隐藏顶部栏,让内容铺满视口
  if (isImmersivePath(usePathname())) return null;

  return (
    <nav className="site-nav">
      <Link className="brand" href="/" aria-label="凌波 ActiWave 首页">
        <BrandLogo size={26} />
        <span className="brand-word">
          凌波 <em>ActiWave</em>
        </span>
      </Link>
      <Link href="/" className="site-nav-link">
        作品
      </Link>
      <span className="spacer" />
      {token === null && (
        <>
          <Link href="/login">登录</Link>
          <Link href="/register">注册</Link>
        </>
      )}
      {token === undefined && <span className="avatar-placeholder" aria-hidden />}
      {typeof token === "string" &&
        (me.data ? (
          <div className="user-menu">
            <button
              type="button"
              className="user-trigger"
              aria-haspopup="menu"
              aria-label="打开用户菜单"
            >
              <Avatar
                nickname={me.data.nickname}
                username={me.data.username}
                avatarUrl={me.data.avatarUrl}
              />
              <span className="user-name">{me.data.nickname || me.data.username}</span>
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
              {canAdmin.data?.allowed && (
                <Link role="menuitem" href="/admin">
                  管理端
                </Link>
              )}
              <Link role="menuitem" href="/account">
                账号设置
              </Link>
            </div>
          </div>
        ) : (
          <span className="avatar-placeholder" aria-hidden />
        ))}
    </nav>
  );
}
