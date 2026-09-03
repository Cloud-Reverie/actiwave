"use client";

import { AdminUserCard } from "@/components/admin-user-card";
import { useAdminUser } from "@qianmu/api/react";
import { useParams } from "next/navigation";

/** 管理端 · 编辑用户:URL /admin/users/:id,查看与修改同一张卡片(权限由 layout 守卫) */
export default function EditUserPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: user, isLoading, isError } = useAdminUser(id);

  if (isLoading) return <main className="admin-content"><p className="hint">加载中…</p></main>;
  if (isError)
    return (
      <main className="admin-content">
        <p className="form-error">用户不存在或加载失败</p>
      </main>
    );
  return <AdminUserCard mode="edit" user={user} />;
}
