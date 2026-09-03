"use client";

import { AdminUserCard } from "@/components/admin-user-card";
import { useAdminUser } from "@qianmu/api/react";
import { useParams } from "next/navigation";
import { RequireRole } from "@/lib/auth-guards";

/** 管理端 · 编辑用户:URL /admin/users/:id,查看与修改同一张卡片 */
export default function EditUserPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: user, isLoading, isError } = useAdminUser(id);

  return (
    <RequireRole role="admin" areaName="平台管理">
      {isLoading && <main className="auth-page"><p className="hint">加载中…</p></main>}
      {isError && (
        <main className="auth-page">
          <p className="form-error">用户不存在或加载失败</p>
        </main>
      )}
      {user && <AdminUserCard mode="edit" user={user} />}
    </RequireRole>
  );
}
