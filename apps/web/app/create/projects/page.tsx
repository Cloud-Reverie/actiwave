"use client";

import { ListView, type ListViewColumn } from "@/components/list-view";
import { useCreatorCreateProject, useCreatorDeleteProject, useCreatorProjects } from "@actiwave/api/react";
import type { ProjectSummary } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import Link from "next/link";
import { useState } from "react";

const PAGE_SIZE = 10;
const VISIBILITY_LABELS: Record<ProjectSummary["visibility"], string> = {
  private: "私有",
  unlisted: "链接可见",
  public: "公开",
};
const STATUS_LABELS: Record<ProjectSummary["status"], string> = {
  draft: "草稿",
  published: "已发布",
  offline: "已下线",
};

/** 创作端 · 我的作品:分页列表(新建 + 删除;编辑器入口随 M0 后续接入) */
export default function MyProjectsPage() {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useCreatorProjects(page, PAGE_SIZE);
  const createProject = useCreatorCreateProject();
  const deleteProject = useCreatorDeleteProject();
  const [actionError, setActionError] = useState<string | null>(null);

  const create = async () => {
    const title = window.prompt("作品标题:");
    if (!title) return;
    setActionError(null);
    try {
      await createProject.mutateAsync({ title });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "创建失败,请重试");
    }
  };

  const remove = async (p: ProjectSummary) => {
    if (!window.confirm(`确定删除作品「${p.title}」?全部内容(设定集/分支图/分镜)将一并删除,不可恢复。`)) return;
    setActionError(null);
    try {
      await deleteProject.mutateAsync(p.id);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "删除失败,请重试");
    }
  };

  const columns: ListViewColumn<ProjectSummary>[] = [
    { key: "title", header: "标题", render: (p) => p.title },
    { key: "synopsis", header: "简介", render: (p) => p.synopsis ?? "—" },
    { key: "status", header: "状态", render: (p) => STATUS_LABELS[p.status] },
    { key: "visibility", header: "可见性", render: (p) => VISIBILITY_LABELS[p.visibility] },
    {
      key: "updatedAt",
      header: "最近更新",
      render: (p) => new Date(p.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (p) => (
        <>
          <Link className="row-action" href={`/create/projects/${p.id}`}>
            详情
          </Link>
          <Link className="row-action" href={`/create/projects/${p.id}/play`} title="试玩当前草稿(实时读库)">
            ▶ 试玩
          </Link>
          <button
            type="button"
            className="row-action danger"
            disabled={deleteProject.isPending}
            onClick={() => remove(p)}
          >
            删除
          </button>
        </>
      ),
    },
  ];

  const error = [isError ? "作品列表加载失败,请刷新重试" : null, actionError]
    .filter(Boolean)
    .join("; ");

  return (
    <ListView
      title="我的作品"
      toolbar={
        <button type="button" className="button-link" onClick={create} disabled={createProject.isPending}>
          {createProject.isPending ? "创建中…" : "新建作品"}
        </button>
      }
      columns={columns}
      rows={data?.items}
      getRowKey={(p) => p.id}
      loading={isLoading}
      error={error || null}
      emptyText="还没有作品,点右上角「新建作品」开始创作。"
      total={data?.total}
      page={page}
      pageSize={PAGE_SIZE}
      onPageChange={setPage}
    />
  );
}
