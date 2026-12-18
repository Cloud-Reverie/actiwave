"use client";

/**
 * 管理端 · 用量与对账 · 总览(ADR-084):今日成本对平台每日上限、本月合计、在途、提醒、近 30 天走势、本月按模型。
 * 数据来自账本和按天汇总表;读之前服务端先把有改动的日子重算一遍。金额按人民币(第四期换成点数)。
 */
import { useAdminUsageOverview } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { count, stamp, utcDay, yuan } from "@/lib/usage-format";
import { CostChart, CostLegend, ticksOf } from "./cost-chart";
import { GroupTable } from "./group-table";
import { Kpi, Meter, UsagePage } from "./usage-shell";

export default function AdminUsageOverviewPage() {
  const { data, isLoading, error } = useAdminUsageOverview();
  const router = useRouter();
  const today = data?.today;
  const inflight = data?.inflight;
  return (
    <UsagePage active="overview" loading={isLoading} error={error} ready={!!data}>
      {data && today && inflight && (
        <>
          <div className="usage-kpis">
            <Kpi label="今日成本" value={yuan(today.costMilli)}>
              {today.limitMilli != null ? (
                <>
                  <span>平台每日上限 {yuan(today.limitMilli)}</span>
                  <Meter pct={today.limitMilli ? (today.costMilli / today.limitMilli) * 100 : 100} />
                </>
              ) : (
                <span>未设平台每日上限</span>
              )}
              {today.undeliveredMilli > 0 && <span>其中未交付 {yuan(today.undeliveredMilli)}</span>}
            </Kpi>
            <Kpi label="今日调用" value={`${count(today.calls)} 次`}>
              <span>按受理时间计（UTC 日期）</span>
            </Kpi>
            <Kpi label="在途" value={yuan(inflight.heldMilli)}>
              <span>
                上限 {yuan(inflight.limitMilli)} · {inflight.mode === "enforce" ? "强制模式" : "影子模式"}
              </span>
              <Meter pct={inflight.limitMilli ? (inflight.heldMilli / inflight.limitMilli) * 100 : 100} tone="ok" />
              <span>
                生成中 {inflight.running} 笔，取回中 {inflight.retrieving} 笔，待核对 {inflight.pending} 笔
              </span>
            </Kpi>
            <Kpi label="本月" value={yuan(data.month.costMilli)}>
              <span>
                {count(data.month.calls)} 次调用 · {data.month.creators} 位创作者
              </span>
              {data.month.undeliveredMilli > 0 && <span>其中未交付 {yuan(data.month.undeliveredMilli)}</span>}
            </Kpi>
          </div>

          <section className="usage-card">
            <h2>
              提醒<span className="usage-card-sub">{data.alerts.length ? `${data.alerts.length} 条` : "暂无"}</span>
            </h2>
            {data.alerts.length === 0 ? (
              <p className="admin-page-hint">没有需要处理的情况。</p>
            ) : (
              <ul className="usage-alerts">
                {data.alerts.map((a, i) => (
                  <li key={`${a.kind}-${i}`} className={a.level}>
                    <span className="usage-alert-dot" aria-hidden />
                    <span className="usage-alert-text">{a.text}</span>
                    {a.href && <Link href={a.href}>查看</Link>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="usage-card">
            <h2>
              近 30 天成本<span className="usage-card-sub">按技能类别拆分，单位：元</span>
              <CostLegend />
            </h2>
            <CostChart
              bars={data.daily.map((d) => ({ key: d.day, label: d.day, costMilli: d.costMilli, byCategory: d.byCategory }))}
              ticks={ticksOf(data.daily.map((d) => d.day.slice(5)))}
            />
          </section>

          <section className="usage-section">
            <h2>
              本月按模型
              <Link className="usage-section-link" href="/admin/llm/usage/report">
                按技能、渠道、创作者或作品查看 →
              </Link>
            </h2>
            <GroupTable
              rows={data.byModel}
              nameHeader="模型"
              onRowClick={(r) => r.key && router.push(`/admin/llm/usage/ledger?modelKey=${encodeURIComponent(r.key)}&from=${utcDay().slice(0, 8)}01`)}
            />
            <p className="admin-page-hint ai-note">{data.asOf ? `按日汇总，数据截至 ${stamp(data.asOf)}` : "按日汇总表还没有数据"}</p>
          </section>
        </>
      )}
    </UsagePage>
  );
}
