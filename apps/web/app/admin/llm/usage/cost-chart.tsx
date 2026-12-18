"use client";

/** 按技能类别堆叠的每日(每周、每月)成本柱状图。悬停一根柱子看当天的拆分。 */
import type { CategoryMilli } from "@actiwave/api";
import { CATEGORY_LABEL, CATEGORY_ORDER, yuan } from "@/lib/usage-format";

export interface CostBar {
  key: string;
  label: string;
  costMilli: number;
  byCategory: CategoryMilli;
}

export function CostLegend() {
  return (
    <span className="usage-legend">
      {CATEGORY_ORDER.map((c) => (
        <span key={c}>
          <i className={`usage-cat-${c}`} />
          {CATEGORY_LABEL[c]}
        </span>
      ))}
    </span>
  );
}

export function CostChart({ bars, ticks }: { bars: CostBar[]; ticks: string[] }) {
  const max = Math.max(1, ...bars.map((b) => b.costMilli));
  const total = bars.reduce((n, b) => n + b.costMilli, 0);
  return (
    <div className="usage-chart">
      <div className="usage-chart-bars" role="img" aria-label={`共 ${bars.length} 段，合计 ${yuan(total)}，最高 ${yuan(max === 1 ? 0 : max)}`}>
        {bars.map((b) => (
          <div
            key={b.key}
            className="usage-chart-col"
            title={`${b.label} · ${yuan(b.costMilli)}${CATEGORY_ORDER.filter((c) => b.byCategory[c] > 0)
              .map((c) => `\n${CATEGORY_LABEL[c]} ${yuan(b.byCategory[c])}`)
              .join("")}`}
          >
            {CATEGORY_ORDER.map((c) =>
              b.byCategory[c] > 0 ? <span key={c} className={`usage-cat-${c}`} style={{ height: `${(b.byCategory[c] / max) * 100}%` }} /> : null,
            )}
          </div>
        ))}
      </div>
      <div className="usage-chart-ticks">
        {ticks.map((t, i) => (
          <span key={`${t}-${i}`}>{t}</span>
        ))}
      </div>
    </div>
  );
}

/** 从一串桶里挑 4 个刻度(首、两个中间、尾) */
export function ticksOf(labels: string[]): string[] {
  if (labels.length <= 4) return labels;
  const last = labels.length - 1;
  return [0, Math.round(last / 3), Math.round((last * 2) / 3), last].map((i) => labels[i]!);
}
