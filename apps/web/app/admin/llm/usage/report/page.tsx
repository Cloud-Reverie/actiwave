"use client";

/**
 * 管理端 · 用量与对账 · 报表(ADR-084):选时间段、粒度和分组,看成本走势和分组汇总;可筛渠道和发起方,可导出 CSV。
 * 点一行跳到明细(带上同样的时间段和这一组的条件)。
 */
import { USAGE_GROUPS, type CallOrigin, type UsageGroup, type UsageGroupRow } from "@actiwave/api";
import { useAdminAiChannels, useAdminUsageReport } from "@actiwave/api/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Select } from "@/components/select";
import { ORIGIN_LABEL, count, percent, points, stamp, utcDay, yuan } from "@/lib/usage-format";
import { CostChart, CostLegend, ticksOf } from "../cost-chart";
import { GroupTable } from "../group-table";
import { Kpi, UsagePage } from "../usage-shell";

const GROUP_LABEL: Record<UsageGroup, string> = { skill: "技能", model: "模型", channel: "渠道", pool: "额度池", payer: "创作者", project: "作品" };
const BUCKETS = [
  ["day", "按日"],
  ["week", "按周"],
  ["month", "按月"],
] as const;
/** 明细页对应的筛选参数(额度池没有明细筛选,不跳转) */
const LEDGER_PARAM: Partial<Record<UsageGroup, string>> = { skill: "skill", model: "modelKey", channel: "channelId", payer: "payerId", project: "projectId" };

function csvOf(rows: UsageGroupRow[], group: UsageGroup): string {
  const cell = (v: string | number) => (typeof v === "number" ? String(v) : `"${v.replace(/"/g, '""')}"`);
  const head = [GROUP_LABEL[group], "标识", "调用", "失败", "成本（元）", "扣点（点）", "其中未交付（元）", "手动（元）", "批量（元）", "小秘书（元）"];
  const lines = rows.map((r) =>
    [r.name, r.sub ?? r.key, r.calls, r.failed, r.costMilli / 1000, r.chargedMpt / 1000, r.undeliveredMilli / 1000, r.manualMilli / 1000, r.batchMilli / 1000, r.assistantMilli / 1000]
      .map(cell)
      .join(","),
  );
  return `\ufeff${[head.map(cell).join(","), ...lines].join("\n")}`;
}

export default function AdminUsageReportPage() {
  const router = useRouter();
  const today = utcDay();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [bucket, setBucket] = useState<"day" | "week" | "month">("day");
  const [group, setGroup] = useState<UsageGroup>("skill");
  const [channelId, setChannelId] = useState("");
  const [origin, setOrigin] = useState<CallOrigin | "">("");
  const channels = useAdminAiChannels();
  const valid = from <= to;
  const { data, isLoading, error } = useAdminUsageReport({
    from: valid ? from : to,
    to,
    bucket,
    group,
    ...(channelId ? { channelId } : {}),
    ...(origin ? { origin } : {}),
  });
  const totals = data?.totals;
  const change = totals && totals.previousCostMilli > 0 ? ((totals.costMilli - totals.previousCostMilli) / totals.previousCostMilli) * 100 : null;

  const exportCsv = () => {
    if (!data) return;
    const blob = new Blob([csvOf(data.rows, group)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `用量报表-${GROUP_LABEL[group]}-${from}-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <UsagePage
      active="report"
      loading={isLoading}
      error={error}
      ready={!!data}
      toolbar={
        <button type="button" className="graph-btn" disabled={!data?.rows.length} onClick={exportCsv}>
          导出 CSV
        </button>
      }
    >
      <div className="usage-filters">
        <label className="usage-date">
          从
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="开始日期" />
        </label>
        <label className="usage-date">
          到
          <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="结束日期" />
        </label>
        <span className="ai-seg" role="group" aria-label="粒度">
          {BUCKETS.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={bucket === v} onClick={() => setBucket(v)}>
              {label}
            </button>
          ))}
        </span>
        <span className="usage-filter-sep" aria-hidden />
        <span className="ai-field-hint">分组</span>
        <Select
          size="sm"
          ariaLabel="分组"
          value={group}
          onChange={setGroup}
          options={USAGE_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
        />
        <span className="ai-field-hint">筛选</span>
        <Select
          size="sm"
          ariaLabel="渠道"
          value={channelId}
          onChange={setChannelId}
          options={[{ value: "", label: "渠道：全部" }, ...(channels.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))]}
        />
        <Select
          size="sm"
          ariaLabel="发起方"
          value={origin}
          onChange={setOrigin}
          options={[{ value: "" as const, label: "发起方：全部" }, ...(Object.keys(ORIGIN_LABEL) as CallOrigin[]).map((o) => ({ value: o, label: ORIGIN_LABEL[o] }))]}
        />
      </div>
      {!valid && <p className="form-error">开始日期不能晚于结束日期。</p>}

      {data && totals && (
        <>
          <div className="usage-kpis five">
            <Kpi label="成本" value={yuan(totals.costMilli)}>
              <span>创作者扣点 {points(totals.chargedMpt)}</span>
              <span>{change === null ? "上一段同长时间没有花费" : `较上一段同长时间 ${change >= 0 ? "+" : ""}${change.toFixed(0)}%`}</span>
            </Kpi>
            <Kpi label="调用" value={`${count(totals.calls)} 次`}>
              <span>失败率 {percent(totals.failed, totals.calls)}</span>
            </Kpi>
            <Kpi label="平均每次" value={yuan(totals.calls ? Math.round(totals.costMilli / totals.calls) : 0)}>
              <span>失败、未扣费的调用也计入次数</span>
            </Kpi>
            <Kpi label="有消耗的创作者" value={`${totals.creators} 人`}>
              <span>人均成本 {yuan(totals.creators ? Math.round(totals.costMilli / totals.creators) : 0)}</span>
            </Kpi>
            <Kpi label="其中未交付" value={yuan(data.rows.reduce((n, r) => n + r.undeliveredMilli, 0))}>
              <span>渠道已收费、平台未取回，不向创作者收取</span>
            </Kpi>
          </div>

          <section className="usage-card">
            <h2>
              {bucket === "day" ? "每日成本" : bucket === "week" ? "每周成本" : "每月成本"}
              <span className="usage-card-sub">按技能类别拆分，单位：元</span>
              <CostLegend />
            </h2>
            <CostChart
              bars={data.series.map((s) => ({ key: s.bucket, label: s.bucket, costMilli: s.costMilli, byCategory: s.byCategory }))}
              ticks={ticksOf(data.series.map((s) => (bucket === "month" ? s.bucket.slice(0, 7) : s.bucket.slice(5))))}
            />
          </section>

          <section className="usage-section">
            <h2>
              按{GROUP_LABEL[group]}汇总<span className="usage-card-sub">点击一行查看对应的明细</span>
            </h2>
            <GroupTable
              rows={data.rows}
              nameHeader={GROUP_LABEL[group]}
              byOrigin
              onRowClick={(r) => {
                const param = LEDGER_PARAM[group];
                if (!r.key || !param) return;
                const q = new URLSearchParams({ from, to, [param]: r.key });
                if (channelId) q.set("channelId", channelId);
                if (origin) q.set("origin", origin);
                router.push(`/admin/llm/usage/ledger?${q}`);
              }}
            />
            <p className="admin-page-hint ai-note">
              合计 {count(totals.calls)} 次 · {yuan(totals.costMilli)} · {data.asOf ? `按日汇总，数据截至 ${stamp(data.asOf)}` : "按日汇总表还没有数据"}
            </p>
          </section>
        </>
      )}
    </UsagePage>
  );
}
