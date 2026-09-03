import type { ReactNode } from "react";
import { AdminSidebar } from "@/components/admin-sidebar";
import { RequireRole } from "@/lib/auth-guards";

/**
 * 管理端布局:header(根布局)+ 左侧栏 + 右侧主内容。
 * admin:user 权限守卫在此一处覆盖所有 /admin/* 子页。
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RequireRole role="admin" areaName="平台管理">
      <div className="admin-shell">
        <AdminSidebar />
        <div className="admin-main">{children}</div>
      </div>
    </RequireRole>
  );
}
