"use client";

/**
 * 管理端 · 举报处理(ADR-049):作品举报列表,驳回或下架。
 * 下架 = 作品 status=offline 并打上管理员下架标记,作者不能自行重新发布;可在此解除。
 * 同一作品的其他待处理举报在下架时一并结案。
 */
import { useState } from "react";
import Link from "next/link";
import type { AdminReport } from "@actiwave/api";
import { useAdminReports, useHandleReport, useReleaseTakedown } from "@actiwave/api/react";
import { ListView, type ListViewColumn } from "@/components/list-view";

const REASON_LABELS: Record<AdminReport["reason"], string> = {
  sexual: "色情",
  violence: "暴力",
  hate: "仇恨",
  illegal: "违法",
  copyright: "侵权",
  spam: "垃圾内容",
  other: "其他",
};
const STATUS_LABELS: Record<AdminReport["status"], string> = { open: "待处理", dismissed: "已驳回", actioned: "已下架" };
const FILTERS: Array<{ value: AdminReport["status"] | undefined; label: string }> = [
  { value: "open", label: "待处理" },
  { value: "actioned", label: "已下架" },
  { value: "dismissed", label: "已驳回" },
  { value: undefined, label: "全部" },
];

export default function AdminReportsPage() {
  const [status, setStatus] = useState<AdminReport["status"] | undefined>("open");
  const { data, isLoading, isError } = useAdminReports(status);
  const handle = useHandleReport();
  const release = useReleaseTakedown();
  const [actionError, setActionError] = useState<string | null>(null);

  const act = async (r: AdminReport, action: "dismiss" | "takedown") => {
    setActionError(null);
    const label = action === "takedown" ? `下架《${r.projectTitle}》` : "驳回该举报";
    const note = window.prompt(`${label}:可填写处理说明(可留空)`, "");
    if (note === null) return;
    try {
      await handle.mutateAsync({ id: r.id, action, note: note.trim() || undefined });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "处理失败,请重试");
    }
  };

  const unlock = async (r: AdminReport) => {
    if (!window.confirm(`解除《${r.projectTitle}》的管理员下架?作者之后可以重新发布。`)) return;
    setActionError(null);
    try {
      await release.mutateAsync(r.projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "解除失败,请重试");
    }
  };

  const columns: ListViewColumn<AdminReport>[] = [
    { key: "createdAt", header: "时间", render: (r) => new Date(r.createdAt).toLocaleString("zh-CN") },
    {
      key: "project",
      header: "作品",
      render: (r) => (
        <Link className="row-action" href={`/works/${r.projectId}/play`} target="_blank">
          {r.projectTitle}
        </Link>
      ),
    },
    { key: "owner", header: "作者", render: (r) => r.ownerNickname },
    { key: "reason", header: "原因", render: (r) => REASON_LABELS[r.reason] },
    { key: "detail", header: "说明", render: (r) => r.detail ?? "—" },
    { key: "reporter", header: "举报人", render: (r) => (r.reporterId ? "登录用户" : "游客") },
    {
      key: "status",
      header: "状态",
      render: (r) => (
        <span title={r.note ?? undefined}>
          {STATUS_LABELS[r.status]}
          {r.takenDownAt ? " · 作品已下架" : ""}
        </span>
      ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (r) => (
        <>
          {r.status === "open" && (
            <>
              <button type="button" className="row-action" disabled={handle.isPending} onClick={() => act(r, "dismiss")}>
                驳回
              </button>
              <button type="button" className="row-action danger" disabled={handle.isPending} onClick={() => act(r, "takedown")}>
                下架作品
              </button>
            </>
          )}
          {r.takenDownAt && (
            <button type="button" className="row-action" disabled={release.isPending} onClick={() => unlock(r)}>
              解除下架
            </button>
          )}
        </>
      ),
    },
  ];

  const error = [isError ? "举报列表加载失败,请刷新重试" : null, actionError].filter(Boolean).join("; ");

  return (
    <ListView
      title="举报处理"
      toolbar={
        <span style={{ display: "flex", gap: 6 }}>
          {FILTERS.map((f) => (
            <button
              key={f.label}
              type="button"
              className={status === f.value ? "button-link" : "row-action"}
              onClick={() => setStatus(f.value)}
            >
              {f.label}
            </button>
          ))}
        </span>
      }
      columns={columns}
      rows={data?.items}
      getRowKey={(r) => r.id}
      loading={isLoading}
      error={error || null}
      emptyText={status === "open" ? "暂无待处理举报" : "暂无记录"}
    />
  );
}
