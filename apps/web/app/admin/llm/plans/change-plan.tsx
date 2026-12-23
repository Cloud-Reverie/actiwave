"use client";

/**
 * 更换套餐(ADR-085):先选目标套餐看预览(两边都有的按新点数补发或扣减差额、新套餐没有的立刻作废、多出的本期就发、
 * 常驻补偿池不变),填原因后确认。套餐详情的人员列表和用户详情共用。
 */
import { PERIOD_UNIT, type UserPlanPreview } from "@actiwave/api";
import { useAdminPlans, useAdminSetUserPlan } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { points } from "@/lib/usage-format";
import { ReasonField, reasonOk, useRunner } from "./shared";

const CHANGE_LABEL: Record<UserPlanPreview["rows"][number]["change"], string> = {
  both: "两个套餐均包含",
  removed: "新套餐不包含",
  added: "新套餐新增",
  kept: "每人一个",
};

export function ChangePlanDialog({ userIds, who, currentPlanId, onClose }: { userIds: string[]; who: string; currentPlanId?: string | null; onClose: () => void }) {
  const plans = useAdminPlans();
  const set = useAdminSetUserPlan();
  const { busy, error, run } = useRunner(onClose);
  const options = (plans.data?.items ?? []).filter((p) => !p.archivedAt && p.id !== currentPlanId);
  const [planId, setPlanId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<UserPlanPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  useEffect(() => {
    if (!planId) return;
    let live = true;
    setPreview(null);
    setPreviewError(null);
    api.adminPreviewUserPlan({ userIds, planId }).then(
      (p) => live && setPreview(p),
      (e: unknown) => live && setPreviewError(e instanceof Error ? e.message : "预览失败"),
    );
    return () => {
      live = false;
    };
  }, [planId, userIds]);
  const single = userIds.length === 1;
  return (
    <Modal title={`为${who}更换套餐`} onClose={onClose} width={640}>
      <p className="graph-panel-hint">立即生效，并为每位用户记录一条后台改动。</p>
      <div className="ai-field">
        <span className="ai-field-label">目标套餐</span>
        <Select
          value={planId}
          onChange={setPlanId}
          placeholder={options.length ? "选择套餐" : "没有其他可选的套餐"}
          disabled={!options.length}
          ariaLabel="目标套餐"
          options={options.map((p) => ({
            value: p.id,
            label: `${p.name} · ${p.pools.map((x) => `${x.name} ${points(x.pointsMpt, false)}`).join(" + ") || "没有额度池"}${p.pools.length ? ` / ${PERIOD_UNIT[p.pools[0]!.period]}` : ""}`,
          }))}
        />
      </div>
      {previewError && <p className="form-error">{previewError}</p>}
      {preview && (
        <>
          {preview.unchanged > 0 && <p className="row-sub">其中 {preview.unchanged} 人已经在这个套餐里，不变。</p>}
          <table className="admin-table usage-table compact">
            <thead>
              <tr>
                <th>额度池</th>
                <th>类型</th>
                <th>变更后{single ? "" : `（${preview.users} 人合计）`}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.poolTypeId}>
                  <td data-label="额度池">
                    <b>{r.name}</b>
                  </td>
                  <td data-label="类型">{CHANGE_LABEL[r.change]}</td>
                  <td data-label="变更后">
                    <span className="ai-cell-two">
                      <span>
                        {r.change === "removed"
                          ? `${points(r.beforeMpt)}立即作废`
                          : r.change === "added"
                            ? `本期立即发放 ${points(r.afterMpt)}`
                            : r.change === "kept"
                              ? "不变"
                              : `${points(r.beforeMpt)} → ${points(r.afterMpt)}`}
                      </span>
                      <span className="row-sub">{r.note}</span>
                    </span>
                  </td>
                  <td data-label="差额">
                    <span className={`ai-chip ${r.deltaMpt > 0 ? "creator" : r.deltaMpt < 0 ? "warn" : ""}`}>
                      {r.change === "removed" ? "作废" : r.change === "kept" ? "不变" : r.deltaMpt > 0 ? `+${points(r.deltaMpt, false)}` : r.deltaMpt < 0 ? points(r.deltaMpt, false) : "不变"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="row-sub">两个套餐均包含的额度池，按新套餐点数补发或扣减差额（最低为 0）；进行中的调用仍在原额度池结算。</p>
        </>
      )}
      <ReasonField value={reason} onChange={setReason} label="原因（必填）" />
      {error && <p className="form-error">{error}</p>}
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !preview || !reasonOk(reason) || preview.users === 0}
          onClick={() => run(() => set.mutateAsync({ userIds, planId, reason: reason.trim() }))}
        >
          {busy ? "更换中…" : "确认更换"}
        </button>
      </div>
    </Modal>
  );
}
