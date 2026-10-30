import type { BudgetSnapshot } from '@actiwave/api';
const periods = { daily: '今日', weekly: '本周', monthly: '本月' };
const yuan = (n: number | null) => n === null ? '待核对' : `${(n / 1000).toFixed(3)} 元`;
export function BudgetPanel({ data }: { data?: BudgetSnapshot }) {
  if (!data) return null;
  return <div className="budget-panel" style={{ paddingTop: 12, flexShrink: 0 }}>
    <p className="admin-page-hint">{data.mode === 'shadow' ? '影子核对中：记录超额，不拦截额度不足的调用。' : '额度强制生效。'} 在途 {yuan(data.inflightHeldMilli)} / {yuan(data.inflightLimitMilli)}{data.inflightUnknownCount > 0 && ` · ${data.inflightUnknownCount} 笔费用未知`}</p>
    <div className="monitor-grid">{data.items.map((b, i) => <div className="monitor-card" key={`${b.scope}:${b.scopeKey}:${b.period}:${i}`}>
      <div className="monitor-card-head"><span className="monitor-instance">{periods[b.period]} · {b.scope === 'platform' ? '平台总额' : b.scope === 'user' ? '用户特批' : `会员档 ${b.scopeKey}`}</span><span>限额 {yuan(b.limitMilli)}</span></div>
      {b.spentMilli !== null ? <p>已结算 {yuan(b.spentMilli)} · 预占 {yuan(b.heldMilli)} · 可用 {yuan(b.availableMilli)}{b.unknownCount ? ` · ${b.unknownCount} 笔未知` : ''}</p> : <p>每人独立计额；各用户按周期优先使用特批额度。</p>}
    </div>)}</div>
  </div>;
}
