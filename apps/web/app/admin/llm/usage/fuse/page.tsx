"use client";

/**
 * 管理端 · 用量与对账 · 平台保险丝(ADR-085):运行模式、按发起方的每日成本上限(手动发起、小秘书发起)、在途上限、
 * 80% 提醒;最近 30 天的触发记录和改动记录。保险丝是平台级保护,不挂在额度池上,和创作者的余额无关。
 */
import { INITIATOR_LABEL, type FuseKind, type FuseState, type Initiator } from "@actiwave/api";
import { useAdminFuse, useAdminSetFuse } from "@actiwave/api/react";
import { useState } from "react";
import { ChangeLog, useRunner } from "../../plans/shared";
import { yuan } from "@/lib/usage-format";
import { Meter, UsagePage } from "../usage-shell";

const FUSE_LABEL: Record<FuseKind, string> = { manual: "手动发起", assistant: "小秘书发起", inflight: "在途" };
const HINT: Record<Initiator, string> = {
  manual: "达到后暂停手动发起（含批量）的新调用；小秘书发起不受影响",
  assistant: "包含小秘书经工具调用的图片、视频、配音",
};

export default function AdminFusePage() {
  const fuse = useAdminFuse();
  const data = fuse.data;
  return (
    <UsagePage active="fuse" loading={fuse.isLoading} error={fuse.error} ready={!!data}>
      {data && <FuseEditor key={data.changes[0]?.id ?? "initial"} data={data} />}
    </UsagePage>
  );
}

function FuseEditor({ data }: { data: FuseState }) {
  const set = useAdminSetFuse();
  const { busy, error, run } = useRunner();
  const item = (i: Initiator) => data.items.find((x) => x.initiator === i)!;
  const [mode, setMode] = useState(data.mode);
  const [limits, setLimits] = useState({
    manual: String(item("manual").limitMilli / 1000),
    assistant: String(item("assistant").limitMilli / 1000),
    inflight: String(data.inflightLimitMilli / 1000),
  });
  const [alert, setAlert] = useState(data.alertNearLimit);
  const milli = (s: string) => {
    const v = Math.round(Number(s) * 1000);
    return s.trim() !== "" && Number.isFinite(v) && v >= 0 && v <= 2_000_000_000 ? v : null;
  };
  const input = { manual: milli(limits.manual), assistant: milli(limits.assistant), inflight: milli(limits.inflight) };
  const valid = input.manual !== null && input.assistant !== null && input.inflight !== null;
  const dirty =
    mode !== data.mode ||
    alert !== data.alertNearLimit ||
    input.manual !== item("manual").limitMilli ||
    input.assistant !== item("assistant").limitMilli ||
    input.inflight !== data.inflightLimitMilli;
  const used = (i: Initiator) => item(i).spentMilli + item(i).heldMilli;
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
  const capRow = (key: "manual" | "assistant" | "inflight", label: string, usedMilli: number, limitMilli: number, sub: string, tone?: "dream") => (
    <div className="fuse-row" key={key}>
      <span className="fuse-name">{label}</span>
      <label className="ai-money">
        ¥
        <input value={limits[key]} inputMode="decimal" aria-label={`${label}上限（元）`} onChange={(e) => setLimits((l) => ({ ...l, [key]: e.target.value }))} />
        {key === "inflight" ? "" : " / 日"}
      </label>
      <span className="fuse-meter">
        <span className="fuse-meter-head">
          <span>
            {key === "inflight" ? "当前" : "今日"} {yuan(usedMilli)}
          </span>
          <span className="row-sub">{pct(usedMilli, limitMilli)}%</span>
        </span>
        <Meter pct={pct(usedMilli, limitMilli)} tone={tone} />
        <span className="row-sub">{sub}</span>
      </span>
    </div>
  );
  return (
    <div className="plan-detail-grid fuse-grid">
      <div className="fuse-left">
        <section className="usage-card">
          <h2>运行模式</h2>
          <span className="ai-seg" role="group" aria-label="运行模式">
            <button type="button" aria-pressed={mode === "shadow"} onClick={() => setMode("shadow")}>
              影子模式
            </button>
            <button type="button" aria-pressed={mode === "enforce"} onClick={() => setMode("enforce")}>
              强制模式
            </button>
          </span>
          <p className="row-sub">影子模式只记录、不拦截，用于试运行；强制模式在达到上限时暂停新的受理，已受理的调用照常完成。点数不足的拦截同样只在强制模式下生效。</p>
        </section>
        <section className="usage-card">
          <h2>
            每日成本上限 <span className="usage-card-sub">按发起方累计当日成本（已结算 + 预占中），每日 UTC 零点（美东时间晚 7 点）重置</span>
          </h2>
          {(["manual", "assistant"] as const).map((i) => capRow(i, INITIATOR_LABEL[i], used(i), item(i).limitMilli, HINT[i], i === "assistant" ? "dream" : undefined))}
          <h2>
            在途上限 <span className="usage-card-sub">结果未定的调用按预估成本累计，不随日期重置</span>
          </h2>
          {capRow(
            "inflight",
            "全部发起方",
            data.inflightHeldMilli,
            data.inflightLimitMilli,
            `预占中 ${data.inflightCounts.running} 笔 · 取回中 ${data.inflightCounts.retrieving} 笔 · 待核对 ${data.inflightCounts.pending} 笔；达到后暂停所有新的受理`,
          )}
          <label className="fuse-alert">
            <span className="ai-cell-two">
              <span>达到上限的 80% 时提醒</span>
              <span className="row-sub">在「总览」的提醒中显示</span>
            </span>
            <input type="checkbox" role="switch" checked={alert} onChange={(e) => setAlert(e.target.checked)} />
          </label>
          <div className="graph-panel-actions">
            {error && <span className="form-error">{error}</span>}
            <button
              type="button"
              className="graph-btn primary"
              disabled={busy || !valid || !dirty}
              onClick={() =>
                run(() =>
                  set.mutateAsync({ mode, manualDailyLimitMilli: input.manual!, assistantDailyLimitMilli: input.assistant!, inflightLimitMilli: input.inflight!, alertNearLimit: alert }),
                )
              }
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </section>
        <p className="usage-note">保险丝是平台级保护，不挂在额度池上，与创作者的余额无关。修改即时生效，记录一条改动。</p>
      </div>
      <div className="fuse-right">
        <section className="usage-card">
          <h2>
            触发记录 <span className="usage-card-sub">最近 30 天</span>
          </h2>
          {data.trips.length ? (
            <table className="admin-table usage-table compact">
              <thead>
                <tr>
                  <th>日期（UTC）</th>
                  <th>保险丝</th>
                  <th>情况</th>
                </tr>
              </thead>
              <tbody>
                {data.trips.map((t) => (
                  <tr key={`${t.day}:${t.fuse}`}>
                    <td className="nowrap">{t.day}</td>
                    <td>{FUSE_LABEL[t.fuse]}</td>
                    <td>
                      <span className="ai-cell-two">
                        <span>达到 {yuan(t.limitMilli)} 上限</span>
                        <span className="row-sub">
                          拦下 {t.count} 次 · {new Date(t.firstAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })} 至{" "}
                          {new Date(t.lastAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="row-sub">最近 30 天没有触发</p>
          )}
        </section>
        <section className="usage-card">
          <h2>
            改动记录 <span className="usage-card-sub">只追加，不可修改</span>
          </h2>
          <ChangeLog changes={data.changes} />
        </section>
      </div>
    </div>
  );
}
