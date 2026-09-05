import type { ReactNode } from "react";
import { CreateSidebar } from "@/components/create-sidebar";
import { RequireAccess } from "@/lib/auth-guards";

/**
 * 创作端布局:与管理端同构(header[根布局] + 左侧栏 + 主内容)。
 * 访问守卫按策略 /create 判定(ADR-012);无创作者身份时给自助开通引导。
 */
export default function CreateLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAccess area="/create" areaName="创作端" >
      <div className="admin-shell">
        <CreateSidebar />
        <div className="admin-main">{children}</div>
      </div>
    </RequireAccess>
  );
}
