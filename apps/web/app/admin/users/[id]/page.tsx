"use client";

import { AdminUserCard } from "@/components/admin-user-card";
import { UserCreditsPanel } from "@/app/admin/llm/plans/user-credits";
import { Loading } from "@/components/loading";
import { ApiError } from "@actiwave/api/client";
import { useAdminUser } from "@actiwave/api/react";
import { useParams } from "next/navigation";

/** 把加载失败翻译成具体原因;404 才是"用户不存在" */
function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) return "用户不存在";
    if (err.status === 403) return "无权查看该用户";
    if (err.status === 0) return "网络异常，服务可能正在重启，请稍后重试";
    return `加载失败（${err.status}），请重试`;
  }
  return "加载失败，请重试";
}

/** 管理端 · 编辑用户:URL /admin/users/:id,查看与修改同一张卡片(权限由 layout 守卫) */
export default function EditUserPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: user, isLoading, isError, error, refetch } = useAdminUser(id);

  if (isLoading)
    return (
      <main className="admin-content">
        <Loading />
      </main>
    );
  if (isError)
    return (
      <main className="admin-content">
        <p className="form-error">{describeError(error)}</p>
        <button type="button" onClick={() => refetch()}>
          重试
        </button>
      </main>
    );
  return <AdminUserCard mode="edit" user={user} extra={<UserCreditsPanel userId={id} />} />;
}
