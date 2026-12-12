"use client";
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BudgetSnapshot, LlmBudgetWindow } from '@actiwave/api';
import { api } from '@actiwave/api/client';
const periods = { daily: '今日', weekly: '本周', monthly: '本月' };
const yuan = (n: number | null) => n === null ? '待核对' : `${(n / 1000).toFixed(3)} 元`;
/** editable:管理端可直接改每个窗口的限额(元,精确到 0.001) */
export function BudgetPanel({ data, editable = false }: { data?: BudgetSnapshot; editable?: boolean }) {
  if (!data) return null;
  return <div className="budget-panel" style={{ paddingTop: 12, flexShrink: 0 }}>
    <p className="admin-page-hint">{data.mode === 'shadow' ? '影子核对中：记录超额，不拦截额度不足的调用。' : '额度强制生效。'} 在途 {yuan(data.inflightHeldMilli)} / {yuan(data.inflightLimitMilli)}{data.inflightUnknownCount > 0 && ` · ${data.inflightUnknownCount} 笔费用未知`}</p>
    <p className="admin-page-hint">周期按 UTC 计：每日 08:00（北京时间）重置；每周从周一 08:00、每月从 1 日 08:00 起算。</p>
    <div className="monitor-grid">{data.items.map(b => <div className="monitor-card" key={`${b.scope}:${b.scopeKey}:${b.period}`}>
      <div className="monitor-card-head"><span className="monitor-instance">{periods[b.period]} · {b.scope === 'platform' ? '平台总额' : b.scope === 'user' ? '用户特批' : `会员档 ${b.scopeKey}`}</span><span>限额 {yuan(b.limitMilli)}</span></div>
      {b.spentMilli !== null ? <p>已结算 {yuan(b.spentMilli)} · 预占 {yuan(b.heldMilli)} · 可用 {yuan(b.availableMilli)}{b.unknownCount ? ` · ${b.unknownCount} 笔未知` : ''}</p> : <p>每人独立计额；各用户按周期优先使用特批额度。</p>}
      {editable && <LimitForm window={b} />}
    </div>)}</div>
  </div>;
}

function LimitForm({ window: w }: { window: LlmBudgetWindow }) {
  const qc = useQueryClient();
  const [state, setState] = useState<{ busy: boolean; saved: boolean; error: string }>({ busy: false, saved: false, error: '' });
  return <form className="admin-inline-form" key={w.limitMilli} onSubmit={async e => {
    e.preventDefault(); if (state.busy) return;
    const limitMilli = Math.round(Number(new FormData(e.currentTarget).get('limit')) * 1000);
    setState({ busy: true, saved: false, error: '' });
    try {
      await api.adminLlmBudgetSet({ scope: w.scope, scopeKey: w.scopeKey, period: w.period, limitMilli });
      await qc.invalidateQueries({ queryKey: ['admin', 'llm'] });
      setState({ busy: false, saved: true, error: '' });
    } catch (err) { setState({ busy: false, saved: false, error: err instanceof Error ? err.message : '保存失败' }); }
  }}>
    <label>限额（元） <input name="limit" type="number" min="0" max="2000000" step="0.001" required defaultValue={w.limitMilli / 1000} onChange={() => state.saved && setState(s => ({ ...s, saved: false }))} /></label>
    <button type="submit" disabled={state.busy}>{state.busy ? '保存中…' : '保存限额'}</button>
    {state.saved && <span role="status">已保存</span>}
    {state.error && <span role="alert">{state.error}</span>}
  </form>;
}
