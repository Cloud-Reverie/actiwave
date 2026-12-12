"use client";

import { useCan } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Loading } from "@/components/loading";
import { useToken } from "@/lib/token";
import { currentPath, loginHref } from "@/lib/login-redirect";

/**
 * token 三态:undefined = 水合中(渲染加载态,不决策);
 * null = 未登录(重定向);string = 已登录。
 * 不在 render 期导航,重定向一律放 useEffect。
 */

export function RequireAuth({ children }: { children: ReactNode }) {
  const token = useToken();
  const router = useRouter();
  useEffect(() => {
    if (token === null) router.replace(loginHref(currentPath()));
  }, [token, router]);
  if (token === undefined || token === null) {
    return token === undefined ? <Loading /> : <p className="hint">请先登录…</p>;
  }
  return <>{children}</>;
}

/**
 * 区域访问守卫(ADR-012):按当前路径查 Casbin 策略(useCan),
 * 与 API 边界同一张规则表——给角色配一条页面路径规则即同时放行页面。
 * 这只是体验层;数据安全始终由服务端 API 鉴权兜底。
 *
 * 守卫包着整个区域壳(侧栏 + 主内容)。切到一条没查过的路径时,新结论回来前沿用上一条路径的结论,
 * 不把整个壳换成加载态,否则每点一次侧栏都像整页刷新(P-124)。只有进入区域的第一次检查才显示加载态;
 * 新路径若被拒,结论回来时再换成无权限提示。
 */
export function RequireAccess({
  area,
  areaName,
  hint,
  children,
}: {
  /** 区域根路径(如 /admin、/create);实际按当前 pathname 查询 */
  area: string;
  areaName: string;
  /** 无权限时展示的操作引导(如自助开通创作者链接) */
  hint?: ReactNode;
  children: ReactNode;
}) {
  const token = useToken();
  const router = useRouter();
  const pathname = usePathname() ?? area;
  const can = useCan(pathname || area, typeof token === "string", { keepPrevious: true });

  useEffect(() => {
    if (token === null) router.replace(loginHref(currentPath()));
  }, [token, router]);

  if (token === undefined) return <Loading />;
  if (token === null) return <p className="hint">请先登录…</p>;
  if (can.isLoading) return <Loading />;
  if (can.isError || !can.data) {
    return <p className="form-error">权限校验失败，请刷新重试</p>;
  }
  if (!can.data.allowed) {
    return (
      <div className="auth-card">
        <h1>{areaName}</h1>
        <p className="hint">
          {hint ?? (
            <>
              当前账号未被授予此区域的访问权限。
              {area === "/create" && (
                <>需要「创作者」身份，可在<Link href="/account">我的账号</Link>页自助开通。</>
              )}
            </>
          )}
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
