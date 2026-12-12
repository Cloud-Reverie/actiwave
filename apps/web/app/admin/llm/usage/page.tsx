"use client";
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminLlmBudgets, useAdminLlmReconciliation, useAdminLlmUsage, type BudgetReservation } from '@actiwave/api/react';
import { api } from '@actiwave/api/client';
import { ListView } from '@/components/list-view';
import { BudgetPanel } from '@/components/budget-panel';

export default function AdminLlmUsagePage() {
  const { data, isLoading } = useAdminLlmUsage();
  const { data: budgets } = useAdminLlmBudgets();
  const { data: pending } = useAdminLlmReconciliation();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  return <ListView title="用量流水" banner={<BudgetPanel data={budgets} editable />} belowTable={<>
    {budgets && <form className="admin-inline-form" key={`${budgets.mode}:${budgets.inflightLimitMilli}`} onSubmit={async e => {
      e.preventDefault(); const form = new FormData(e.currentTarget); setError(''); setSaved(false);
      try { await api.adminLlmBudgetControl({ mode: form.get('mode') as 'shadow' | 'enforce', inflightLimitMilli: Number(form.get('limit')) }); await qc.invalidateQueries({ queryKey: ['admin', 'llm'] }); setSaved(true); }
      catch (e) { setError(e instanceof Error ? e.message : '保存失败'); }
    }}><label>预算模式 <select name="mode" defaultValue={budgets.mode}><option value="shadow">影子核对</option><option value="enforce">强制预占</option></select></label><label>在途上限（毫元） <input name="limit" type="number" min="0" max="2000000000" required defaultValue={budgets.inflightLimitMilli} /></label><button type="submit">保存</button>{saved && <span role="status">已保存</span>}{error && <span role="alert">{error}</span>}</form>}
    <section className="admin-subsection"><h2>费用待核对 · {pending?.items.length ?? 0} 笔</h2><p className="admin-page-hint">依据渠道账单填写实际费用与原因；调整只记账，不会重新生成。金额未知的调用继续占用在途额度。</p>
      {pending?.items.map(r => <ReconcileRow key={r.operationId} row={r} />)}
    </section>
  </>} columns={[
    { key: 'createdAt', header: '时间', render: u => new Date(u.createdAt).toLocaleString('zh-CN') },
    { key: 'skill', header: 'Skill', render: u => u.skill },
    { key: 'model', header: '模型', render: u => u.model },
    { key: 'promptTokens', header: '输入 tokens', render: u => u.promptTokens },
    { key: 'completionTokens', header: '输出 tokens', render: u => u.completionTokens },
    { key: 'costMilli', header: '已记费用（毫元）', render: u => u.costMilli },
  ]} rows={data?.items} getRowKey={u => u.id} loading={isLoading} emptyText="暂无调用" />;
}
function ReconcileRow({ row }: { row: BudgetReservation }) {
  const qc = useQueryClient(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [key, setKey] = useState(() => crypto.randomUUID());
  return <form className="admin-inline-form" onSubmit={async e => {
    e.preventDefault(); if (busy) return; const form = new FormData(e.currentTarget); setBusy(true); setError('');
    try { await api.adminLlmReconcile(row.operationId, { actualMilli: Number(form.get('actual')), reason: String(form.get('reason')), idempotencyKey: key }); setKey(crypto.randomUUID()); await qc.invalidateQueries({ queryKey: ['admin', 'llm'] }); }
    catch (e) { setError(e instanceof Error ? e.message : '核对失败'); } finally { setBusy(false); }
  }}><span className="mono">{row.operationId}</span><span>{row.kind} · 预占 {row.heldMilli ?? '未知'} 毫元 · {row.reason}</span>
    <input name="actual" aria-label="实际费用（毫元）" placeholder="实际费用（毫元）" type="number" min="0" max="2000000000" required />
    <input name="reason" aria-label="对账原因" placeholder="渠道证据与调整原因" minLength={3} maxLength={1000} required />
    <button type="submit" disabled={busy}>核对入账</button>{error && <span role="alert">{error}</span>}
  </form>;
}
