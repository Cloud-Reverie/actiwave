"use client";
import { use } from "react";
import Link from "next/link";
import { useCreatorOverview } from "@actiwave/api/react";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkBanner } from "@/components/work-banner";
import { ExportScriptButton, ImportScriptButton } from "@/components/script-io";
export default function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const query = useCreatorOverview(id);
  const data = query.data;
  if (query.isLoading) return <Loading />;
  if (!data)
    return (
      <div className="list-state" role="alert">
        <h1>作品概览暂时无法读取</h1>
        <p>{query.error?.message ?? "作品不存在或无权访问。"}</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => query.refetch()}
        >
          重试
        </button>
      </div>
    );
  const { project: p, stats: s } = data;
  const base = `/create/projects/${id}`;
  return (
    <main className="page overview-page">
      <WorkBanner projectId={id} />
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR STORY, TAKING SHAPE</div>
          <h1>{p.title}</h1>
          <p>{p.synopsis || "每一个故事，都从一个念头开始。"}</p>
        </div>
        <div className="overview-actions">
          <ExportScriptButton projectId={id} title={p.title} />
          <ImportScriptButton mode="overwrite" projectId={id} revision={p.revision} />
          <Link className="btn btn-primary" href={`${base}/play`}>
            ▷ 试玩草稿
          </Link>
        </div>
      </div>
      <ProjectNavigation id={id} active="overview" />
      <div className="overview-layout">
        <section className="panel overview-cover">
          {p.coverUrl ? (
            <img src={p.coverUrl} alt={`${p.title}封面`} />
          ) : (
            <div className="overview-cover-fallback">
              <span>ACTIWAVE ORIGINAL</span>
              <strong>{p.title}</strong>
              <small>让想象，自由生长。</small>
            </div>
          )}
          <div className="overview-cover-info">
            <span className={`proj-pill s-${p.status}`}>
              {
                { draft: "创作中", published: "已发布", offline: "已下线" }[
                  p.status
                ]
              }
            </span>
            <span>
              {
                { private: "仅自己可见", unlisted: "链接可见", public: "公开" }[
                  p.visibility
                ]
              }
            </span>
            <Link href={`${base}/publish`}>编辑封面 →</Link>
          </div>
        </section>
        <section className="panel panel-pad overview-setting">
          <div className="panel-title">
            <h2>故事的起点</h2>
            <Link href={base}>编辑作品设定 →</Link>
          </div>
          <h3>故事设定</h3>
          <p className="preserve-lines">
            {p.premise ||
              "尚未填写故事设定。从时代、世界规则或主角的愿望开始。"}
          </p>
          <h3>视觉风格</h3>
          <p className="preserve-lines">
            {p.stylePrompt || "尚未指定视觉风格。可以在作品结构中补充。"}
          </p>
          <small className="hint">
            最近保存于 {new Date(p.updatedAt).toLocaleString("zh-CN")}
          </small>
        </section>
      </div>
      <div className="overview-metrics">
        {[
          [s.characters, "人物", `${base}/codex?view=library&type=character`],
          [s.scenes, "场景", `${base}/codex?view=library&type=scene`],
          [s.storylines, "剧情线", `${base}/graph`],
          [s.shots, "分镜", `${base}/graph`],
          [s.beats, "拍", `${base}/graph`],
          [s.endings, "结局节点", `${base}/graph`],
        ].map(([n, label, href]) => (
          <Link
            className="panel overview-metric"
            key={label}
            href={String(href)}
          >
            <span>{label}</span>
            <strong>{n}</strong>
            <small>查看 →</small>
          </Link>
        ))}
      </div>
      <div className="overview-sections">
        <section className="panel panel-pad">
          <div className="panel-title">
            <h2>继续构建你的世界</h2>
          </div>
          <div className="module-grid">
            {[
              [
                "01",
                "人物与场景",
                "为故事中的每一次相遇留下轮廓。",
                `${base}/codex?view=library`,
              ],
              [
                "02",
                "剧情分支",
                "让观众的选择，成为故事的一部分。",
                `${base}/graph`,
              ],
              [
                "03",
                "发布作品",
                "确认草稿后，留下一份独立版本。",
                `${base}/publish`,
              ],
            ].map(([n, title, copy, href]) => (
              <Link className="module-entry" key={n} href={href!}>
                <span>{n}</span>
                <h3>{title}</h3>
                <p>{copy}</p>
                <b>进入 →</b>
              </Link>
            ))}
          </div>
        </section>
        <section className="panel panel-pad">
          <div className="panel-title">
            <h2>故事变量</h2>
            <Link href={base}>管理 →</Link>
          </div>
          {p.variables.length ? (
            <div className="variable-tags">
              {p.variables.map((v) => (
                <span
                  key={`${v.entity ?? "global"}:${v.key}`}
                  className="proj-pill"
                >
                  {v.description || v.key}
                </span>
              ))}
            </div>
          ) : (
            <p className="hint">
              还没有设置变量。需要记录信任、线索或不同选择的后果时，可以在作品结构中添加。
            </p>
          )}
          <p className="hint">
            另有 {s.items} 个物品、{s.custom} 个自定义设定。
          </p>
        </section>
      </div>
      <p className="overview-count-note">
        统计来自当前草稿：分镜按作品去重，结局按各剧情线中的结局节点计数。
      </p>
    </main>
  );
}
