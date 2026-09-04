import type { ReactNode } from "react";
import { AdminSidebar } from "@/components/admin-sidebar";
import { RequireAccess } from "@/lib/auth-guards";

/**
 * 管理端布局:header(根布局)+ 左侧栏 + 右侧主内容。
 * 访问守卫(ADR-012:按策略 /admin、/admin/* 判定)在此一处覆盖所有 /admin/* 子页。
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAccess area="/admin" areaName="平台管理">
      <div className="admin-shell">
        <AdminSidebar />
        <div className="admin-main">{children}</div>
      </div>
    </RequireAccess>
  );
}
