"use client";

/** 管理端 · LLM 用量流水 + 配额面板(ADR-041:窗口消耗进度,熔断数据源同屏)。 */
import { useAdminLlmBudgets, useAdminLlmUsage } from "@actiwave/api/react";
import type { LlmBudgetWindow } from "@actiwave/api";
import { ListView } from "@/components/list-view";

const PERIOD_LABELS: Record<LlmBudgetWindow["period"], string> = {
  daily: "今日",
  weekly: "本周",
  monthly: "本月",
};

const SCOPE_LABELS: Record<LlmBudgetWindow["scope"], string> = {
  platform: "全平台",
  tier: "会员档",
  user: "单用户",
};

/** 毫元 → 元显示(1 元 = 1000 毫元) */
function yuan(milli: number): string {
  return (milli / 1000).toFixed(2);
}

function BudgetCard({ b }: { b: LlmBudgetWindow }) {
  const pct = b.spentMilli != null ? Math.min(100, Math.round((b.spentMilli / b.limitMilli) * 100)) : null;
  const tone = pct != null && pct > 85 ? "hot" : pct != null && pct > 70 ? "warm" : "ok";
  const title =
    b.scope === "user"
      ? `单用户特批(覆盖默认档)`
      : `${SCOPE_LABELS[b.scope]}${b.scope !== "platform" ? ` · ${b.scopeKey}` : ""}`;
  return (
    <div className="monitor-card">
      <div className="monitor-card-head">
        <span className="monitor-instance">{title} · {PERIOD_LABELS[b.period]}</span>
        <span className="monitor-meter-val">限额 {yuan(b.limitMilli)} 元</span>
      </div>
      {pct != null ? (
        <>
          <div className="monitor-meter-head">
            <span>已消耗</span>
            <span className="monitor-meter-val">{yuan(b.spentMilli!)} 元 · {pct}%</span>
          </div>
          <div className="monitor-bar">
            <div className={`monitor-bar-fill ${tone}`} style={{ width: `${pct}%` }} />
          </div>
        </>
      ) : (
        <div className="monitor-seen">每人限额语义:各用户单独计额,超限即拒(403)</div>
      )}
    </div>
  );
}

export default function AdminLlmUsagePage() {
  const { data, isLoading } = useAdminLlmUsage();
  const { data: budgets } = useAdminLlmBudgets();
  const items = (data?.items ?? []).slice().reverse();
  return (
    <ListView
      title="用量流水"
      banner={
        budgets && budgets.items.length > 0 ? (
          <div className="admin-fill" style={{ paddingTop: 12 }}>
            <div className="monitor-grid">
              {budgets.items.map((b, i) => (
                <BudgetCard key={`${b.scope}:${b.scopeKey}:${b.period}:${i}`} b={b} />
              ))}
            </div>
          </div>
        ) : null
      }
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
