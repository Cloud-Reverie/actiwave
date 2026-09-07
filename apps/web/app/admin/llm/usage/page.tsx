"use client";

/** 管理端 · LLM 用量流水:谁/哪个 skill/多少 token/估算成本(预算熔断的数据源,后续接入)。 */
import { useAdminLlmUsage } from "@actiwave/api/react";

export default function AdminLlmUsagePage() {
  return (
    <main className="admin-content">
      <h1>用量流水</h1>            <UsageSection />
    </main>
  );
}

function UsageSection() {
  const { data } = useAdminLlmUsage();
  const items = (data?.items ?? []).slice(0, 20);
  return (
    <section className="admin-section">
      <h2>用量流水(最近 20 条)</h2>
      {items.length === 0 ? (
        <p className="admin-page-hint">暂无调用。</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>Skill</th>
              <th>模型</th>
              <th>Prompt tokens</th>
              <th>Completion tokens</th>
              <th>估算成本(毫元)</th>
            </tr>
          </thead>
          <tbody>
            {items.map((u) => (
              <tr key={u.id}>
                <td>{new Date(u.createdAt).toLocaleString("zh-CN")}</td>
                <td className="mono">{u.skill}</td>
                <td className="mono">{u.model}</td>
                <td>{u.promptTokens}</td>
                <td>{u.completionTokens}</td>
                <td>{u.costMilli}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
