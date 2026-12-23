/**
 * 登录后回到原页面:去登录页时把当前路径放进 ?next=,登录成功后跳回去。
 * 只接受站内相对路径(以单个 / 开头),防止被拼成外站跳转;登录/注册页本身不作为回跳目标。
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  const path = raw.split(/[?#]/)[0];
  if (path === "/login" || path === "/register") return null;
  return raw;
}

/** 登录页地址;next 是首页或不合法时不带参数 */
export function loginHref(next?: string | null): string {
  const target = safeNext(next);
  return target && target !== "/" ? `/login?next=${encodeURIComponent(target)}` : "/login";
}

/** 注册页地址:和登录页一样带着要去的页面,注册完接着去(ADR-093) */
export function registerHref(next?: string | null): string {
  return loginHref(next).replace("/login", "/register");
}

/** 当前页面(路径 + 查询串),只在浏览器里调用 */
export function currentPath(): string {
  return window.location.pathname + window.location.search;
}

/** 从当前地址栏读 ?next=(登录/注册页用) */
export function readNext(): string | null {
  if (typeof window === "undefined") return null;
  return safeNext(new URLSearchParams(window.location.search).get("next"));
}
