"use client";

/**
 * 创作端 · 我的额度(ADR-084):个人额度(今日、本周、本月)和用量明细。每次 AI 调用记录一行;
 * 预占的金额在任务完成后按实际用量结算,渠道失败不扣,渠道已出结果但平台未取回的退还。
 * 第三期金额按人民币显示;第四期换成点数和额度池。
 */
import { skillLabel, type MyUsage, type MyUsageQuery, type UsageState } from "@actiwave/api";
import { useCreatorQuota, useCreatorUsage } from "@actiwave/api/react";
import { useState } from "react";
import { ListView } from "@/components/list-view";
import { Select } from "@/components/select";
import { CREATOR_STATE_LABEL, CREATOR_STATE_TONE, stamp, yuan } from "@/lib/usage-format";

type Row = MyUsage["items"][number];
type UsageType = NonNullable<MyUsageQuery["type"]>;

const TYPES: [UsageType, string][] = [
  ["all", "全部"],
  ["generation", "生成"],
  ["text", "文本"],
  ["assistant", "小秘书"],
];
const DAYS: [string, string][] = [
  ["1", "今天"],
  ["7", "近 7 天"],
  ["30", "近 30 天"],
  ["90", "近 90 天"],
];
const PERIOD_LABEL = { daily: "今日", weekly: "本周", monthly: "本月" } as const;
const PERIOD_RESET = { daily: "每日 UTC 零点重置", weekly: "每周一 UTC 零点重置", monthly: "每月 1 日 UTC 零点重置" } as const;

const STATE_NOTE: Partial<Record<UsageState, string>> = {
  running: "完成后按实际用量结算",
  retrieving: "渠道已出结果，正在取回",
  needs_reconciliation: "渠道未返回结果，待平台核对后结算",
  undelivered: "渠道已出结果但未能取回，已退还",
  released: "渠道未受理，不扣费",
};

function amount(r: Row) {
  if (r.state === "settled") return yuan(r.costMilli);
  if (r.state === "released") return "¥0";
  if (r.state === "undelivered") return <span className="ai-dim">¥0（退还 {yuan(r.estimatedMilli)}）</span>;
  return r.estimatedMilli != null ? <span className="ai-dim">约 {yuan(r.estimatedMilli)}</span> : <span className="ai-dim">待定</span>;
}

export default function MyQuotaPage() {
  const quota = useCreatorQuota();
  const [type, setType] = useState<UsageType>("all");
  const [days, setDays] = useState("1");
  const [page, setPage] = useState(1);
  const usage = useCreatorUsage({ type, days: Number(days), page });
  const own = quota.data?.items.filter((i) => i.scope !== "platform") ?? [];
  const sum = usage.data;

  return (
    <ListView<Row>
      title="我的额度"
      toolbar={
        <>
          <span className="ai-seg" role="group" aria-label="类型">
            {TYPES.map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={type === v}
                onClick={() => {
                  setType(v);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </span>
          <Select
            size="sm"
            ariaLabel="时间范围"
            value={days}
            onChange={(v) => {
              setDays(v);
              setPage(1);
            }}
            options={DAYS.map(([value, label]) => ({ value, label }))}
          />
        </>
      }
      banner={
        <>
          <p className="admin-page-hint">每次 AI 调用记录一行。提交时按预估金额预占，完成后按实际用量结算；渠道失败不扣费，渠道已出结果但平台未能取回的全额退还。</p>
          <div className="usage-kpis quota-cards">
            {own.length === 0 ? (
              <div className="usage-kpi">
                <span className="usage-kpi-label">个人额度</span>
                <span className="usage-kpi-value">不限</span>
                <div className="usage-kpi-sub">
                  <span>内测期间没有设置个人额度上限</span>
                </div>
              </div>
            ) : (
              own.map((b) => {
                const used = (b.spentMilli ?? 0) + (b.heldMilli ?? 0);
                return (
                  <div className="usage-kpi" key={`${b.scope}:${b.period}`}>
                    <span className="usage-kpi-label">{PERIOD_LABEL[b.period]}可用</span>
                    <span className="usage-kpi-value">{b.availableMilli != null ? yuan(b.availableMilli) : "待核对"}</span>
                    <div className="usage-kpi-sub">
                      <span className={`usage-meter${used >= b.limitMilli ? " over" : ""}`} aria-hidden>
                        <span style={{ width: `${Math.min(100, b.limitMilli ? (used / b.limitMilli) * 100 : 100)}%` }} />
                      </span>
                      <span>
                        上限 {yuan(b.limitMilli)} · 已用 {yuan(b.spentMilli)} · 预占 {yuan(b.heldMilli)}
                      </span>
                      <span>{PERIOD_RESET[b.period]}</span>
                    </div>
                  </div>
                );
              })
            )}
            {sum && (
              <div className="usage-kpi">
                <span className="usage-kpi-label">{DAYS.find(([v]) => v === days)?.[1]}已用</span>
                <span className="usage-kpi-value">{yuan(sum.usedMilli)}</span>
                <div className="usage-kpi-sub">
                  <span>正在预占 {yuan(sum.heldMilli)}</span>
                  {sum.refundedMilli > 0 && <span>已退还 {yuan(sum.refundedMilli)}</span>}
                </div>
              </div>
            )}
          </div>
          <h2 className="quota-ledger-title">用量明细</h2>
        </>
      }
      error={usage.error instanceof Error ? usage.error.message : quota.error instanceof Error ? quota.error.message : null}
      columns={[
        { key: "time", header: "时间", render: (r) => stamp(r.acceptedAt) },
        { key: "work", header: "作品", render: (r) => r.project?.title ?? "—" },
        {
          key: "skill",
          header: "功能",
          render: (r) => (
            <span className="ai-cell-two">
              <span>{skillLabel(r.skill)}</span>
              {r.origin !== "manual" && <span className="row-sub">{r.origin === "assistant" ? "由小秘书发起" : r.origin === "batch" ? "批量生成" : "平台发起"}</span>}
            </span>
          ),
        },
        {
          key: "model",
          header: "模型与规格",
          render: (r) => (
            <span className="ai-cell-two">
              <span>{r.modelName}</span>
              <span className="row-sub">
                {r.spec ?? ""}
                {r.switched ? `${r.spec ? " · " : ""}已切换模型` : ""}
              </span>
            </span>
          ),
        },
        { key: "amount", header: "金额", align: "right", render: amount },
        {
          key: "state",
          header: "状态",
          render: (r) => (
            <span className="ai-cell-two">
              <span className={`ai-status ${CREATOR_STATE_TONE[r.state]}`}>{CREATOR_STATE_LABEL[r.state]}</span>
              {STATE_NOTE[r.state] && <span className="row-sub">{STATE_NOTE[r.state]}</span>}
            </span>
          ),
        },
      ]}
      rows={sum?.items}
      getRowKey={(r) => r.id}
      loading={usage.isLoading}
      emptyText="这段时间没有使用 AI 功能"
      total={sum?.total}
      page={page}
      pageSize={sum?.pageSize ?? 50}
      onPageChange={setPage}
    />
  );
}
