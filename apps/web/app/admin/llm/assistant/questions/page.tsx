"use client";

/**
 * 管理端 · 小秘书 · 没答上来的问题(ADR-094):小秘书翻了凌波 Wiki 没找到答案时记下的问题,新的在前。
 * Wiki 补好了,或者不用补,点「标为已处理」;同一个人 30 天里重复问的只记一条。
 */
import type { WikiQuestion } from "@actiwave/api";
import { useAdminHandleWikiQuestion, useAdminWikiQuestions } from "@actiwave/api/react";
import { useState } from "react";
import { ListView } from "@/components/list-view";
import { Tabs } from "@/components/tabs";
import { stamp } from "@/lib/usage-format";
import { ASSISTANT_TITLE, AssistantTabs } from "../tabs";

type Status = "open" | "handled";

export default function AdminWikiQuestionsPage() {
  const [status, setStatus] = useState<Status>("open");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const { data, isLoading, error } = useAdminWikiQuestions({ status, page, pageSize });
  const handle = useAdminHandleWikiQuestion();
  const failed = error ?? handle.error;
  return (
    <ListView<WikiQuestion>
      title={ASSISTANT_TITLE}
      banner={
        <>
          <p className="admin-page-hint">小秘书翻了凌波 Wiki 没找到答案的问题。在 Wiki 里补上，或者确认不用补，就标为已处理。</p>
          <AssistantTabs active="questions" />
          <div className="usage-filters">
            <Tabs
              size="sm"
              label="处理状态"
              value={status}
              items={[
                { value: "open", label: "待处理" },
                { value: "handled", label: "已处理" },
              ]}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
            />
          </div>
        </>
      }
      error={failed instanceof Error ? failed.message : null}
      columns={[
        { key: "time", header: "时间", render: (q) => stamp(q.createdAt) },
        { key: "question", header: "问题", render: (q) => q.question },
        { key: "who", header: "提问的人", render: (q) => q.user?.name ?? "已注销" },
        {
          key: "actions",
          header: "操作",
          align: "right",
          render: (q) => (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={handle.isPending}
              onClick={() => handle.mutate({ id: q.id, handled: status === "open" })}
            >
              {status === "open" ? "标为已处理" : "改回待处理"}
            </button>
          ),
        },
      ]}
      rows={data?.items}
      getRowKey={(q) => q.id}
      loading={isLoading}
      emptyText={status === "open" ? "没有待处理的问题" : "还没有处理过的问题"}
      total={data?.total}
      page={page}
      pageSize={pageSize}
      onPageChange={setPage}
      pageSizeOptions={[50, 100, 200]}
      onPageSizeChange={(n) => {
        setPageSize(n);
        setPage(1);
      }}
    />
  );
}
