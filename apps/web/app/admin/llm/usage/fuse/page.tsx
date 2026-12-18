"use client";

/**
 * 管理端 · 用量与对账 · 平台保险丝:运行模式、在途上限和每日/每周/每月的成本上限。
 * 第三期沿用现有的额度窗口(平台总额、会员档、用户特批),已用金额改为直接从账本合计;
 * 第四期换成按发起方的平台保险丝(手动发起、小秘书发起)和额度池。
 */
import { useQueryClient } from "@tanstack/react-query";
import { useAdminLlmBudgets } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { useState } from "react";
import { BudgetPanel } from "@/components/budget-panel";
import { UsagePage } from "../usage-shell";

export default function AdminFusePage() {
  const { data, isLoading, error } = useAdminLlmBudgets();
  return (
    <UsagePage active="fuse" loading={isLoading} error={error} ready={!!data}>
      {data && (
        <>
          <section className="usage-card">
            <h2>运行模式与在途上限</h2>
            <ControlForm key={`${data.mode}:${data.inflightLimitMilli}`} mode={data.mode} limitMilli={data.inflightLimitMilli} />
            <p className="admin-page-hint">
              影子模式只记录、不拦截，用于试运行；强制模式在达到上限时暂停新的受理，已受理的调用照常完成。在途按未定调用的预估成本累计，不随日期重置。
            </p>
          </section>
          <section className="usage-section">
            <h2>成本上限</h2>
            <BudgetPanel data={data} editable />
          </section>
        </>
      )}
    </UsagePage>
  );
}

function ControlForm({ mode: initialMode, limitMilli }: { mode: "shadow" | "enforce"; limitMilli: number }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState(initialMode);
  const [limit, setLimit] = useState(String(limitMilli / 1000));
  const [state, setState] = useState<{ busy: boolean; saved: boolean; error: string }>({ busy: false, saved: false, error: "" });
  const milli = Math.round(Number(limit) * 1000);
  const valid = limit.trim() !== "" && Number.isFinite(milli) && milli >= 0 && milli <= 2_000_000_000;
  const dirty = mode !== initialMode || milli !== limitMilli;
  return (
    <form
      className="usage-control"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || state.busy) return;
        setState({ busy: true, saved: false, error: "" });
        try {
          await api.adminLlmBudgetControl({ mode, inflightLimitMilli: milli });
          await qc.invalidateQueries({ queryKey: ["admin"] });
          setState({ busy: false, saved: true, error: "" });
        } catch (err) {
          setState({ busy: false, saved: false, error: err instanceof Error ? err.message : "保存失败" });
        }
      }}
    >
      <span className="ai-seg" role="group" aria-label="运行模式">
        <button type="button" aria-pressed={mode === "shadow"} onClick={() => setMode("shadow")}>
          影子模式
        </button>
        <button type="button" aria-pressed={mode === "enforce"} onClick={() => setMode("enforce")}>
          强制模式
        </button>
      </span>
      <label className="ai-money">
        在途上限 ¥
        <input value={limit} onChange={(e) => setLimit(e.target.value)} inputMode="decimal" aria-label="在途上限（元）" />
      </label>
      <button type="submit" className="graph-btn primary" disabled={!valid || !dirty || state.busy}>
        {state.busy ? "保存中…" : "保存"}
      </button>
      {state.saved && !dirty && <span role="status">已保存</span>}
      {state.error && <span className="form-error">{state.error}</span>}
    </form>
  );
}
