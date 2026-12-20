"use client";

/**
 * 自带模型页右侧(ADR-092):本月交给电脑的任务(文字、图片、没成功的、平台点数 0 点)和最近 8 个任务。
 * 按 UTC 月初算本月,与用量明细一致。
 */
import Link from "next/link";
import { skillLabel, type CodexLinkActivity } from "@actiwave/api";
import { useCodexLinkActivity } from "@actiwave/api/react";
import { stamp } from "@/lib/usage-format";

const FAIL_LABEL: Record<string, string> = {
  offline: "电脑未连接",
  timeout: "超时",
  quota: "额度用完",
  codex: "Codex 出错",
  rejected: "未通过检查",
  cancelled: "已取消",
  unsupported: "不支持",
};

const seconds = (ms: number | null) => (ms === null ? null : `${(ms / 1000).toFixed(1)} 秒`);

function state(job: CodexLinkActivity["recent"][number]): { text: string; tone: string } {
  switch (job.status) {
    case "queued":
      return { text: "排队中", tone: "run" };
    case "running":
      return { text: "生成中", tone: "run" };
    case "done":
      return { text: job.ms !== null ? `完成 ${seconds(job.ms)}` : "完成", tone: "ok" };
    case "cancelled":
      return { text: "已取消", tone: "off" };
    default:
      return { text: FAIL_LABEL[job.errorCode ?? (job.status === "expired" ? "timeout" : "codex")] ?? "未完成", tone: "bad" };
  }
}

export function Activity() {
  const { data } = useCodexLinkActivity();
  if (!data) return null;
  const m = data.month;
  const failedBy = Object.entries(m.failedBy)
    .sort((a, b) => b[1] - a[1])
    .map(([code, n]) => `${n} 次${FAIL_LABEL[code] ?? code}`)
    .join(" · ");
  return (
    <>
      <section className="usage-card own-card">
        <h2>
          本月使用
          <Link className="usage-section-link" href="/create/quota">
            在用量明细中查看
          </Link>
        </h2>
        <div className="own-kpis">
          <div className="usage-kpi">
            <span className="usage-kpi-label">文字任务</span>
            <span className="usage-kpi-value">{m.text} 次</span>
            <span className="usage-kpi-sub">{m.textAvgMs !== null ? `平均 ${seconds(m.textAvgMs)}` : "—"}</span>
          </div>
          <div className="usage-kpi">
            <span className="usage-kpi-label">图片</span>
            <span className="usage-kpi-value">{m.image} 张</span>
            <span className="usage-kpi-sub">{m.imageAvgMs !== null ? `平均 ${seconds(m.imageAvgMs)}` : "—"}</span>
          </div>
          <div className="usage-kpi">
            <span className="usage-kpi-label">未成功</span>
            <span className="usage-kpi-value">{m.failed} 次</span>
            <span className="usage-kpi-sub">{failedBy || "—"}</span>
          </div>
          <div className="usage-kpi">
            <span className="usage-kpi-label">平台点数</span>
            <span className="usage-kpi-value">0 点</span>
            <span className="usage-kpi-sub">自带模型不扣点数</span>
          </div>
        </div>
      </section>
      <section className="usage-card own-card">
        <h2>最近任务</h2>
        {data.recent.length === 0 ? (
          <p className="own-dim">还没有交给电脑的任务。</p>
        ) : (
          <table className="own-recent">
            <tbody>
              {data.recent.map((job) => {
                const s = state(job);
                return (
                  <tr key={job.id}>
                    <td className="own-recent-time">{stamp(job.createdAt)}</td>
                    <td>
                      <span className="ai-cell-two">
                        <span>{skillLabel(job.skill)}</span>
                        {job.project && <span className="row-sub">{job.project.title}</span>}
                      </span>
                    </td>
                    <td>
                      <span className={`ai-status ${s.tone}`}>{s.text}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
