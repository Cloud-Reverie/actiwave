"use client";

import { AdminUserCard } from "@/components/admin-user-card";
import { RequireRole } from "@/lib/auth-guards";

/** 管理端 · 新建用户:与编辑共用 AdminUserCard */
export default function NewUserPage() {
  return (
    <RequireRole role="admin" areaName="平台管理">
      <AdminUserCard mode="create" />
    </RequireRole>
  );
}
