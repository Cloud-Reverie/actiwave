"use client";

/** 报表和总览共用的分组表:一组一行(技能、模型、渠道、额度池、创作者或作品),成本、扣点、调用、失败率、占比、按发起方拆分 */
import type { UsageGroupRow } from "@actiwave/api";
import { count, percent, points, yuan } from "@/lib/usage-format";
import { Meter } from "./usage-shell";

export function GroupTable({
  rows,
  nameHeader,
  byOrigin = false,
  onRowClick,
}: {
  rows: UsageGroupRow[];
  nameHeader: string;
  /** 加上「手动 / 批量 / 小秘书」三列 */
  byOrigin?: boolean;
  onRowClick?: (row: UsageGroupRow) => void;
}) {
  const total = rows.reduce((n, r) => n + r.costMilli, 0);
  if (!rows.length) return <div className="list-state">这段时间没有调用</div>;
  return (
    <table className="admin-table usage-table">
      <thead>
        <tr>
          <th>{nameHeader}</th>
          <th className="num">调用</th>
          <th className="num">失败率</th>
          <th className="num">成本</th>
          <th className="num">扣点</th>
          <th>成本占比</th>
          <th className="num">其中未交付</th>
          {byOrigin && (
            <>
              <th className="num">手动</th>
              <th className="num">批量</th>
              <th className="num">小秘书</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.key || r.name}
            className={onRowClick ? "row-clickable" : undefined}
            onClick={onRowClick ? () => onRowClick(r) : undefined}
            tabIndex={onRowClick ? 0 : undefined}
            onKeyDown={
              onRowClick
                ? (e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onRowClick(r);
                    }
                  }
                : undefined
            }
          >
            <td>
              <span className="ai-cell-two">
                <b>{r.name}</b>
                {r.sub && <span className="row-sub mono">{r.sub}</span>}
              </span>
            </td>
            <td className="num" data-label="调用">{count(r.calls)}</td>
            <td className="num" data-label="失败率">{percent(r.failed, r.calls)}</td>
            <td className="num" data-label="成本">{yuan(r.costMilli)}</td>
            <td className="num" data-label="扣点">{points(r.chargedMpt)}</td>
            <td data-label="成本占比">
              <span className="usage-share">
                <Meter pct={total ? (r.costMilli / total) * 100 : 0} />
                <span>{percent(r.costMilli, total)}</span>
              </span>
            </td>
            <td className="num" data-label="其中未交付">{r.undeliveredMilli ? yuan(r.undeliveredMilli) : <span className="ai-dim">—</span>}</td>
            {byOrigin && (
              <>
                <td className="num" data-label="手动">{yuan(r.manualMilli)}</td>
                <td className="num" data-label="批量">{yuan(r.batchMilli)}</td>
                <td className="num" data-label="小秘书">{yuan(r.assistantMilli)}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
