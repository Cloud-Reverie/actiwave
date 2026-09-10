"use client";

import { CardListView, type CardSize } from "@/components/list-view";
import { api, useCreatorCreateProject, useCreatorDeleteProject, useCreatorProjects } from "@actiwave/api/react";
import type { ProjectSummary } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { creatorProjectsQueryRoot } from "@actiwave/api/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PublishModal } from "./[id]/publish-modal";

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
const PAGE_SIZE_OPTIONS = [10, 20, 50];

/** 视图偏好(卡片规格/每页条数)本地记忆:版本化键名 + try/catch 静默降级(同 codex 画布位置缓存模式) */
const VIEW_PREF_KEY = "actiwave.projects-view:v1";
type ViewPref = { size: CardSize; pageSize: number };

function loadViewPref(): ViewPref | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(VIEW_PREF_KEY) ?? "null") as ViewPref | null;
    if (!raw) return null;
    const size: CardSize = raw.size === "lg" || raw.size === "sm" ? raw.size : "md";
    const pageSize = PAGE_SIZE_OPTIONS.includes(raw.pageSize) ? raw.pageSize : 20;
    return { size, pageSize };
  } catch {
    return null;
  }
}

function saveViewPref(pref: ViewPref): void {
  try {
    window.localStorage.setItem(VIEW_PREF_KEY, JSON.stringify(pref));
  } catch {
    // 视图态缓存,静默放弃
  }
}

/** 创作端 · 我的作品:卡片列表(封面/状态角标;规格与每页条数本地记忆;新建 + 试玩 + 发布 + 开放改编 + 删除)
 *  发布弹窗(画布页迁出,2026-09-11)在此统一承载:PublishModal project 缺省自拉 detail。 */
export default function MyProjectsPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  // 视图偏好合一 state(函数式更新,避免连续操作时闭包旧值覆盖偏好)
  const [view, setView] = useState<ViewPref>({ size: "md", pageSize: 20 });
  // 挂载后读偏好(避免 SSR 水合错位)
  useEffect(() => {
    const pref = loadViewPref();
    if (pref) setView(pref);
  }, []);

  const { data, isLoading, isError } = useCreatorProjects(page, view.pageSize);
  const createProject = useCreatorCreateProject();
  const deleteProject = useCreatorDeleteProject();
  const [actionError, setActionError] = useState<string | null>(null);
  const [publishTarget, setPublishTarget] = useState<ProjectSummary | null>(null); // 「发布」弹窗目标(传 id,project 自拉)
  const [remixBusy, setRemixBusy] = useState<string | null>(null); // 正在切换开放改编的项目 id

  const updateView = (patch: Partial<ViewPref>) =>
    setView((v) => {
      const next = { ...v, ...patch };
      saveViewPref(next);
      return next;
    });
  const changeSize = (size: CardSize) => updateView({ size });
  const changePageSize = (pageSize: number) => {
    setPage(1); // 条数变化回到第 1 页
    updateView({ pageSize });
  };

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

  /** 开放改编开关(点击即 PATCH;成功刷新列表 pill) */
  const toggleRemix = async (p: ProjectSummary) => {
    setActionError(null);
    setRemixBusy(p.id);
    try {
      await api.creatorUpdateProject(p.id, { allowRemix: !p.allowRemix });
      await qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "保存失败,请重试");
    } finally {
      setRemixBusy(null);
    }
  };

  const error = [isError ? "作品列表加载失败,请刷新重试" : null, actionError].filter(Boolean).join("; ");

  return (
    <>
      <CardListView
      title="我的作品"
      toolbar={
        <>
          <div className="card-size-switch" role="group" aria-label="卡片规格">
            {(["lg", "md", "sm"] as const).map((s) => (
              <button
                key={s}
                type="button"
                className={view.size === s ? "active" : undefined}
                title={s === "lg" ? "大卡片" : s === "md" ? "中卡片" : "小卡片"}
                onClick={() => changeSize(s)}
              >
                {s === "lg" ? "大" : s === "md" ? "中" : "小"}
              </button>
            ))}
          </div>
          <button type="button" className="button-link" onClick={create} disabled={createProject.isPending}>
            {createProject.isPending ? "创建中…" : "新建作品"}
          </button>
        </>
      }
      renderCard={(p) => (
        <>
          <div className="proj-card-cover-wrap">
            {p.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- 本地存储/CDN 直出,非 next/image 托管
              <img className="proj-card-cover" src={p.coverUrl} alt={p.title} loading="lazy" />
            ) : (
              <div className="proj-card-cover fallback">
                <span>{p.title.slice(0, 2)}</span>
              </div>
            )}
            {p.remixSource ? (
              <span
                className="proj-remix-badge"
                title={`改编自《${p.remixSource.title}》—— @${p.remixSource.authorNickname}`}
              >
                改编自
                <a href={`/works/${p.remixSource.projectId}/play`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                  《{p.remixSource.title}》
                </a>
                <a
                  href={`/creator/${p.remixSource.authorId ?? p.remixSource.projectId}?name=${encodeURIComponent(p.remixSource.authorNickname)}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  @{p.remixSource.authorNickname}
                </a>
              </span>
            ) : null}
          </div>
          <div className="proj-card-body">
            <h4 className="proj-card-title">{p.title}</h4>
            <p className="proj-card-synopsis">{p.synopsis || "暂无简介"}</p>
            <p className="proj-card-meta">
              <span className={`proj-pill s-${p.status}`}>{STATUS_LABELS[p.status]}</span>
              <span className="proj-pill dim">{VISIBILITY_LABELS[p.visibility]}</span>
              {p.allowRemix ? <span className="proj-pill remix-on">开放改编</span> : null}
              <time>{new Date(p.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</time>
            </p>
            <div className="proj-card-actions" onClick={(e) => e.stopPropagation()}>
              <Link className="row-action" href={`/create/projects/${p.id}/play`} title="试玩当前草稿(实时读库)">
                ▶ 试玩
              </Link>
              <button
                type="button"
                className="row-action"
                onClick={() => setPublishTarget(p)}
                title={p.status === "published" ? "发布新版本(快照)" : "发布(校验+快照+可见性/封面)"}
              >
                {p.status === "published" ? "发布新版" : "发布"}
              </button>
              <button
                type="button"
                className={`row-action${p.allowRemix ? " remix-on" : ""}`}
                disabled={remixBusy === p.id}
                onClick={() => toggleRemix(p)}
                title="开放改编:开=消费端作品卡出现「我要改编」,他人可复制本作品"
              >
                {remixBusy === p.id ? "…" : p.allowRemix ? "改编:开" : "开放改编"}
              </button>
              <button
                type="button"
                className="row-action danger"
                disabled={deleteProject.isPending}
                onClick={() => remove(p)}
              >
                删除
              </button>
            </div>
          </div>
        </>
      )}
      items={data?.items}
      getItemKey={(p) => p.id}
      cardSize={view.size}
      loading={isLoading}
      onCardClick={(p) => router.push(`/create/projects/${p.id}`)}
      error={error || null}
      emptyText="还没有作品,点右上角「新建作品」开始创作。"
      total={data?.total}
      page={page}
      pageSize={view.pageSize}
      onPageChange={setPage}
      pageSizeOptions={PAGE_SIZE_OPTIONS}
      onPageSizeChange={changePageSize}
    />
      {/* 发布弹窗(画布页迁出):列表页承载,project 缺省由弹窗自拉 detail */}
      <PublishModal
        open={Boolean(publishTarget)}
        onClose={() => setPublishTarget(null)}
        id={publishTarget?.id ?? ""}
      />
    </>
  );
}