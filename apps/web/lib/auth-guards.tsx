"use client";

import { useMe } from "@qianmu/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useToken } from "@/lib/token";

/**
 * token 三态:undefined = 水合中(渲染加载态,不决策);
 * null = 未登录(重定向);string = 已登录。
 * 不在 render 期导航,重定向一律放 useEffect。
 */

export function RequireAuth({ children }: { children: ReactNode }) {
  const token = useToken();
  const router = useRouter();
  useEffect(() => {
    if (token === null) router.replace("/login");
  }, [token, router]);
  if (token === undefined || token === null) {
    return <p className="hint">{token === undefined ? "加载中…" : "请先登录…"}</p>;
  }
  return <>{children}</>;
}

/** 需持有指定角色;加载中/权限不足都有明确反馈 */
export function RequireRole({
  role,
  areaName,
  children,
}: {
  role: "creator" | "admin";
  areaName: string;
  children: ReactNode;
}) {
  const token = useToken();
  const router = useRouter();
  const me = useMe(typeof token === "string");

  useEffect(() => {
    if (token === null) router.replace("/login");
  }, [token, router]);

  if (token === undefined) return <p className="hint">加载中…</p>;
  if (token === null) return <p className="hint">请先登录…</p>;
  if (me.isLoading) return <p className="hint">加载中…</p>;
  if (me.isError || !me.data) {
    return <p className="form-error">无法获取用户信息,请重新登录</p>;
  }
  if (!me.data.roles.includes(role)) {
    return (
      <div className="auth-card">
        <h1>{areaName}</h1>
        <p className="hint">
          需要「{role === "creator" ? "创作者" : "管理员"}」身份。
          {role === "creator" && (
            <>
              可在
              <Link href="/account">我的账号</Link>
              页自助开通。
            </>
          )}
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
