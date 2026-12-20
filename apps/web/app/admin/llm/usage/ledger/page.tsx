"use client";

/**
 * 管理端 · 用量与对账 · 明细(ADR-084):账本一次调用一行,按时间倒序;可按日期、技能、发起方、状态筛选和搜索。
 * 报表、总览的链接会带上模型、渠道、创作者或作品的条件(显示成可去掉的筛选标签)。点一行打开调用详情。
 */
import { SKILL_CATALOG, skillLabel, type CallOrigin, type LedgerEntry, type LedgerQuery, type UsageState } from "@actiwave/api";
import { useAdminLedger } from "@actiwave/api/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { ListView } from "@/components/list-view";
import { Loading } from "@/components/loading";
import { Select } from "@/components/select";
import { ORIGIN_LABEL, STATE_LABEL, STATE_TONE, stamp, utcDay, yuan } from "@/lib/usage-format";
import { USAGE_TITLE, UsageTabs } from "../usage-shell";
import { LedgerDetailSheet } from "./detail";
import { localRunText } from "@/lib/codex-link";

/** 从链接带来的条件:显示成标签,可以去掉 */
const EXTRA_KEYS = ["modelKey", "channelId", "payerId", "projectId", "originRef"] as const;
type ExtraKey = (typeof EXTRA_KEYS)[number];
const EXTRA_LABEL: Record<ExtraKey, string> = { modelKey: "模型", channelId: "渠道", payerId: "创作者", projectId: "作品", originRef: "来源 ID" };

export default function AdminLedgerPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Ledger />
    </Suspense>
  );
}

function Ledger() {
  const search = useSearchParams();
  const today = utcDay();
  const [from, setFrom] = useState(search.get("from") ?? today);
  const [to, setTo] = useState(search.get("to") ?? today);
  const [skill, setSkill] = useState(search.get("skill") ?? "");
  const [origin, setOrigin] = useState<CallOrigin | "">((search.get("origin") as CallOrigin | null) ?? "");
  const [state, setState] = useState<UsageState | "">((search.get("state") as UsageState | null) ?? "");
  const [text, setText] = useState(search.get("q") ?? "");
  const [q, setQ] = useState(search.get("q") ?? "");
  const [extra, setExtra] = useState<Partial<Record<ExtraKey, string>>>(() =>
    Object.fromEntries(EXTRA_KEYS.flatMap((k) => (search.get(k) ? [[k, search.get(k)!]] : []))),
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [openId, setOpenId] = useState<string | null>(null);

  const query: LedgerQuery = {
    from,
    to,
    page,
    pageSize,
    ...(skill ? { skill } : {}),
    ...(origin ? { origin } : {}),
    ...(state ? { state } : {}),
    ...(q ? { q } : {}),
    ...extra,
  };
  const { data, isLoading, error } = useAdminLedger(query);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  /** 筛选标签上显示的名字:从当前页的行里找(没有就显示「已选」) */
  const nameOf = (k: ExtraKey, id: string) => {
    if (k === "originRef") return id.slice(0, 8);
    const row = data?.items.find((r) =>
      k === "modelKey" ? r.modelKey === id : k === "channelId" ? r.channel?.id === id : k === "payerId" ? r.payer?.id === id : r.project?.id === id,
    );
    if (!row) return k === "modelKey" ? id : "已选";
    return k === "modelKey" ? row.modelName : k === "channelId" ? row.channel!.name : k === "payerId" ? row.payer!.name : row.project!.title;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ(text.trim());
    setPage(1);
  };

  return (
    <>
      <ListView<LedgerEntry>
        title={USAGE_TITLE}
        banner={
          <>
            <UsageTabs active="ledger" />
            <form className="usage-filters" onSubmit={submit}>
              <input
                className="usage-search"
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="搜索创作者、作品或调用 ID，回车搜索"
                aria-label="搜索明细"
              />
              <label className="usage-date">
                从
                <input type="date" value={from} max={to} onChange={(e) => e.target.value && reset(setFrom)(e.target.value)} aria-label="开始日期" />
              </label>
              <label className="usage-date">
                到
                <input type="date" value={to} min={from} onChange={(e) => e.target.value && reset(setTo)(e.target.value)} aria-label="结束日期" />
              </label>
              <Select
                size="sm"
                ariaLabel="技能"
                value={skill}
                onChange={reset(setSkill)}
                options={[{ value: "", label: "技能：全部" }, ...SKILL_CATALOG.map((s) => ({ value: s.key, label: s.label }))]}
              />
              <Select
                size="sm"
                ariaLabel="发起方"
                value={origin}
                onChange={reset(setOrigin)}
                options={[{ value: "" as const, label: "发起方：全部" }, ...(Object.keys(ORIGIN_LABEL) as CallOrigin[]).map((o) => ({ value: o, label: ORIGIN_LABEL[o] }))]}
              />
              <Select
                size="sm"
                ariaLabel="状态"
                value={state}
                onChange={reset(setState)}
                options={[{ value: "" as const, label: "状态：全部" }, ...(Object.keys(STATE_LABEL) as UsageState[]).map((s) => ({ value: s, label: STATE_LABEL[s] }))]}
              />
              {EXTRA_KEYS.filter((k) => extra[k]).map((k) => (
                <span key={k} className="usage-filter-tag">
                  {EXTRA_LABEL[k]}：{nameOf(k, extra[k]!)}
                  <button
                    type="button"
                    aria-label={`去掉${EXTRA_LABEL[k]}筛选`}
                    onClick={() => {
                      setExtra(({ [k]: _drop, ...rest }) => rest);
                      setPage(1);
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </form>
          </>
        }
        error={error instanceof Error ? error.message : null}
        columns={[
          { key: "time", header: "时间", render: (r) => stamp(r.acceptedAt) },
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
            header: "技能",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{skillLabel(r.skill)}</span>
                {r.spec && <span className="row-sub">{r.spec}</span>}
              </span>
            ),
          },
          {
            key: "model",
            header: "模型 · 渠道",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{r.modelName}</span>
                <span className="row-sub">
                  {r.channel?.name ?? "—"}
                  {r.local ? ` · ${localRunText(r.local) || "自带"}` : ""}
                  {r.switched ? " · 已切换模型" : ""}
                </span>
              </span>
            ),
          },
          { key: "origin", header: "发起方", render: (r) => ORIGIN_LABEL[r.origin] },
          {
            key: "cost",
            header: "成本",
            align: "right",
            render: (r) =>
              r.costMilli != null ? (
                yuan(r.costMilli)
              ) : r.estimatedMilli != null ? (
                <span className="ai-cell-two">
                  <span className="ai-dim">约 {yuan(r.estimatedMilli)}</span>
                  <span className="row-sub">预估</span>
                </span>
              ) : (
                <span className="ai-dim">未知</span>
              ),
          },
          {
            key: "state",
            header: "状态",
            render: (r) => <span className={`ai-status ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span>,
          },
        ]}
        rows={data?.items}
        getRowKey={(r) => r.id}
        loading={isLoading}
        onRowClick={(r) => setOpenId(r.id)}
        emptyText="这段时间没有符合条件的调用"
        total={data?.total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        pageSizeOptions={[50, 100, 200]}
        onPageSizeChange={(n) => {
          setPageSize(n);
          setPage(1);
        }}
        footer={<span className="hint">共 {data?.total ?? 0} 条，按受理时间倒序</span>}
      />
      <LedgerDetailSheet id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
