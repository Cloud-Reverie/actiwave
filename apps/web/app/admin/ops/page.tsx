"use client";

/**
 * 管理端 · 运营工具:现在只有一项,新手示例作品(ADR-093)。
 * 从公开、开放改编的作品里选一部;第一次进「我的作品」的人会看到它,打开时复制成自己的一份。
 */
import type { WorksListItem } from "@actiwave/api";
import { api, useAdminSampleWork, useAdminSetSampleWork } from "@actiwave/api/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ListView } from "@/components/list-view";

const PAGE = 50;

export default function AdminOpsPage() {
  const sample = useAdminSampleWork();
  const set = useAdminSetSampleWork();
  const [q, setQ] = useState("");
  const works = useQuery({ queryKey: ["admin", "sample", "works", q], queryFn: () => api.worksList({ q: q || undefined, remixable: true, limit: PAGE }) });
  const current = sample.data?.work ?? null;
  const failed = works.error ?? sample.error ?? set.error;
  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
  };
  return (
    <ListView<WorksListItem>
      title="运营工具"
      banner={
        <>
          <p className="admin-page-hint">新手示例作品：还没有作品的人进「我的作品」时会看到它，点「打开看看」就复制成自己的一份。只能选公开、开放改编的作品。</p>
          <p className="ops-sample">
            {current ? (
              <>
                现在的示例作品：
                <Link href={`/works/${current.id}/play`} target="_blank">
                  《{current.title}》
                </Link>
                ，作者 {current.author}
                <button type="button" className="btn btn-secondary btn-sm" disabled={set.isPending} onClick={() => set.mutate(null)}>
                  不放示例
                </button>
              </>
            ) : (
              sample.data && "现在没有示例作品，新手只会看到「用一句话，写你的第一部作品」。"
            )}
          </p>
          {current && !current.usable && <p className="form-error">这部作品已经不公开或不开放改编，新手现在看不到。换一部，或请作者重新开放。</p>}
          <form className="usage-filters" role="search" onSubmit={search}>
            <input className="usage-search" type="search" name="q" maxLength={100} placeholder="搜作品名" aria-label="搜索可以做示例的作品" />
            <button type="submit" className="btn btn-secondary btn-sm">
              搜索
            </button>
          </form>
        </>
      }
      error={failed instanceof Error ? failed.message : null}
      columns={[
        {
          key: "title",
          header: "作品",
          render: (w) => (
            <Link href={`/works/${w.id}/play`} target="_blank">
              {w.title}
            </Link>
          ),
        },
        { key: "author", header: "作者", render: (w) => w.author.nickname },
        { key: "version", header: "版本", render: (w) => `v${w.latestVersion}` },
        { key: "time", header: "发布时间", render: (w) => new Date(w.publishedAt).toLocaleDateString("zh-CN") },
        {
          key: "actions",
          header: "操作",
          align: "right",
          render: (w) =>
            w.id === current?.id ? (
              <span className="hint">正在使用</span>
            ) : (
              <button type="button" className="btn btn-secondary btn-sm" disabled={set.isPending} onClick={() => set.mutate(w.id)}>
                设为示例
              </button>
            ),
        },
      ]}
      rows={works.data?.items}
      getRowKey={(w) => w.id}
      loading={works.isLoading}
      emptyText={q ? "没有找到可以做示例的作品" : "还没有公开并开放改编的作品"}
      footer={works.data?.nextCursor ? <span className="hint">只列出最近发布的 {PAGE} 部，找不到就搜作品名</span> : undefined}
    />
  );
}
