/**
 * App 与站点 API 的连接(ADR-049):复用 @actiwave/api 客户端,Bearer 令牌存本机。
 * 服务端已放行 App 的 WebView 来源(CORS),普通接口由前端直接请求;作品下载走 Rust 命令。
 */
import { configureApi } from "@actiwave/api/client";
import type { PublicUser } from "@actiwave/api";

/** 站点地址;本地联调可用 VITE_SITE 覆盖(例如 http://localhost:3001),正式包固定为线上站点 */
export const SITE: string = import.meta.env.VITE_SITE || "https://actiwave.ai";
const TOKEN_KEY = "actiwave.app.token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // 尽力而为
  }
}

let onSignedOut: (() => void) | null = null;
export function onUnauthorized(handler: () => void): void {
  onSignedOut = handler;
}

configureApi({
  baseUrl: SITE,
  getToken,
  onUnauthorized: () => {
    if (!getToken()) return;
    setToken(null);
    onSignedOut?.();
  },
});

export type User = PublicUser;
