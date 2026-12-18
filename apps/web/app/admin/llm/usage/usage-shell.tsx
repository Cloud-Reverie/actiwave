"use client";

/**
 * 「用量与对账」各页共用的页头:说明 + 六个页签(总览、报表、明细、待核对、渠道对账、平台保险丝)。
 * 待核对的页签带笔数。
 */
import { useAdminPendingCalls } from "@actiwave/api/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ListShell } from "@/components/list-view";

export type UsageTab = "overview" | "report" | "ledger" | "pending" | "bills" | "fuse";

const TABS: { key: UsageTab; label: string; href: string }[] = [
  { key: "overview", label: "总览", href: "/admin/llm/usage" },
  { key: "report", label: "报表", href: "/admin/llm/usage/report" },
  { key: "ledger", label: "明细", href: "/admin/llm/usage/ledger" },
  { key: "pending", label: "待核对", href: "/admin/llm/usage/pending" },
  { key: "bills", label: "渠道对账", href: "/admin/llm/usage/bills" },
  { key: "fuse", label: "平台保险丝", href: "/admin/llm/usage/fuse" },
];

export const USAGE_TITLE = "用量与对账";

export function UsageTabs({ active }: { active: UsageTab }) {
  const pending = useAdminPendingCalls();
  const n = pending.data?.items.length ?? 0;
  return (
    <>
      <p className="admin-page-hint">所有数据来自同一本账：每次调用记录一行，并按日汇总。日期按 UTC 划分，渠道对账按北京时间分月。</p>
      <nav className="usage-tabs" aria-label="用量与对账">
        {TABS.map((t) => (
          <Link key={t.key} href={t.href} className={t.key === active ? "active" : undefined} aria-current={t.key === active ? "page" : undefined}>
            {t.label}
            {t.key === "pending" && n > 0 ? ` · ${n}` : ""}
          </Link>
        ))}
      </nav>
    </>
  );
}

/** 非列表的页签(总览、报表、渠道对账、平台保险丝):页头 + 滚动内容 */
export function UsagePage({
  active,
  toolbar,
  loading,
  error,
  ready,
  children,
}: {
  active: UsageTab;
  toolbar?: ReactNode;
  loading?: boolean;
  error?: unknown;
  /** 数据到了(没到时显示加载或错误) */
  ready: boolean;
  children: ReactNode;
}) {
  return (
    <ListShell
      title={USAGE_TITLE}
      toolbar={toolbar}
      banner={<UsageTabs active={active} />}
      error={error instanceof Error ? error.message : null}
      loading={loading}
      isEmpty={!ready}
      emptyText="暂无数据"
      pager={null}
    >
      <div className="usage-page">{children}</div>
    </ListShell>
  );
}

/** 一张指标卡 */
export function Kpi({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="usage-kpi">
      <span className="usage-kpi-label">{label}</span>
      <span className="usage-kpi-value">{value}</span>
      {children && <div className="usage-kpi-sub">{children}</div>}
    </div>
  );
}

/** 细进度条;超过 100% 按满格并标红 */
export function Meter({ pct, tone }: { pct: number; tone?: "ok" | "dream" }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <span className={`usage-meter${pct >= 100 ? " over" : tone ? ` ${tone}` : ""}`} aria-hidden>
      <span style={{ width: `${clamped}%` }} />
    </span>
  );
}
