"use client";

/** 小秘书区 · 对话:各作品里的对话和不在作品里的对话,分进行中和已归档;可搜索标题和自己说过的话 */
import { useAssistantPatchThread, useAssistantThreadList } from "@actiwave/api/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Tabs } from "@/components/tabs";
import { points } from "@/lib/usage-format";
import { Cover, Head, LoadError, NO_WORK, threadHref, when, WorkFilter } from "../shared";

export default function AssistantThreads() {
  const [status, setStatus] = useState<"active" | "archived">("active");
  const [projectId, setProjectId] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // 停手 300 毫秒再搜
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const list = useAssistantThreadList({ status, projectId: projectId || undefined, q: q || undefined, limit: 100 });
  const patch = useAssistantPatchThread();
  const counts = list.data?.counts;
  const rows = list.data?.items ?? [];

  return (
    <div className="ah-page">
      <Head title="对话" sub="与小秘书的全部对话。点击「继续对话」将返回对应作品，在面板中接续；不在作品里的对话在「我的作品」中接续。" />
      <div className="ah-toolbar">
        <Tabs
          label="状态"
          items={[
            { value: "active", label: "进行中", count: counts?.active },
            { value: "archived", label: "已归档", count: counts?.archived },
          ]}
          value={status}
          onChange={setStatus}
        />
        <WorkFilter outside value={projectId} onChange={setProjectId} />
        <span className="ah-search">
          <input type="search" value={text} placeholder="搜索对话标题或内容" aria-label="搜索对话" onChange={(e) => setText(e.target.value)} />
        </span>
      </div>
      <LoadError error={list.error ?? patch.error} />
      <section className="ah-card ah-flush">
        {rows.length ? (
          <table className="ah-table ah-rows">
            <thead>
              <tr>
                <th>对话</th>
                <th>作品</th>
                <th className="ah-num-col">轮数</th>
                <th className="ah-num-col">花费</th>
                <th>最近更新</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="ah-grow">
                    <div className="ah-thread-title">
                      <span>{t.title || "新对话"}</span>
                      {t.pendingChanges > 0 && <span className="ah-dot" title="有待确认的改动" />}
                    </div>
                    {t.lastReply && <div className="ah-thread-last">{t.lastReply}</div>}
                  </td>
                  <td className="ah-nowrap">
                    {t.project ? (
                      <span className="ah-work-cell">
                        <Cover project={t.project} size={22} />
                        {t.project.title}
                      </span>
                    ) : (
                      <span className="ah-faint">{NO_WORK}</span>
                    )}
                  </td>
                  <td className="ah-num-col">{t.turns}</td>
                  <td className="ah-num-col ah-nowrap">{points(t.chatMpt + t.creationMpt)}</td>
                  <td className="ah-nowrap ah-faint">{when(t.lastRunAt ?? t.updatedAt)}</td>
                  <td className="ah-nowrap ah-right">
                    <Link className="btn btn-secondary btn-sm" href={threadHref(t.project, t.id)}>
                      {status === "active" ? "继续对话" : "查看"}
                    </Link>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: t.id, patch: { status: status === "active" ? "archived" : "active" } })}
                    >
                      {status === "active" ? "归档" : "取消归档"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="ah-empty">
            {list.isLoading ? "读取中…" : q ? "没有找到相关对话。" : status === "active" ? "暂无进行中的对话。" : "暂无已归档的对话。"}
          </p>
        )}
      </section>
      <p className="ah-note">归档的对话不会删除，可在「已归档」中找回；其中已应用的改动仍可撤销。</p>
    </div>
  );
}
