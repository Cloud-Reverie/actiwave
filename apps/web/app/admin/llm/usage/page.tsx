"use client";

/** 管理端 · LLM 用量流水:谁/哪个 skill/多少 token/估算成本(预算熔断数据源,后续接入)。 */
import { useAdminLlmUsage } from "@actiwave/api/react";
import { ListView } from "@/components/list-view";

export default function AdminLlmUsagePage() {
  const { data, isLoading } = useAdminLlmUsage();
  const items = (data?.items ?? []).slice().reverse();
  return (
    <ListView
      title="用量流水"
      columns={[
        { key: "createdAt", header: "时间", render: (u) => new Date(u.createdAt).toLocaleString("zh-CN") },
        { key: "skill", header: "Skill", render: (u) => <span className="mono">{u.skill}</span> },
        { key: "model", header: "模型", render: (u) => <span className="mono">{u.model}</span> },
        { key: "promptTokens", header: "Prompt tokens", render: (u) => u.promptTokens },
        { key: "completionTokens", header: "Completion tokens", render: (u) => u.completionTokens },
        { key: "costMilli", header: "估算成本(毫元)", render: (u) => u.costMilli },
      ]}
      rows={items}
      getRowKey={(u) => u.id}
      loading={isLoading}
      emptyText="暂无调用"
    />
  );
}
