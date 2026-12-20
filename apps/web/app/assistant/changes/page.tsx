"use client";

/** 小秘书区 · 改动记录:所有作品里小秘书生成的改动,按批记录;应用与撤销在作品里的改动卡片上做 */
import type { AssistantChangeRow } from "@actiwave/api";
import { useAssistantChanges } from "@actiwave/api/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ListPager } from "@/components/list-view";
import { Tabs } from "@/components/tabs";
import { Chip, Cover, Head, LoadError, threadHref, when, WorkFilter } from "../shared";

type Status = "all" | AssistantChangeRow["status"];
const STATUSES: Status[] = ["all", "pending", "applied", "undone", "discarded"];
const PAGE_SIZE = 30;

export default function AssistantChanges() {
  const [status, setStatus] = useState<Status>("all");
  const [projectId, setProjectId] = useState("");
  const [page, setPage] = useState(1);
  // 从概览「全部待确认」点进来带着 ?status=pending
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get("status") as Status | null;
    if (s && STATUSES.includes(s)) setStatus(s);
  }, []);
  const list = useAssistantChanges({ status: status === "all" ? undefined : status, projectId: projectId || undefined, page, pageSize: PAGE_SIZE });
  const c = list.data?.counts;
  const all = c ? c.pending + c.applied + c.undone + c.discarded : undefined;
  const rows = list.data?.items ?? [];
  const pick = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  return (
    <div className="ah-page">
      <Head
        title="改动记录"
        sub={`小秘书在各作品中生成的改动，按批记录。改动应用后 ${list.data?.undo.days ?? 30} 天内可撤销，每部作品保留最近 ${list.data?.undo.keep ?? 50} 批。应用与撤销请在作品内的改动卡片中操作，卡片中可查看修改前后的对比。`}
      />
      <div className="ah-toolbar">
        <Tabs
          label="状态"
          items={[
            { value: "all", label: "全部", count: all },
            { value: "pending", label: "待确认", count: c?.pending, attention: true },
            { value: "applied", label: "已应用", count: c?.applied },
            { value: "undone", label: "已撤销", count: c?.undone },
            { value: "discarded", label: "未应用", count: c?.discarded },
          ]}
          value={status}
          onChange={pick(setStatus)}
        />
        <WorkFilter value={projectId} onChange={pick(setProjectId)} />
      </div>
      <LoadError error={list.error} />
      <section className="ah-card ah-flush">
        {rows.length ? (
          <table className="ah-table ah-rows">
            <thead>
              <tr>
                <th>时间</th>
                <th>作品</th>
                <th>改动内容</th>
                <th className="ah-num-col">处数</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="ah-nowrap ah-faint">{when(r.createdAt)}</td>
                  <td className="ah-nowrap">
                    <span className="ah-work-cell">
                      <Cover project={r.project} size={22} />
                      {r.project.title}
                    </span>
                  </td>
                  <td className="ah-grow">
                    <div className="ah-thread-title">
                      <span>{r.summary || `${r.count} 处改动`}</span>
                    </div>
                    <div className="ah-thread-last">
                      来自对话「{r.threadTitle || "新对话"}」{r.auto && " · 直接应用"}
                    </div>
                  </td>
                  <td className="ah-num-col">{r.count}</td>
                  <td className="ah-nowrap">
                    <Chip row={r} />
                  </td>
                  <td className="ah-nowrap ah-right">
                    <Link className={`btn btn-sm ${r.status === "pending" ? "btn-primary" : "btn-ghost"}`} href={threadHref(r.project.id, r.threadId)}>
                      {r.status === "pending" ? "处理" : "查看"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="ah-empty">{list.isLoading ? "读取中…" : "暂无改动记录。"}</p>
        )}
      </section>
      {list.data && <ListPager total={list.data.total} page={page} pageSize={PAGE_SIZE} onPageChange={setPage} />}
    </div>
  );
}
