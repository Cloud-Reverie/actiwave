import type { ReactNode } from "react";
import { CreateShell } from "@/components/create-shell";
import { RequireAccess } from "@/lib/auth-guards";

/**
 * 创作端布局:与管理端同构(header[根布局] + 左侧栏 + 主内容)。
 * 访问守卫按策略 /create 判定(ADR-012);不是创作者时当场显示开通页(ADR-094)。
 * 沉浸式路由(如 /graph 画布)由 CreateShell 退壳全屏。
 */
export default function CreateLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAccess area="/create" areaName="创作端">
      <CreateShell>{children}</CreateShell>
    </RequireAccess>
  );
}
