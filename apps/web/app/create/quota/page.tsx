"use client";

/**
 * 创作端 · 我的额度(ADR-085):当前套餐、名下每个额度池的余额与重置时间,以及用量明细和发放记录。
 * 每次 AI 调用记录一行,只从一个额度池扣点(不拆分);预占的点数在任务完成后按实际用量结算,
 * 渠道失败不扣,渠道已出结果但平台未取回的退回原额度池(原额度池已到期则退进常驻补偿池)。1 点 = 0.01 美元。
 */
import { skillLabel, type CreditEvent, type CreditPool, type MyUsage, type MyUsageQuery, type UsageState } from "@actiwave/api";
import { useCreatorCredits, useCreatorUsage } from "@actiwave/api/react";
import { useState } from "react";
import { ListShell, ListView } from "@/components/list-view";
import { Select } from "@/components/select";
import { localStamp, pickOrder, poolScope, poolUse, poolWhen } from "@/lib/credits-format";
import { CREATOR_STATE_LABEL, CREATOR_STATE_TONE, discount, points, stamp } from "@/lib/usage-format";
import { Tabs } from "@/components/tabs";
import { TermHint } from "@/components/term-hint";
import { localRunText } from "@/lib/codex-link";

type Row = MyUsage["items"][number];
type UsageType = NonNullable<MyUsageQuery["type"]>;

const TYPES: [UsageType, string][] = [
  ["all", "全部"],
  ["generation", "生成"],
  ["text", "文本"],
  ["assistant", "小秘书"],
  ["credits", "发放与退还"],
];
const DAYS: [string, string][] = [
  ["1", "今天"],
  ["7", "近 7 天"],
  ["30", "近 30 天"],
  ["90", "近 90 天"],
];

const STATE_NOTE: Partial<Record<UsageState, string>> = {
  running: "完成后按实际用量结算",
  retrieving: "渠道已出结果，正在取回",
  needs_reconciliation: "渠道未返回结果，点数暂时预占，待平台核对",
  undelivered: "渠道已出结果但未能取回，点数已退回",
  released: "渠道未受理，不扣点",
};

const ORIGIN_NOTE: Record<Row["origin"], string | null> = { manual: null, assistant: "由小秘书发起", batch: "批量生成", platform: "平台发起" };

function amount(r: Row) {
  if (r.state === "settled") {
    const off = r.listMpt !== null && r.chargedMpt !== null && r.listMpt > r.chargedMpt;
    return (
      <span className="ai-cell-two">
        <span>{points(r.chargedMpt, false)}</span>
        {off && <span className="row-sub credit-strike">{points(r.listMpt, false)}</span>}
      </span>
    );
  }
  if (r.state === "released") return "0";
  if (r.state === "undelivered") return <span className="ai-dim">0（退回 {points(r.heldMpt, false)}）</span>;
  return r.heldMpt != null ? <span className="ai-dim">约 {points(r.heldMpt, false)}</span> : <span className="ai-dim">待定</span>;
}

/** 额度池卡片底部的发放说明:套餐按期发,其余是一次性的 */
const GRANT_LABEL: Record<CreditPool["source"], string> = { plan: "本期发放", gift: "赠送", purchase: "购买", event: "活动发放", compensation: "补偿" };

function PoolCard({ pool }: { pool: CreditPool }) {
  const use = poolUse(pool);
  const pct = pool.kind !== "compensation" && pool.grantedMpt > 0 ? Math.max(0, Math.min(100, (pool.balanceMpt / pool.grantedMpt) * 100)) : null;
  return (
    <section className={`usage-card credit-pool ${use.tone}`}>
      <div className="credit-pool-head">
        <b>{pool.name}</b>
        <span className={`credit-tag ${use.tone}`}>{use.text}</span>
        {pool.discountPermille !== 1000 && <span className="ai-chip amber">{discount(pool.discountPermille)}</span>}
      </div>
      <div className={`credit-pool-balance${pool.balanceMpt < 0 ? " negative" : ""}`}>
        {points(pool.balanceMpt, false)}
        <span>点</span>
      </div>
      {pct !== null ? (
        <span className="usage-meter" aria-hidden>
          <span style={{ width: `${pct}%` }} />
        </span>
      ) : (
        <span className="credit-pool-dash" aria-hidden />
      )}
      <div className="credit-pool-foot">
        <span className="credit-pool-granted" title={pool.reason ?? undefined}>
          {pool.kind === "compensation"
            ? "退还与补偿计入此处"
            : `${GRANT_LABEL[pool.source]} ${points(pool.grantedMpt)}${pool.source !== "plan" && pool.reason ? ` · ${pool.reason}` : ""}`}
        </span>
        <span>{poolWhen(pool)}</span>
      </div>
      <p className="credit-pool-scope">适用于：{poolScope(pool)}</p>
    </section>
  );
}

function EventsTable({ events }: { events: CreditEvent[] }) {
  if (!events.length) return <p className="admin-page-hint">这段时间没有发放、赠送或退还记录。</p>;
  return (
    <table className="admin-table usage-table">
      <thead>
        <tr>
          <th>时间</th>
          <th>类型</th>
          <th>额度池</th>
          <th className="right">点数</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e, i) => (
          <tr key={`${e.at}:${e.pool.id}:${i}`}>
            <td>{stamp(e.at)}</td>
            <td>
              <span className="ai-cell-two">
                <span>{e.label}</span>
                {e.sub && <span className="row-sub">{e.sub}</span>}
              </span>
            </td>
            <td>{e.pool.name}</td>
            <td className={`right credit-delta${e.amountMpt < 0 ? " minus" : ""}`}>
              {e.amountMpt > 0 ? "+" : ""}
              {points(e.amountMpt, false)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function MyQuotaPage() {
  const credits = useCreatorCredits();
  const [type, setType] = useState<UsageType>("all");
  const [days, setDays] = useState("1");
  const [page, setPage] = useState(1);
  const usage = useCreatorUsage({ type, days: Number(days), page });
  const sum = usage.data;
  const c = credits.data;
  const manual = c ? pickOrder(c.pools, "manual") : [];
  const assistant = c ? pickOrder(c.pools, "assistant") : [];
  const rangeLabel = DAYS.find(([v]) => v === days)?.[1] ?? "";

  const toolbar = (
    <>
      <Tabs
        size="sm"
        label="类型"
        value={type}
        onChange={(v) => {
          setType(v);
          setPage(1);
        }}
        items={TYPES.map(([v, label]) => ({ value: v, label }))}
      />
      <Select
        size="sm"
        ariaLabel="时间范围"
        value={days}
        onChange={(v) => {
          setDays(v);
          setPage(1);
        }}
        options={DAYS.map(([value, label]) => ({ value, label }))}
      />
    </>
  );

  const banner = (
    <>
      <p className="admin-page-hint">
        {c?.plan ? `当前套餐：${c.plan.name}。` : "你还没有套餐，暂时不能使用需要点数的 AI 功能。"}
        {c?.nextResetAt ? `下次发放：${localStamp(c.nextResetAt)}，未用完的套餐额度不累积到下一期。` : ""}1 点 = 0.01 美元。
      </p>
      {c && c.pools.length > 0 && (
        <div className="credit-pools">
          {c.pools.map((p) => (
            <PoolCard key={p.id} pool={p} />
          ))}
        </div>
      )}
      {c && c.pools.length > 0 && (
        <p className="usage-note">
          自动选择<TermHint word="额度池" />：手动生成时，按 {manual.join(" → ") || "—"} 的顺序，选用第一个余额足够的；小秘书发起的任务按 {assistant.join(" → ") || "—"}。
          生成前也可手动更换额度池。每笔只从一个额度池扣除，不拆分。
        </p>
      )}
      <h2 className="quota-ledger-title">
        {type === "credits" ? "发放与退还" : "用量明细"}
        {sum && type !== "credits" && (
          <span className="usage-card-sub">
            {rangeLabel}已扣 {points(sum.usedMpt)} · 预占中 {points(sum.heldMpt)}
            {sum.refundedMpt > 0 ? ` · 已退回 ${points(sum.refundedMpt)}` : ""}
          </span>
        )}
      </h2>
    </>
  );
  const error = usage.error instanceof Error ? usage.error.message : credits.error instanceof Error ? credits.error.message : null;

  if (type === "credits") {
    return (
      <ListShell title="我的额度" toolbar={toolbar} banner={banner} error={error} loading={usage.isLoading} isEmpty={false} emptyText={null} pager={null}>
        {sum && <EventsTable events={sum.events} />}
      </ListShell>
    );
  }

  return (
    <ListView<Row>
      title="我的额度"
      toolbar={toolbar}
      banner={banner}
      error={error}
      columns={[
        { key: "time", header: "时间", render: (r) => stamp(r.acceptedAt) },
        { key: "work", header: "作品", render: (r) => r.project?.title ?? "—" },
        {
          key: "skill",
          header: "功能",
          render: (r) => (
            <span className="ai-cell-two">
              <span>{skillLabel(r.skill)}</span>
              {ORIGIN_NOTE[r.origin] && <span className="row-sub">{ORIGIN_NOTE[r.origin]}</span>}
            </span>
          ),
        },
        {
          key: "model",
          header: "模型与规格",
          render: (r) => (
            <span className="ai-cell-two">
              <span>{r.modelName}</span>
              <span className="row-sub">
                {r.local ? localRunText(r.local) : r.spec ?? ""}
                {r.switched ? `${r.spec ? " · " : ""}已切换模型` : ""}
              </span>
            </span>
          ),
        },
        { key: "pool", header: "额度池", render: (r) => (r.local ? <span className="ai-chip self">自带</span> : r.pool?.name ?? <span className="ai-dim">—</span>) },
        { key: "amount", header: "点数", align: "right", render: amount },
        {
          key: "state",
          header: "状态",
          render: (r) => (
            <span className="ai-cell-two">
              <span className={`ai-status ${CREATOR_STATE_TONE[r.state]}`}>{CREATOR_STATE_LABEL[r.state]}</span>
              {STATE_NOTE[r.state] && <span className="row-sub">{STATE_NOTE[r.state]}</span>}
            </span>
          ),
        },
      ]}
      rows={sum?.items}
      getRowKey={(r) => r.id}
      loading={usage.isLoading}
      emptyText="这段时间没有使用 AI 功能"
      total={sum?.total}
      page={page}
      pageSize={sum?.pageSize ?? 50}
      onPageChange={setPage}
    />
  );
}
