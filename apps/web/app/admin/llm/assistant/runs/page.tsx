"use client";

/**
 * 管理端 · 小秘书 · 对话记录(审计,ADR-090):小秘书的每一轮一行,按发起时间倒序。
 * 可按日期(UTC)、状态筛选,搜索创作者、作品、对话标题、轮次 ID 和创作者说的话;
 * 链接带来的创作者、作品条件显示成可去掉的标签。点一行打开这一轮的详情。
 */
import { AssistantRunStatusSchema, type AssistantAuditQuery, type AssistantAuditRun, type AssistantRunStatus } from "@actiwave/api";
import { useAdminAssistantRuns } from "@actiwave/api/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { ListView } from "@/components/list-view";
import { Loading } from "@/components/loading";
import { Select } from "@/components/select";
import { points, stamp, utcDay, yuan } from "@/lib/usage-format";
import { ASSISTANT_TITLE, AssistantTabs } from "../tabs";
import { AuditRunSheet } from "./detail";
import { askOf, RUN_STATUS_LABEL, RUN_STATUS_TONE, stopLabel } from "./labels";

const EXTRA_KEYS = ["userId", "projectId"] as const;
type ExtraKey = (typeof EXTRA_KEYS)[number];
const EXTRA_LABEL: Record<ExtraKey, string> = { userId: "创作者", projectId: "作品" };

export default function AdminAssistantRunsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Runs />
    </Suspense>
  );
}

function Runs() {
  const search = useSearchParams();
  const today = utcDay();
  const [from, setFrom] = useState(search.get("from") ?? today);
  const [to, setTo] = useState(search.get("to") ?? today);
  const [status, setStatus] = useState<AssistantRunStatus | "">((search.get("status") as AssistantRunStatus | null) ?? "");
  const [text, setText] = useState(search.get("q") ?? "");
  const [q, setQ] = useState(search.get("q") ?? "");
  const [extra, setExtra] = useState<Partial<Record<ExtraKey, string>>>(() =>
    Object.fromEntries(EXTRA_KEYS.flatMap((k) => (search.get(k) ? [[k, search.get(k)!]] : []))),
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [openId, setOpenId] = useState<string | null>(search.get("run"));

  const query: AssistantAuditQuery = { from, to, page, pageSize, ...(status ? { status } : {}), ...(q ? { q } : {}), ...extra };
  const { data, isLoading, error } = useAdminAssistantRuns(query);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  /** 筛选标签上显示的名字:从当前页的行里找(没有就显示「已选」) */
  const nameOf = (k: ExtraKey, id: string) => {
    const row = data?.items.find((r) => (k === "userId" ? r.user.id === id : r.project?.id === id));
    if (!row) return "已选";
    return k === "userId" ? row.user.name : row.project!.title;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ(text.trim());
    setPage(1);
  };
  const filterBy = (k: ExtraKey, id: string) => {
    setExtra((x) => ({ ...x, [k]: id }));
    setPage(1);
  };

  return (
    <>
      <ListView<AssistantAuditRun>
        title={ASSISTANT_TITLE}
        banner={
          <>
            <p className="admin-page-hint">小秘书的每一轮:创作者说了什么、她调了哪些工具、留下哪些改动、花了多少。日期按 UTC 划分。</p>
            <AssistantTabs active="runs" />
            <form className="usage-filters" onSubmit={submit}>
              <input
                className="usage-search"
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="搜创作者、作品、说的话或轮次 ID"
                aria-label="搜索对话记录"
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
                ariaLabel="状态"
                value={status}
                onChange={reset(setStatus)}
                options={[{ value: "" as const, label: "状态：全部" }, ...AssistantRunStatusSchema.options.map((s) => ({ value: s, label: RUN_STATUS_LABEL[s] }))]}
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
          { key: "time", header: "时间", render: (r) => stamp(r.createdAt) },
          {
            key: "who",
            header: "创作者 · 作品",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{r.user.name}</span>
                <span className="row-sub">{r.project?.title ?? "不在作品里"}</span>
              </span>
            ),
          },
          {
            key: "ask",
            header: "说的话 · 对话",
            render: (r) => {
              const ask = askOf(r);
              return (
                <span className="ai-cell-two asst-audit-ask">
                  <span className={ask.dim ? "ai-dim" : undefined} title={ask.text}>
                    {ask.text}
                  </span>
                  <span className="row-sub">{r.threadTitle || "(未命名对话)"}</span>
                </span>
              );
            },
          },
          {
            key: "work",
            header: "步数 · 工具 · 改动",
            render: (r) => (
              <span className="ai-cell-two">
                <span>
                  {r.steps} 步 · {r.toolCalls} 次工具
                </span>
                <span className="row-sub">{r.changesets ? `${r.changesets} 批改动` : "没有改动"}</span>
              </span>
            ),
          },
          {
            key: "cost",
            header: "成本 · 点数",
            align: "right",
            render: (r) => (
              <span className="ai-cell-two">
                <span>{yuan(r.costMilli)}</span>
                <span className="row-sub">{points(r.chatMpt + r.creationMpt)}</span>
              </span>
            ),
          },
          {
            key: "status",
            header: "状态",
            render: (r) => (
              <span className="ai-cell-two">
                <span className={`ai-status ${RUN_STATUS_TONE[r.status]}`}>{RUN_STATUS_LABEL[r.status]}</span>
                {r.status !== "completed" || !stopLabel(r.stopReason) ? null : <span className="row-sub">{stopLabel(r.stopReason)}</span>}
              </span>
            ),
          },
        ]}
        rows={data?.items}
        getRowKey={(r) => r.id}
        loading={isLoading}
        onRowClick={(r) => setOpenId(r.id)}
        emptyText="这段时间没有符合条件的对话"
        total={data?.total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        pageSizeOptions={[50, 100, 200]}
        onPageSizeChange={(n) => {
          setPageSize(n);
          setPage(1);
        }}
        footer={
          <span className="hint">
            共 {data?.total ?? 0} 轮，成本合计 {yuan(data?.sum.costMilli ?? 0)}，点数合计 {points((data?.sum.chatMpt ?? 0) + (data?.sum.creationMpt ?? 0))}；按发起时间倒序
          </span>
        }
      />
      <AuditRunSheet id={openId} onClose={() => setOpenId(null)} onFilter={filterBy} />
    </>
  );
}
