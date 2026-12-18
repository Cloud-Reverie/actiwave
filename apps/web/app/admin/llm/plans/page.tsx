"use client";

/**
 * 管理端 · 套餐与额度池 · 套餐(ADR-085):每个套餐一张卡,列出包含的额度池、每人每期的额度、今日使用量和成本。
 * 新建套餐只填名称和折扣,额度池在套餐详情里添加;归档的套餐折叠在下方,可以恢复。
 */
import { PERIOD_UNIT, type PlanSummary } from "@actiwave/api";
import { useAdminArchivePlan, useAdminCreatePlan, useAdminPlans } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { discount, parseDiscount, points, yuan } from "@/lib/usage-format";
import { PlansPage, ReasonField, reasonOk, useRunner } from "./shared";

export default function AdminPlansPage() {
  const plans = useAdminPlans();
  const [creating, setCreating] = useState(false);
  const live = plans.data?.items.filter((p) => !p.archivedAt) ?? [];
  const archived = plans.data?.items.filter((p) => p.archivedAt) ?? [];
  return (
    <PlansPage
      active="plans"
      loading={plans.isLoading}
      error={plans.error}
      ready={!!plans.data}
      toolbar={
        <button type="button" className="graph-btn primary" onClick={() => setCreating(true)}>
          新建套餐
        </button>
      }
    >
      <div className="plan-grid">
        {live.map((p) => (
          <PlanCard key={p.id} plan={p} />
        ))}
        <button type="button" className="plan-add" onClick={() => setCreating(true)}>
          ＋ 新建套餐
        </button>
      </div>
      <p className="admin-page-hint">赠送、补偿等独立于套餐的额度池，在「赠送与补偿」中发放和查询；用户开通创作者时加入哪个套餐，在「新用户配置」中设置。</p>
      {archived.length > 0 && (
        <details className="usage-card plan-archived">
          <summary>已归档的套餐 · {archived.length} 个</summary>
          <ArchivedPlans plans={archived} />
        </details>
      )}
      {creating && <CreatePlanModal onClose={() => setCreating(false)} />}
    </PlansPage>
  );
}

function PlanCard({ plan }: { plan: PlanSummary }) {
  return (
    <section className="usage-card plan-card">
      <div className="plan-card-head">
        <Link href={`/admin/llm/plans/${plan.id}`} className="plan-card-name">
          {plan.name}
        </Link>
        {plan.isNewUserDefault && <span className="ai-chip creator">新用户默认</span>}
        <Link href={`/admin/llm/plans/${plan.id}`} className="graph-btn plan-card-edit">
          编辑
        </Link>
      </div>
      <p className="row-sub">
        <Link href={`/admin/llm/plans/${plan.id}#members`}>{plan.members} 人 →</Link> · 套餐折扣 {discount(plan.discountPermille)}
        {plan.note ? ` · ${plan.note}` : ""}
      </p>
      {plan.pools.length ? (
        <table className="admin-table usage-table compact">
          <thead>
            <tr>
              <th>额度池</th>
              <th>额度计划</th>
              <th>今日使用量</th>
              <th>今日成本</th>
            </tr>
          </thead>
          <tbody>
            {plan.pools.map((p) => (
              <tr key={p.poolTypeId}>
                <td>
                  <b>{p.name}</b>
                </td>
                <td>
                  {points(p.pointsMpt)} / {PERIOD_UNIT[p.period]}
                  {p.discountPermille !== 1000 && <span className="row-sub"> · {discount(p.discountPermille)}</span>}
                </td>
                <td>
                  <span className="ai-cell-two">
                    <span>{points(p.todayMpt)}</span>
                    {plan.members > 0 && <span className="row-sub">人均 {points(Math.round(p.todayMpt / plan.members))}</span>}
                  </span>
                </td>
                <td>
                  <span className="ai-cell-two">
                    <span>{yuan(p.todayCostMilli)}</span>
                    {plan.members > 0 && <span className="row-sub">人均 {yuan(Math.round(p.todayCostMilli / plan.members))}</span>}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="ai-status warn">还没有额度池：在套餐详情中添加。</p>
      )}
    </section>
  );
}

function ArchivedPlans({ plans }: { plans: PlanSummary[] }) {
  const archive = useAdminArchivePlan();
  const { busy, error, run } = useRunner();
  return (
    <>
      <table className="admin-table usage-table compact">
        <tbody>
          {plans.map((p) => (
            <tr key={p.id}>
              <td>
                <Link href={`/admin/llm/plans/${p.id}`}>{p.name}</Link>
              </td>
              <td className="row-sub">{p.pools.map((x) => `${x.name} ${points(x.pointsMpt)} / ${PERIOD_UNIT[x.period]}`).join("、") || "没有额度池"}</td>
              <td className="nowrap">
                <button type="button" className="graph-btn" disabled={busy} onClick={() => run(() => archive.mutateAsync({ id: p.id, restore: true }))}>
                  恢复
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="form-error">{error}</p>}
    </>
  );
}

function CreatePlanModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const create = useAdminCreatePlan();
  const { busy, error, run } = useRunner();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [disc, setDisc] = useState("1.00");
  const [reason, setReason] = useState("");
  const permille = parseDiscount(disc);
  const ok = name.trim() && permille !== null && reasonOk(reason);
  return (
    <Modal title="新建套餐" onClose={onClose} width={480}>
      <p className="graph-panel-hint">先建好套餐，再在套餐详情中添加额度池、设置额度计划。新套餐没有成员，可在「新用户配置」中设为默认，或为用户更换套餐。</p>
      <label className="ai-field">
        <span className="ai-field-label">名称</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="ai-field">
        <span className="ai-field-label">套餐折扣</span>
        <input value={disc} inputMode="decimal" onChange={(e) => setDisc(e.target.value)} aria-describedby="plan-disc-hint" />
        <span id="plan-disc-hint" className="ai-field-hint">
          0 到 1，与模型、额度池折扣相乘；1 为不打折。
        </span>
      </label>
      <label className="ai-field">
        <span className="ai-field-label">备注（仅后台可见）</span>
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ReasonField value={reason} onChange={setReason} />
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !ok}
          onClick={() =>
            run(async () => {
              const { id } = await create.mutateAsync({ name: name.trim(), note: note.trim(), discountPermille: permille!, pools: [], reason: reason.trim() });
              router.push(`/admin/llm/plans/${id}`);
            })
          }
        >
          {busy ? "创建中…" : "创建"}
        </button>
      </div>
    </Modal>
  );
}
