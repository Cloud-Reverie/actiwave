"use client";
/**
 * 概览(ADR-094):第一眼是「下一步」,下面是封面和作品设定。
 * 作品结构、生成设置、AI 花费都从「作品设定」这张卡进。
 */
import { use } from "react";
import Link from "next/link";
import { useCreatorOverview, useWorkProgress } from "@actiwave/api/react";
import { IconArrowRight } from "@/components/icons";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkEyebrow } from "@/components/work-eyebrow";
import { NextStepCard } from "./next-step";
import { OverviewActions } from "./overview-actions";
import { GenDefaultsRow } from "./gen-defaults";
import { WorkSpendButton } from "./work-spend";
import { WORK_STATUS_LABELS, visibilityText } from "@/lib/work-status";
export default function ProjectOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const query = useCreatorOverview(id);
  const progress = useWorkProgress(id);
  const data = query.data;
  if (query.isLoading) return <Loading />;
  if (!data)
    return (
      <div className="list-state" role="alert">
        <h1>概览暂时无法读取</h1>
        <p>{query.error?.message ?? "作品不存在或无权访问。"}</p>
        <button type="button" className="btn btn-secondary" onClick={() => query.refetch()}>
          重试
        </button>
      </div>
    );
  const { project: p, stats: s } = data;
  const base = `/create/projects/${id}`;
  return (
    <main className="page overview-page">
      <div className="page-heading">
        <div>
          <WorkEyebrow projectId={id} />
          <h1>概览</h1>
        </div>
        <OverviewActions projectId={id} title={p.title} revision={p.revision} />
      </div>
      <ProjectNavigation id={id} active="overview" />
      {progress.data ? (
        <NextStepCard projectId={id} progress={progress.data} />
      ) : (
        <section className="panel next-step loading" aria-busy={progress.isLoading}>
          {progress.isError ? (
            <p className="hint">
              进度暂时读不到。
              <button type="button" className="row-action" onClick={() => progress.refetch()}>
                重试
              </button>
            </p>
          ) : null}
        </section>
      )}
      <div className="overview-layout">
        <section className="panel overview-cover">
          <div className="overview-cover-art">
            {p.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
              <img src={p.coverUrl} alt="" />
            ) : null}
            <strong>{p.title}</strong>
          </div>
          <div className="overview-cover-info">
            <span className={`proj-pill s-${p.status}`}>{WORK_STATUS_LABELS[p.status]}</span>
            <span>{visibilityText(p.status, p.visibility)}</span>
            <Link className="text-link" href={`${base}/publish`}>
              换封面
            </Link>
          </div>
        </section>
        <section className="panel panel-pad overview-setting">
          <div className="panel-title">
            <h2>作品设定</h2>
            <Link className="text-link" href={base}>
              编辑设定 <IconArrowRight size={13} aria-hidden />
            </Link>
          </div>
          <h3>故事</h3>
          <p className="preserve-lines">{p.premise || "还没写。从时代、世界的规则，或者主角想要什么写起。"}</p>
          <h3>画风</h3>
          <p className="preserve-lines">{p.stylePrompt || "还没定。写几个词就行，比如「冷色调、胶片颗粒」，每张图都会照着画。"}</p>
          <GenDefaultsRow projectId={id} project={p} />
          <div className="overview-counts">
            {(
              [
                [s.characters, "人物", `${base}/codex?type=character`],
                [s.scenes, "场景", `${base}/codex?type=scene`],
                [s.storylines, "剧情线", `${base}/graph`],
                [s.shots, "分镜", `${base}/graph`],
                [s.endings, "结局", `${base}/graph`],
              ] as const
            ).map(([n, label, href]) => (
              <Link key={label} className="overview-count" href={href}>
                <b>{n}</b>
                {label}
              </Link>
            ))}
            <WorkSpendButton projectId={id} />
          </div>
        </section>
      </div>
    </main>
  );
}
