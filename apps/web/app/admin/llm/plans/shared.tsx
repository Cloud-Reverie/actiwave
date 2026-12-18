"use client";

/**
 * 「套餐与额度池」各页共用(ADR-085):页头说明 + 四个页签(套餐、额度池、赠送与补偿、新用户配置)、
 * 改动记录表、提交时的忙碌与报错、成本(额度用满时)的估算。
 */
import type { ConfigChange } from "@actiwave/api";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ListShell } from "@/components/list-view";
import { stamp } from "@/lib/usage-format";

export type PlansTab = "plans" | "pools" | "gifts" | "new-user";

const TABS: { key: PlansTab; label: string; href: string }[] = [
  { key: "plans", label: "套餐", href: "/admin/llm/plans" },
  { key: "pools", label: "额度池", href: "/admin/llm/plans/pools" },
  { key: "gifts", label: "赠送与补偿", href: "/admin/llm/plans/gifts" },
  { key: "new-user", label: "新用户配置", href: "/admin/llm/plans/new-user" },
];

export const PLANS_TITLE = "套餐与额度池";

export function PlansTabs({ active }: { active: PlansTab }) {
  return (
    <>
      <p className="admin-page-hint">额度池定义适用范围（技能与模型）；套餐定义发放规则（包含的额度池、额度计划、周期与折扣）。修改即时生效。</p>
      <nav className="usage-tabs" aria-label={PLANS_TITLE}>
        {TABS.map((t) => (
          <Link key={t.key} href={t.href} className={t.key === active ? "active" : undefined} aria-current={t.key === active ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export function PlansPage({
  active,
  toolbar,
  loading,
  error,
  ready,
  children,
}: {
  active: PlansTab;
  toolbar?: ReactNode;
  loading?: boolean;
  error?: unknown;
  ready: boolean;
  children: ReactNode;
}) {
  return (
    <ListShell
      title={PLANS_TITLE}
      toolbar={toolbar}
      banner={<PlansTabs active={active} />}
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

/** 提交按钮的忙碌和报错;成功后调 onDone */
export function useRunner(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone?.();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** 改动记录(只追加) */
export function ChangeLog({ changes, empty = "还没有改动" }: { changes: ConfigChange[]; empty?: string }) {
  if (!changes.length) return <p className="row-sub">{empty}</p>;
  return (
    <table className="admin-table usage-table compact">
      <thead>
        <tr>
          <th>时间</th>
          <th>操作人</th>
          <th>变更内容</th>
          <th>原因</th>
          <th>影响</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.id}>
            <td className="nowrap">{stamp(c.createdAt)}</td>
            <td>{c.actor?.name ?? "系统"}</td>
            <td>{c.summary}</td>
            <td>{c.reason || "—"}</td>
            <td className="nowrap">{c.affectedUsers ? `${c.affectedUsers} 人` : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 成本(额度用满时,人民币毫元):点数按各层折扣还原成标价,1 点 = 0.01 美元按汇率折人民币,再除以售价系数。
 * 和服务端 fullCostMilli 同一算法;有一层折扣是 0 时为 0。
 */
export function fullCostMilli(mpt: number, discounts: number[], rates: { usdRatePermille: number; saleCoefficientPermille: number }): number {
  let list = mpt;
  for (const d of discounts) {
    if (d <= 0) return 0;
    list = (list * 1000) / d;
  }
  return Math.round((Math.round((list * rates.usdRatePermille) / 100_000) * 1000) / rates.saleCoefficientPermille);
}

/** 原因输入(必填的写进改动记录) */
export function ReasonField({ value, onChange, label = "原因（必填，记入改动记录）", placeholder }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string }) {
  return (
    <label className="ai-field">
      <span className="ai-field-label">{label}</span>
      <input value={value} maxLength={500} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export const reasonOk = (reason: string) => reason.trim().length >= 2;
