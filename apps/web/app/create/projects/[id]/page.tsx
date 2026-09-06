"use client";

import { useCreatorProject, useCreatorProjectGraph } from "@actiwave/api/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Loading } from "@/components/loading";

const VISIBILITY_LABELS: Record<string, string> = {
  private: "私有",
  unlisted: "链接可见",
  public: "公开",
};
const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
};

/** 创作端 · 作品详情:作品全部元素与资产的聚合页(元素卡逐个接入) */
export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data: project, isLoading, isError } = useCreatorProject(id);
  const { data: graphData } = useCreatorProjectGraph(id);

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !project)
    return (
      <main className="admin-content">
        <p className="form-error">作品不存在(或不属于你)</p>
      </main>
    );

  const graph = graphData?.graph;
  const nodeCount = graph?.nodes.length ?? 0;
  const edgeCount = graph?.edges.length ?? 0;

  return (
    <main className="admin-content">
      <div className="form-card project-detail">
        <p className="back-link">
          <Link href="/create/projects">← 返回作品列表</Link>
        </p>
        <h1>{project.title}</h1>
        <p className="hint">
          {STATUS_LABELS[project.status] ?? project.status} ·{" "}
          {VISIBILITY_LABELS[project.visibility] ?? project.visibility} · 更新于{" "}
          {new Date(project.updatedAt).toLocaleString("zh-CN", {
            dateStyle: "short",
            timeStyle: "short",
          })}
        </p>
        {project.synopsis && <p className="project-synopsis">{project.synopsis}</p>}

        {project.variables.length > 0 && (
          <>
            <h2>变量</h2>
            <div className="var-chips">
              {project.variables.map((v) => (
                <span key={v.key} className="var-chip" title={v.description ?? undefined}>
                  {v.key}
                  <em>
                    {v.type}
                    {v.type === "number" ? ` · 初始 ${v.initial}` : ` · ${v.initial}`}
                  </em>
                </span>
              ))}
            </div>
          </>
        )}

        <h2>内容元素</h2>
        <div className="asset-cards">
          <Link className="asset-card" href={`/create/projects/${id}/graph`} data-vt-card>
            <span className="asset-card-title">分支图</span>
            <span className="asset-card-desc">
              {graph
                ? `剧情流画布 · ${nodeCount} 节点 / ${edgeCount} 条边`
                : "剧情流画布 · 尚未创建"}
            </span>
            <span className="asset-card-arrow" aria-hidden>
              →
            </span>
          </Link>
          {/* 后续接入:分镜(scshots)、设定集(codex)、资产等元素卡 */}
        </div>
      </div>
    </main>
  );
}
