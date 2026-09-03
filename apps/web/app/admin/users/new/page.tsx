"use client";

import { AdminUserCard } from "@/components/admin-user-card";

/** 管理端 · 新建用户:与编辑共用 AdminUserCard(权限由 admin/layout 统一守卫) */
export default function NewUserPage() {
  return <AdminUserCard mode="create" />;
}
