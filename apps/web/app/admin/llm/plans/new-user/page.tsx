"use client";

/**
 * 管理端 · 套餐与额度池 · 新用户配置(ADR-085):用户开通创作者时(邀请码或管理员授予)加入哪个套餐。
 * 只影响之后开通的创作者;没开通创作者的用户不分配套餐。
 */
import { PERIOD_UNIT } from "@actiwave/api";
import { useAdminNewUser, useAdminPlans, useAdminSetNewUser } from "@actiwave/api/react";
import { useState } from "react";
import { Select } from "@/components/select";
import { count, points } from "@/lib/usage-format";
import { ChangeLog, PlansPage, useRunner } from "../shared";

export default function AdminNewUserPage() {
  const config = useAdminNewUser();
  const plans = useAdminPlans();
  const set = useAdminSetNewUser();
  const { busy, error, run } = useRunner();
  const [planId, setPlanId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const data = config.data;
  const current = data?.planId ?? "";
  const chosen = planId ?? current;
  const options = (plans.data?.items ?? []).filter((p) => !p.archivedAt);
  return (
    <PlansPage
      active="new-user"
      loading={config.isLoading}
      error={config.error}
      ready={!!data}
      toolbar={
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !chosen || chosen === current}
          onClick={() => run(() => set.mutateAsync({ planId: chosen, reason: reason.trim() })).then((ok) => ok && (setPlanId(null), setReason("")))}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      }
    >
      {data && (
        <div className="plan-detail-grid">
          <section className="usage-card">
            <h2>新用户默认套餐</h2>
            <div className="ai-field">
              <span className="ai-field-label">开通创作者时加入</span>
              <Select
                value={chosen}
                onChange={setPlanId}
                placeholder="未设置"
                ariaLabel="新用户默认套餐"
                options={options.map((p) => ({
                  value: p.id,
                  label: `${p.name} · ${p.pools.map((x) => `${x.name} ${points(x.pointsMpt, false)} / ${PERIOD_UNIT[x.period]}`).join(" + ") || "没有额度池"}`,
                }))}
              />
              <span className="ai-field-hint">通过邀请码开通，或由管理员授予创作者角色时，自动加入此套餐。</span>
            </div>
            {chosen !== current && (
              <label className="ai-field">
                <span className="ai-field-label">原因（选填，记入改动记录）</span>
                <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
            <ul className="plan-bullets">
              <li>未开通创作者的用户不能使用 AI 生成，不分配套餐，也不发放额度。</li>
              <li>修改仅影响之后开通的创作者；现有用户的套餐不变，如需调整，请在套餐详情的人员列表中批量更换。</li>
              <li>作为新用户默认的套餐不能归档，需先在此改选其他套餐。</li>
            </ul>
            {error && <p className="form-error">{error}</p>}
          </section>
          <section className="usage-card">
            <h2>最近 30 天</h2>
            <div className="usage-kpis">
              <div className="usage-kpi">
                <span className="usage-kpi-label">新开通的创作者</span>
                <span className="usage-kpi-value">{count(data.recentCreators)}</span>
              </div>
              <div className="usage-kpi">
                <span className="usage-kpi-label">现在的创作者</span>
                <span className="usage-kpi-value">{count(data.creators)}</span>
              </div>
              <div className="usage-kpi">
                <span className="usage-kpi-label">未开通创作者</span>
                <span className="usage-kpi-value">{count(data.others)}</span>
              </div>
            </div>
          </section>
        </div>
      )}
      {data && (
        <section className="usage-card">
          <h2>
            改动记录 <span className="usage-card-sub">只追加，不可修改</span>
          </h2>
          <ChangeLog changes={data.changes} />
        </section>
      )}
    </PlansPage>
  );
}
