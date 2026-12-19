"use client";

/**
 * 管理端 · 用量与对账 · 渠道对账(ADR-084):每个渠道每月一行,平台记录的成本对渠道账单。
 * 有账单接口的渠道(京东云 AICloud)每 12 小时自动读取,也可以点「读取渠道账单」立即读;其余渠道手动填写月度账单金额。
 * 月份按北京时间划分(和渠道账单一致),金额用渠道币种。下面列出这个月的未交付调用。
 */
import { skillLabel, type ChannelBillRow } from "@actiwave/api";
import { useAdminChannelBills, useAdminRefreshBills, useAdminSetChannelMonth } from "@actiwave/api/react";
import { useState } from "react";
import { Select } from "@/components/select";
import { money, stamp } from "@/lib/usage-format";
import { CURRENCY_LABEL, formatMicro, parseMoney } from "../../labels";
import { UsagePage } from "../usage-shell";

/** 北京时间的年月 */
const beijingMonth = (d = new Date()) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 7);
function recentMonths(n: number): string[] {
  const [y, m] = beijingMonth().split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
}
/** 差额在一分(一美分)以内算一致 */
const SAME_MICRO = 10_000;

function stateOf(r: ChannelBillRow): { label: string; tone: string } {
  if (r.balancedAt) return { label: "已对平", tone: "ok" };
  if (r.billMicro == null) return { label: "待对账", tone: "warn" };
  return Math.abs(r.billMicro - r.recordedMicro) < SAME_MICRO ? { label: "金额一致，待确认", tone: "run" } : { label: "有差异", tone: "bad" };
}

export default function AdminChannelBillsPage() {
  const months = recentMonths(6);
  const [month, setMonth] = useState(months[0]!);
  const { data, isLoading, error } = useAdminChannelBills(month);
  const refresh = useAdminRefreshBills();
  const [message, setMessage] = useState<string | null>(null);

  const read = async () => {
    setMessage(null);
    try {
      const r = await refresh.mutateAsync();
      if (!r.channels.length) setMessage("没有支持账单接口的渠道。");
      else
        setMessage(
          r.channels.map((c) => (c.error ? `${c.channel.name}：读取失败（${c.error}）` : `${c.channel.name}：读取 ${c.rows} 条`)).join("；") + "。",
        );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "读取失败");
    }
  };

  return (
    <UsagePage
      active="bills"
      loading={isLoading}
      error={error}
      ready={!!data}
      toolbar={
        <>
          <Select size="sm" ariaLabel="月份" value={month} onChange={setMonth} options={months.map((m) => ({ value: m, label: `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月` }))} />
          <button type="button" className="graph-btn" disabled={refresh.isPending} onClick={read}>
            {refresh.isPending ? "读取中…" : "读取渠道账单"}
          </button>
        </>
      }
    >
      {message && (
        <p className="usage-note" role="status">
          {message}
        </p>
      )}
      {data && (
        <>
          <section className="usage-section">
            <h2>
              渠道对账<span className="usage-card-sub">每个渠道每月一行；支持账单接口的渠道每 12 小时自动读取，其余手动填写。未交付的成本照常计入。</span>
            </h2>
            {data.rows.length === 0 ? (
              <div className="list-state">这个月没有渠道调用记录</div>
            ) : (
              <table className="admin-table usage-table">
                <thead>
                  <tr>
                    <th>渠道</th>
                    <th>币种</th>
                    <th className="num">调用</th>
                    <th className="num">平台记录成本</th>
                    <th className="num">其中未交付</th>
                    <th>渠道账单</th>
                    <th className="num">差额</th>
                    <th>状态</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <BillRow key={`${month}:${r.channel.id}`} row={r} month={month} />
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="usage-section">
            <h2>
              未交付<span className="usage-card-sub">渠道返回成功并给出结果，但平台重试后仍未能保存产物。成本照常记录，不向创作者收取，亏损计入平台。</span>
            </h2>
            {data.undelivered.length === 0 ? (
              <div className="list-state">这个月没有未交付的调用</div>
            ) : (
              <table className="admin-table usage-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>创作者 · 作品</th>
                    <th>技能</th>
                    <th>模型 · 渠道</th>
                    <th className="num">成本</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {data.undelivered.map((u) => (
                    <tr key={u.id}>
                      <td>{stamp(u.acceptedAt)}</td>
                      <td>
                        <span className="ai-cell-two">
                          <span>{u.payer?.name ?? "平台"}</span>
                          <span className="row-sub">{u.project?.title ?? "—"}</span>
                        </span>
                      </td>
                      <td>{skillLabel(u.skill)}</td>
                      <td>
                        <span className="ai-cell-two">
                          <span>{u.modelName}</span>
                          <span className="row-sub">{u.channel?.name ?? "—"}</span>
                        </span>
                      </td>
                      <td className="num">{u.costMilli != null ? `¥${(u.costMilli / 1000).toFixed(2)}` : "—"}</td>
                      <td>
                        <span className="row-sub usage-clip" title={u.reason ?? undefined}>
                          {u.reason ?? "—"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="admin-page-hint ai-note">同一渠道单日出现多笔未交付时，会在「总览」中提醒。</p>
          </section>
        </>
      )}
    </UsagePage>
  );
}

function BillRow({ row: r, month }: { row: ChannelBillRow; month: string }) {
  const save = useAdminSetChannelMonth();
  const [text, setText] = useState(r.billSource === "manual" && r.billMicro != null ? formatMicro(r.billMicro) : "");
  const [error, setError] = useState<string | null>(null);
  const parsed = parseMoney(text);
  const dirty = r.billSource !== "api" && (parsed ?? null) !== (r.billSource === "manual" ? r.billMicro : null);
  const state = stateOf(r);
  const diff = r.billMicro != null ? r.billMicro - r.recordedMicro : null;

  const run = async (input: Parameters<typeof save.mutateAsync>[0]["input"]) => {
    setError(null);
    try {
      await save.mutateAsync({ channelId: r.channel.id, month, input });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  };

  return (
    <tr>
      <td>
        <span className="ai-cell-two">
          <b>{r.channel.name}</b>
          {r.vendor && <span className="row-sub">{r.vendor}</span>}
        </span>
      </td>
      <td>{CURRENCY_LABEL[r.currency]}</td>
      <td className="num">{r.calls.toLocaleString("en-US")}</td>
      <td className="num">{money(r.recordedMicro, r.currency)}</td>
      <td className="num">{r.undeliveredMicro ? money(r.undeliveredMicro, r.currency) : <span className="ai-dim">—</span>}</td>
      <td>
        {r.billSource === "api" ? (
          <span className="ai-cell-two">
            <span>{money(r.billMicro, r.currency)}</span>
            <span className="row-sub">
              自动读取{r.billThrough ? ` · 截至 ${r.billThrough.slice(5)}` : ""}
              {r.billReadAt ? ` · ${stamp(r.billReadAt)} 读取` : ""}
            </span>
          </span>
        ) : (
          <span className="ai-cell-two">
            <span className="ai-money">
              {r.currency === "USD" ? "$" : "¥"}
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="输入账单金额"
                aria-label={`${r.channel.name}账单金额`}
                inputMode="decimal"
              />
              {dirty && (
                <button
                  type="button"
                  className="graph-btn"
                  disabled={save.isPending || Number.isNaN(parsed)}
                  onClick={() => run({ billMicro: parsed })}
                >
                  保存
                </button>
              )}
            </span>
            <span className="row-sub">
              {r.billApi
                ? r.billError
                  ? `自动读取失败：${r.billError}`
                  : "这个月还没有读到账单"
                : "无账单接口，手动填写"}
            </span>
          </span>
        )}
        {error && <span className="form-error">{error}</span>}
      </td>
      <td className="num">
        {diff == null ? <span className="ai-dim">—</span> : <span className={Math.abs(diff) >= SAME_MICRO ? "usage-diff" : undefined}>{`${diff > 0 ? "+" : ""}${money(diff, r.currency)}`}</span>}
      </td>
      <td>
        <span className={`ai-status ${state.tone}`}>{state.label}</span>
      </td>
      <td className="num">
        {r.balancedAt ? (
          <button type="button" className="link-btn" disabled={save.isPending} onClick={() => run({ balanced: false })}>
            取消对平
          </button>
        ) : (
          <button type="button" className="graph-btn" disabled={save.isPending || r.billMicro == null} onClick={() => run({ balanced: true })}>
            标记已对平
          </button>
        )}
      </td>
    </tr>
  );
}
