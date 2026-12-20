"use client";

import { useAssistantStatus } from "@actiwave/api/react";
import type { ReactNode } from "react";
import { Loading } from "@/components/loading";

/** 小秘书没开放(总开关关着、模型没配好、不是创作者)时整个区域只显示说明;头像菜单里的入口这时也不显示 */
export function AssistantGate({ children }: { children: ReactNode }) {
  const status = useAssistantStatus();
  if (status.isLoading) return <Loading />;
  if (!status.data?.enabled) {
    return (
      <div className="auth-card ah-gate">
        <h1>小秘书</h1>
        <p className="hint">{status.data?.reason ?? "小秘书暂未向当前账号开放。"}</p>
      </div>
    );
  }
  return <>{children}</>;
}
