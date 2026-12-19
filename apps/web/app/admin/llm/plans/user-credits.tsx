"use client";

/**
 * 用户详情里的「套餐与额度」(ADR-085):当前套餐、名下每个额度池的余额和到期、改动记录;
 * 更换套餐(先预览)、往常驻补偿池加点、去发放赠送。没开通创作者的用户不分配套餐。
 */
import { PERIOD_UNIT, POOL_SOURCE_LABEL, type CreditPool } from "@actiwave/api";
import { useAdminCompensate, useAdminUserCredits } from "@actiwave/api/react";
import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { discount, parsePoints, points, stamp } from "@/lib/usage-format";
import { ChangePlanDialog } from "./change-plan";
import { ChangeLog, ReasonField, reasonOk, useRunner } from "./shared";

function expiry(p: CreditPool): string {
  if (!p.expiresAt) return "长期有效";
  const when = stamp(p.expiresAt);
  return p.source === "plan" ? `${when} 重置` : `${when} 到期`;
}

export function UserCreditsPanel({ userId }: { userId: string }) {
  const credits = useAdminUserCredits(userId);
  const [changing, setChanging] = useState(false);
  const [compensating, setCompensating] = useState(false);
  const data = credits.data;
  if (!data) return credits.error ? <p className="form-error">{credits.error instanceof Error ? credits.error.message : "加载失败"}</p> : null;
  const who = data.user.nickname || data.user.username;
  return (
    <section className="form-card user-credits">
      <h2>套餐与额度</h2>
      {data.plan ? (
        <p className="plan-info-row">
          <span className="row-sub">当前套餐</span>
          <Link href={`/admin/llm/plans/${data.plan.id}`}>
            <b>{data.plan.name}</b>
          </Link>
          {data.planStartedAt && <span className="row-sub">{stamp(data.planStartedAt)} 加入</span>}
          <span className="usage-section-link plan-member-tools">
            <Link className="graph-btn" href={`/admin/llm/plans/gifts?user=${encodeURIComponent(data.user.username)}`}>
              发放赠送
            </Link>
            <button type="button" className="graph-btn" onClick={() => setCompensating(true)}>
              补偿池加点
            </button>
            <button type="button" className="graph-btn primary" onClick={() => setChanging(true)}>
              更换套餐
            </button>
          </span>
        </p>
      ) : (
        <p className="plan-info-row">
          <span className="row-sub">{data.user.creator ? "还没有套餐" : "未开通创作者：不能使用 AI 生成，不分配套餐，也不发放额度。"}</span>
          {data.user.creator && (
            <button type="button" className="graph-btn primary usage-section-link" onClick={() => setChanging(true)}>
              加入套餐
            </button>
          )}
        </p>
      )}
      {data.pools.length > 0 && (
        <table className="admin-table usage-table compact">
          <thead>
            <tr>
              <th>额度池</th>
              <th>来源</th>
              <th>余额</th>
              <th>本期发放</th>
              <th>到期或重置</th>
            </tr>
          </thead>
          <tbody>
            {data.pools.map((p) => (
              <tr key={p.id}>
                <td>
                  <span className="ai-cell-two">
                    <b>{p.name}</b>
                    {p.discountPermille !== 1000 && <span className="row-sub">折扣 {discount(p.discountPermille)}</span>}
                  </span>
                </td>
                <td>{POOL_SOURCE_LABEL[p.source]}</td>
                <td className={p.balanceMpt < 0 ? "ai-status bad" : undefined}>{points(p.balanceMpt)}</td>
                <td>{p.kind === "compensation" ? "—" : `${points(p.grantedMpt)}${p.period ? ` / ${PERIOD_UNIT[p.period]}` : ""}`}</td>
                <td className="nowrap">{expiry(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.changes.length > 0 && (
        <>
          <h3 className="user-credits-sub">改动记录</h3>
          <ChangeLog changes={data.changes} />
        </>
      )}
      {changing && <ChangePlanDialog userIds={[data.user.id]} who={who} currentPlanId={data.plan?.id} onClose={() => setChanging(false)} />}
      {compensating && <CompensateDialog userId={data.user.id} who={who} onClose={() => setCompensating(false)} />}
    </section>
  );
}

function CompensateDialog({ userId, who, onClose }: { userId: string; who: string; onClose: () => void }) {
  const compensate = useAdminCompensate();
  const { busy, error, run } = useRunner(onClose);
  const [pts, setPts] = useState("");
  const [reason, setReason] = useState("");
  const mpt = parsePoints(pts);
  return (
    <Modal title={`往${who}的常驻补偿池加点`} onClose={onClose} width={460}>
      <p className="graph-panel-hint">常驻补偿池每人一个、长期有效、能用于全部技能，自动选择时排在最后。创作者可在「我的额度」中看到原因。</p>
      <label className="ai-field">
        <span className="ai-field-label">点数</span>
        <input value={pts} inputMode="decimal" onChange={(e) => setPts(e.target.value)} />
      </label>
      <ReasonField value={reason} onChange={setReason} label="原因（必填，创作者可见）" />
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !mpt || !reasonOk(reason)}
          onClick={() => run(() => compensate.mutateAsync({ userId, input: { pointsMpt: mpt!, reason: reason.trim() } }))}
        >
          {busy ? "提交中…" : `加 ${mpt ? points(mpt) : ""}`}
        </button>
      </div>
    </Modal>
  );
}
