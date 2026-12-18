"use client";

/**
 * 管理端 · 用量与对账 · 待核对(ADR-084):结果不明的调用(查询超时、输出中断、服务重启),以及预占超过 30 分钟还没结束的。
 * 预占不释放、不自动退还;逐笔对照渠道账单或任务查询结果核对。核对只改账本:不重新生成,也不取回产物。
 */
import { skillLabel, type PendingCall } from "@actiwave/api";
import { useAdminPendingCalls, useAdminReconcile } from "@actiwave/api/react";
import { useState } from "react";
import { ListView } from "@/components/list-view";
import { Modal } from "@/components/modal";
import { STATE_LABEL, STATE_TONE, stamp, waited, yuan } from "@/lib/usage-format";
import { Kpi, USAGE_TITLE, UsageTabs } from "../usage-shell";

export default function AdminPendingPage() {
  const { data, isLoading, error } = useAdminPendingCalls();
  const [open, setOpen] = useState<PendingCall | null>(null);
  const items = data?.items;
  return (
    <>
      <ListView<PendingCall>
        title={USAGE_TITLE}
        banner={
          <>
            <UsageTabs active="pending" />
            <p className="usage-note">
              调用发出后结果不明（查询超时、输出中断、服务重启）时进入待核对：预占不释放，也不自动退还。请对照渠道账单或渠道任务的查询结果逐笔核对。
              核对只记账，不会重新生成，也不会取回产物。
            </p>
            {data && (
              <div className="usage-kpis three">
                <Kpi label="待核对" value={`${data.items.length} 笔`}>
                  <span>{data.oldest ? `最早一笔受理于 ${stamp(data.oldest)}` : "暂无"}</span>
                </Kpi>
                <Kpi label="预占的预估成本" value={yuan(data.heldMilli)}>
                  <span>计入平台在途额度</span>
                </Kpi>
                <Kpi label="其中仍在进行" value={`${data.items.filter((r) => r.status === "held").length} 笔`}>
                  <span>预占超过 30 分钟还没有结果</span>
                </Kpi>
              </div>
            )}
          </>
        }
        error={error instanceof Error ? error.message : null}
        columns={[
          { key: "time", header: "受理时间", render: (r) => stamp(r.acceptedAt) },
          {
            key: "who",
            header: "创作者 · 作品",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{r.payer?.name ?? "平台"}</span>
                <span className="row-sub">{r.project?.title ?? "—"}</span>
              </span>
            ),
          },
          {
            key: "skill",
            header: "技能 · 模型 · 渠道",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{skillLabel(r.skill)}</span>
                <span className="row-sub">
                  {r.modelName} · {r.channel?.name ?? "—"}
                </span>
              </span>
            ),
          },
          {
            key: "reason",
            header: "原因",
            render: (r) => (
              <span className="ai-cell-two">
                <span className={`ai-status ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span>
                <span className="row-sub usage-clip">{r.reason ?? r.error ?? (r.vendorTaskId ? "已拿到渠道任务号" : "—")}</span>
              </span>
            ),
          },
          { key: "waited", header: "已等待", render: (r) => waited(r.acceptedAt) },
          { key: "est", header: "预估成本", align: "right", render: (r) => (r.estimatedMilli != null ? `约 ${yuan(r.estimatedMilli)}` : <span className="ai-dim">未知</span>) },
          {
            key: "act",
            header: "",
            align: "right",
            render: (r) =>
              r.callId ? (
                <button type="button" className="graph-btn" onClick={() => setOpen(r)}>
                  核对
                </button>
              ) : null,
          },
        ]}
        rows={items}
        getRowKey={(r) => r.id}
        loading={isLoading}
        emptyText="没有待核对的调用"
      />
      {open && <ReconcileDialog key={open.id} call={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const OUTCOMES = [
  ["settled", "渠道已成功，按实际成本结算"],
  ["released", "渠道未扣费，释放预占"],
  ["undelivered", "已扣费但无产物，按未交付处理"],
] as const;
type Outcome = (typeof OUTCOMES)[number][0];

/** 输入框里的元 → 毫元;写错为 NaN */
function parseYuan(text: string): number {
  const m = /^(\d{1,9})(?:\.(\d{0,3}))?$/.exec(text.trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0") || "0");
}

function ReconcileDialog({ call, onClose }: { call: PendingCall; onClose: () => void }) {
  const reconcile = useAdminReconcile();
  const [outcome, setOutcome] = useState<Outcome>("settled");
  const [cost, setCost] = useState(call.estimatedMilli != null ? (call.estimatedMilli / 1000).toFixed(3).replace(/\.?0+$/, "") : "");
  const [reason, setReason] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const milli = outcome === "released" ? 0 : parseYuan(cost);
  const valid = Number.isFinite(milli) && reason.trim().length >= 3;
  const diff = call.estimatedMilli != null && Number.isFinite(milli) ? milli - call.estimatedMilli : null;

  const submit = async () => {
    setError(null);
    try {
      await reconcile.mutateAsync({ callId: call.callId!, input: { outcome, costMilli: milli, reason: reason.trim(), idempotencyKey: key } });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "核对失败");
    }
  };

  return (
    <Modal title="核对调用" onClose={onClose} width={640}>
      <div className="usage-reconcile">
        <dl className="task-meta">
          <div>
            <dt>调用</dt>
            <dd>
              <span className="mono">{call.callId}</span> · {stamp(call.acceptedAt)}
            </dd>
          </div>
          <div>
            <dt>创作者</dt>
            <dd>
              {call.payer?.name ?? "平台"} · {call.project?.title ?? "—"} · {skillLabel(call.skill)}
            </dd>
          </div>
          <div>
            <dt>模型 · 渠道</dt>
            <dd>
              {call.modelName} · {call.channel?.name ?? "—"}
              {call.spec ? ` · ${call.spec}` : ""}
            </dd>
          </div>
          <div>
            <dt>渠道任务 ID</dt>
            <dd className="mono">{call.vendorTaskId ?? "—"}</dd>
          </div>
          <div>
            <dt>预占</dt>
            <dd>{call.estimatedMilli != null ? `预估 ${yuan(call.estimatedMilli)}` : "预估未知"}</dd>
          </div>
          {call.status === "held" && (
            <div>
              <dt>注意</dt>
              <dd className="usage-warn">这次调用还没有结束，核对后若渠道再返回结果，账本以核对为准。</dd>
            </div>
          )}
        </dl>
        <div className="ai-field">
          <span className="ai-field-label">核对结果</span>
          <span className="ai-seg usage-seg-wrap" role="group" aria-label="核对结果">
            {OUTCOMES.map(([v, label]) => (
              <button key={v} type="button" aria-pressed={outcome === v} onClick={() => setOutcome(v)}>
                {label}
              </button>
            ))}
          </span>
        </div>
        {outcome !== "released" && (
          <label className="ai-field">
            <span className="ai-field-label">实际成本（元）</span>
            <span className="ai-money">
              ¥
              <input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" aria-label="实际成本（元）" />
            </span>
            <span className="ai-field-hint">按渠道账单或任务查询结果填写，精确到 0.001 元</span>
          </label>
        )}
        <label className="ai-field">
          <span className="ai-field-label">核对依据</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            placeholder="例如：JDO 12 月账单第 18 日，任务查询显示已完成"
            aria-label="核对依据"
          />
          <span className="ai-field-hint">至少 3 个字，会记录在核对记录里</span>
        </label>
        <p className="usage-summary">
          {outcome === "released"
            ? "成本记为 0，预占释放，不向创作者收取。"
            : outcome === "undelivered"
              ? `成本 ${Number.isFinite(milli) ? yuan(milli) : "—"} 照常记录，不向创作者收取，亏损计入平台。`
              : `按 ${Number.isFinite(milli) ? yuan(milli) : "—"} 结算${diff === null || diff === 0 ? "" : diff > 0 ? `，比预估多 ${yuan(diff)}` : `，比预估少 ${yuan(-diff)}`}。`}
        </p>
        {error && <p className="form-error">{error}</p>}
        <div className="graph-panel-actions ai-sheet-actions">
          <button type="button" className="graph-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="graph-btn primary" disabled={!valid || reconcile.isPending} onClick={submit}>
            {reconcile.isPending ? "提交中…" : "确认核对"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
