"use client";
import { CardListView, ListView } from "@/components/list-view";
import {
  api,
  useCreatorDeleteProject,
  useCreatorProjects,
  creatorProjectsQueryRoot,
  useSampleWork,
} from "@actiwave/api/react";
import type { ProjectSummary, ProjectListQuery } from "@actiwave/api";
import { ApiError } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CollectionControls,
  useCollectionPreferences,
} from "@/components/collection-controls";
import { FilterDisclosure } from "@/components/filter-disclosure";
import { Select } from "@/components/select";
import { FirstWork, StartWork } from "@/components/first-work";
import { Modal } from "@/components/modal";
import { ImportScriptButton } from "@/components/script-io";
import { WORK_STATUS_LABELS, WORK_VISIBILITY_LABELS, visibilityText } from "@/lib/work-status";
const VISIBILITY_LABELS = WORK_VISIBILITY_LABELS;
const STATUS_LABELS = WORK_STATUS_LABELS;
export default function MyProjectsPage() {
  const router = useRouter(),
    qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [view, updateView] = useCollectionPreferences("projects");
  const filters: Pick<ProjectListQuery, "q" | "status" | "visibility"> = {
    q: view.filters.q || undefined,
    status: ["draft", "published", "offline"].includes(
      view.filters.status ?? "",
    )
      ? (view.filters.status as ProjectSummary["status"])
      : undefined,
    visibility: ["private", "unlisted", "public"].includes(
      view.filters.visibility ?? "",
    )
      ? (view.filters.visibility as ProjectSummary["visibility"])
      : undefined,
  };
  const query = useCreatorProjects(page, view.pageSize, filters);
  const { data, isLoading, isError } = query;
  const filtered = Boolean(filters.q || filters.status || filters.visibility);
  // 新手(ADR-093):一部作品都没有时换成「用一句话写第一部作品」;只有示例的那一份时,这张卡放在列表上面
  const few = Boolean(data) && !filtered && data!.total <= 1;
  const sample = useSampleWork(few);
  const sampleWork = sample.data?.work ?? null;
  const onlySample = few && data!.total === 1 && Boolean(sampleWork) && data!.items[0]?.remixSource?.projectId === sampleWork!.id;
  const deleteProject = useCreatorDeleteProject();
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [remixBusy, setRemixBusy] = useState<string | null>(null);
  useEffect(() => {
    if (data && page > Math.max(1, Math.ceil(data.total / view.pageSize)))
      setPage(Math.max(1, Math.ceil(data.total / view.pageSize)));
  }, [data, page, view.pageSize]);
  const changeFilter = (patch: Record<string, string>) => {
    setPage(1);
    updateView({ filters: { ...view.filters, ...patch } });
  };
  const remove = async () => {
    if (!deleteTarget) return;
    setActionError(null);
    try {
      await deleteProject.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "删除失败，请重试",
      );
    }
  };
  const toggleRemix = async (p: ProjectSummary) => {
    setActionError(null);
    setRemixBusy(p.id);
    try {
      await api.creatorUpdateProject(p.id, {
        baseRevision: p.revision,
        allowRemix: !p.allowRemix,
      });
      await qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "保存失败，请重试",
      );
    } finally {
      setRemixBusy(null);
    }
  };
  const actions = (p: ProjectSummary) => (
    <div className="proj-card-actions" onClick={(e) => e.stopPropagation()}>
      <Link className="row-action primary" href={`/create/projects/${p.id}/overview`}>
        继续创作
      </Link>
      <Link className="row-action" href={`/create/projects/${p.id}/play`}>
        ▷ 试玩
      </Link>
      <details className="card-more">
        <summary aria-label={`《${p.title}》的更多操作`}>•••</summary>
        <div className="card-more-menu">
          <Link className="row-action" href={`/create/projects/${p.id}/publish`}>
            {p.status === "published" ? "发布新版" : "发布"}
          </Link>
          <button
            type="button"
            className="row-action"
            disabled={remixBusy === p.id}
            onClick={() => toggleRemix(p)}
          >
            {remixBusy === p.id
              ? "保存中…"
              : p.allowRemix
                ? "关闭改编"
                : "开放改编"}
          </button>
          <button
            type="button"
            className="row-action danger"
            disabled={deleteProject.isPending}
            onClick={() => setDeleteTarget(p)}
          >
            删除作品
          </button>
        </div>
      </details>
    </div>
  );
  const shared = {
    title: "我的作品",
    toolbar: (
      <>
        <CollectionControls view={view} onChange={updateView} />
        <ImportScriptButton mode="new" className="btn btn-secondary btn-sm" />
        <Link className="btn btn-primary btn-sm" href="/create/new">
          ＋ 新建作品
        </Link>
      </>
    ),
    lead: onlySample && <StartWork />,
    banner: !onlySample && (
      <div className="projects-filters">
        <p className="hint">每一个选择，都让故事走向新的可能。</p>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            changeFilter({
              q: String(new FormData(e.currentTarget).get("q") ?? "").trim(),
            });
          }}
          key={view.filters.q}
        >
          <input
            name="q"
            defaultValue={view.filters.q ?? ""}
            maxLength={100}
            placeholder="搜索我的作品…"
            aria-label="搜索我的作品"
          />
          <button className="btn btn-secondary btn-sm" type="submit">
            搜索
          </button>
        </form>
        <FilterDisclosure
          activeCount={Number(Boolean(filters.status)) + Number(Boolean(filters.visibility))}
        >
        <Select
          value={view.filters.status ?? ""}
          ariaLabel="作品状态"
          onChange={(v) => changeFilter({ status: v })}
          options={[
            { value: "", label: "全部状态" },
            ...Object.entries(STATUS_LABELS).map(([value, label]) => ({
              value,
              label,
            })),
          ]}
        />
        <Select
          value={view.filters.visibility ?? ""}
          ariaLabel="可见范围"
          onChange={(v) => changeFilter({ visibility: v })}
          options={[
            { value: "", label: "全部可见范围" },
            ...Object.entries(VISIBILITY_LABELS).map(([value, label]) => ({
              value,
              label,
            })),
          ]}
        />
        {filtered && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setPage(1);
              updateView({ filters: {} });
            }}
          >
            清除筛选
          </button>
        )}
        </FilterDisclosure>
        {isError && (
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={() => query.refetch()}
          >
            重试
          </button>
        )}
      </div>
    ),
    loading: isLoading || (few && sample.isLoading),
    error:
      [isError ? "作品列表加载失败" : null, actionError]
        .filter(Boolean)
        .join("；") || null,
    emptyText:
      filtered ? (
        "没有符合条件的作品，试试调整筛选。"
      ) : (
        <>
          还没有作品。<Link href="/create/new">从一个灵感开始 →</Link>
        </>
      ),
    total: data?.total,
    page,
    pageSize: view.pageSize,
    onPageChange: (p: number) => {
      setPage(p);
      document.querySelector(".list-scroll")?.scrollTo({ top: 0 });
    },
    pageSizeOptions: [10, 20, 50],
    onPageSizeChange: (pageSize: number) => {
      setPage(1);
      updateView({ pageSize });
    },
  };
  if (few && data!.total === 0 && !sample.isLoading && !deleteTarget) return <FirstWork sample={sampleWork} />;
  return (
    <>
      {view.mode === "cards" ? (
        <CardListView
          {...shared}
          items={data?.items}
          getItemKey={(p) => p.id}
          cardSize={view.size}
          onCardClick={(p) => router.push(`/create/projects/${p.id}/overview`)}
          renderCard={(p) => (
            <>
              <div className="proj-card-cover-wrap">
                {p.coverUrl ? (
                  <img
                    className="proj-card-cover"
                    src={p.coverUrl}
                    alt={p.title}
                    loading="lazy"
                  />
                ) : (
                  <div className="proj-card-cover fallback">
                    <span>{p.title.slice(0, 2)}</span>
                  </div>
                )}
                {p.remixSource && (
                  <span
                    className="proj-remix-badge"
                    title={`改编自《${p.remixSource.title}》 · @${p.remixSource.authorNickname}`}
                  >
                    <a
                      className="proj-remix-link"
                      href={`/works/${p.remixSource.projectId}/play`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      改编自《{p.remixSource.title}》
                    </a>
                  </span>
                )}
              </div>
              <div className="proj-card-body">
                <h2 className="proj-card-title" title={p.title}>
                  {p.title}
                </h2>
                <p className="proj-card-synopsis">
                  {p.synopsis || "还没有简介，故事正待书写。"}
                </p>
                <p className="proj-card-meta">
                  <span className={`proj-pill s-${p.status}`}>
                    {STATUS_LABELS[p.status]}
                  </span>
                  <span className="proj-pill">
                    {visibilityText(p.status, p.visibility)}
                  </span>
                  {p.allowRemix && <span className="proj-pill">可改编</span>}
                </p>
                <p className="proj-card-time">
                  更新于 {new Date(p.updatedAt).toLocaleDateString("zh-CN")}
                </p>
                {actions(p)}
              </div>
            </>
          )}
        />
      ) : (
        <ListView
          {...shared}
          rows={data?.items}
          getRowKey={(p) => p.id}
          columns={[
            {
              key: "title",
              header: "作品",
              render: (p) => (
                <Link href={`/create/projects/${p.id}/overview`}>
                  {p.title}
                </Link>
              ),
            },
            {
              key: "status",
              header: "状态",
              render: (p) => (
                <span className={`proj-pill s-${p.status}`}>
                  {STATUS_LABELS[p.status]}
                </span>
              ),
            },
            {
              key: "visibility",
              header: "可见范围",
              render: (p) => visibilityText(p.status, p.visibility),
            },
            {
              key: "updated",
              header: "最后修改",
              render: (p) => new Date(p.updatedAt).toLocaleString("zh-CN"),
            },
            { key: "actions", header: "操作", render: actions },
          ]}
        />
      )}
      {deleteTarget && (
        <Modal
          title="删除作品"
          onClose={() => !deleteProject.isPending && setDeleteTarget(null)}
        >
          <p>
            确定删除《{deleteTarget.title}
            》？设定、分支和分镜将一起删除，此操作不可恢复。
          </p>
          {actionError && (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteProject.isPending}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={remove}
              disabled={deleteProject.isPending}
            >
              {deleteProject.isPending ? "删除中…" : "确认删除"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
