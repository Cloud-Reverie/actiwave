import type { ReactNode } from "react";
import { RequireAuth } from "@/lib/auth-guards";
import { AssistantGate } from "./gate";
import { AssistantSidebar } from "./sidebar";
import "@/styles/assistant-home.css";

/**
 * 小秘书区:和创作端、管理端并列的一组页面(头像菜单里的「小秘书」),有自己的左侧栏。
 * 概览、对话、改动记录、创作备忘、人设、用量、设置。小秘书对这位用户没开放时只显示一句说明。
 */
export default function AssistantLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <AssistantGate>
        <div className="admin-shell">
          <AssistantSidebar />
          <div className="admin-main">{children}</div>
        </div>
      </AssistantGate>
    </RequireAuth>
  );
}
