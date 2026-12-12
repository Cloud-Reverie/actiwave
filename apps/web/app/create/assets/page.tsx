"use client";

import Link from "next/link";
import { useState } from "react";
import { LIBRARY_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { CardListView } from "@/components/list-view";
import {
  CollectionControls,
  useCollectionPreferences,
} from "@/components/collection-controls";
import { AssetLibraryContents } from "./asset-library-contents";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { ApiError } from "@actiwave/api/client";
import {
  api,
  useCreatorProject,
  useCreatorAssetDelete,
  useCreatorAssetFolderCreate,
  useCreatorAssetFolderDelete,
  useCreatorAssetLibrary,
  useCreatorProjects,
} from "@actiwave/api/react";
import type { AssetFile, AssetFolder, ProjectSummary } from "@actiwave/api";
import { AssetVariantPicker } from "@/components/asset-variant-picker";
import { EN, langName, useLocalization, useRefreshLocalization } from "@/lib/localization";

/** 与服务端 AI_FOLDER_NAME 对应:顶层保留名,breadcrumb[1] 命中即视为 AI 子树(只读) */
const AI_ROOT = "AI";

/**
 * 创作端 · 资产库(ADR-025):两层视图——顶层=作品卡(项目=根目录,不可操作;
 * 复用 CardListView 封面卡片);进入后=目录树浏览(面包屑/新建目录/上传图片;AI 子树只读,采纳的生成图自动归类)。
 */
export default function AssetLibraryPage() {
  const [project, setProject] = useState<ProjectSummary | null>(null);
  return project ? (
    <div className="list-view">
      <LibraryBrowser project={project} onExit={() => setProject(null)} />
    </div>
  ) : (
    <ProjectPicker onPick={setProject} />
  );
}

/** 顶层:作品卡片(项目根目录选择;暂不支持对根目录本身的操作) */
function ProjectPicker({ onPick }: { onPick: (p: ProjectSummary) => void }) {
  const [page, setPage] = useState(1);
  const [view, updateView] = useCollectionPreferences("asset-projects");
  const { data, isLoading, error } = useCreatorProjects(page, view.pageSize);
  return (
    <CardListView
      title="资产库"
      toolbar={
        <CollectionControls
          view={view}
          onChange={updateView}
          allowList={false}
        />
      }
      error={error?.message}
      total={data?.total}
      page={page}
      pageSize={view.pageSize}
      onPageChange={setPage}
      onPageSizeChange={(pageSize) => {
        setPage(1);
        updateView({ pageSize });
      }}
      banner={
        <p className="admin-page-hint">
          素材按作品分开存放。点一部作品，进去管理它的图片、视频和音频；AI
          生成的图在「任务队列」里采纳后，会自动归到作品的 AI 目录。
        </p>
      }
      renderCard={(p) => (
        <>
          <div className="proj-card-cover-wrap">
            {p.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- 本地存储/CDN 直出,非 next/image 托管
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
          </div>
          <div className="proj-card-body">
            <h4 className="proj-card-title">{p.title}</h4>
            <p className="proj-card-synopsis">{p.synopsis || "暂无简介"}</p>
            <p className="proj-card-meta asset-card-counts">
              {p.assetCounts ? (
                <>
                  <span>图片 {p.assetCounts.image}</span>
                  <span>视频 {p.assetCounts.video}</span>
                  <span>音频 {p.assetCounts.audio}</span>
                </>
              ) : null}
            </p>
            <div className="proj-card-actions">
              <span className="row-action primary">管理素材 →</span>
            </div>
          </div>
        </>
      )}
      items={data?.items}
      getItemKey={(p) => p.id}
      cardSize={view.size}
      loading={isLoading}
      onCardClick={onPick}
      emptyText={
        <>
          还没有作品；
          <Link href="/create/projects">先去创建一个</Link>
          ，再回来管理它的素材。
        </>
      }
    />
  );
}

/** 项目内:目录内容浏览 */
function LibraryBrowser({
  project,
  onExit,
}: {
  project: ProjectSummary;
  onExit: () => void;
}) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // 应用内弹窗(不用 window.prompt/confirm:内嵌 webview 不支持原生对话框,且确认文案要带上下文)
  const [folderCreating, setFolderCreating] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: "file" | "folder";
    name: string;
    path: string;
    assetId?: string;
    folderId?: string;
  } | null>(null);

  const {
    data,
    isLoading,
    error: loadError,
    refetch,
  } = useCreatorAssetLibrary(project.id, folderId);
  const createFolder = useCreatorAssetFolderCreate();
  const deleteFolder = useCreatorAssetFolderDelete();
  const uploader = useAssetUploader({
    projectId: project.id,
    folderId: folderId ?? undefined,
    accept: LIBRARY_ACCEPT,
  });
  const deleteAsset = useCreatorAssetDelete();
  const variants = useLanguageVariants(project.id);

  const bc = data?.breadcrumb ?? [];
  // AI 子树判定:面包屑第 2 项(顶层目录)名为 AI 即系统目录(顶层保留名,用户建不出同名目录)
  const inAi = bc.length > 1 && bc[1]?.name === AI_ROOT;

  const run = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "操作失败，请重试");
    }
  };

  const submitCreateFolder = () => {
    const name = folderName.trim();
    if (!name) return;
    void run(async () => {
      await createFolder.mutateAsync({
        id: project.id,
        name,
        parentId: folderId ?? undefined,
      });
      setFolderCreating(false);
      setFolderName("");
    });
  };

  const submitDelete = () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    void run(async () => {
      if (target.kind === "folder")
        await deleteFolder.mutateAsync({
          id: project.id,
          folderId: target.folderId!,
        });
      else
        await deleteAsset.mutateAsync({
          id: project.id,
          assetId: target.assetId!,
        });
      setConfirmDelete(null);
    });
  };

  return (
    <>
      {variants.picker}
      <AssetLibraryContents
        title={project.title}
        files={data?.files ?? []}
        folders={data?.folders ?? []}
        breadcrumb={bc}
        loading={isLoading}
        error={
          actionError ||
          uploader.error ||
          loadError?.message ||
          (data?.files.some((f) => !f.url) ? "部分文件暂时无法预览" : "")
        }
        inAi={inAi}
        onExit={onExit}
        onFolder={setFolderId}
        onRetry={() => void refetch()}
        fileExtra={variants.action}
        onDeleteFile={(f) =>
          setConfirmDelete({
            kind: "file",
            name: f.name,
            path: f.path,
            assetId: f.assetId,
          })
        }
        onDeleteFolder={(f) =>
          setConfirmDelete({
            kind: "folder",
            name: f.name,
            path: f.name,
            folderId: f.id,
          })
        }
        actions={
          <div className="admin-toolbar">
            {!inAi && (
              <>
                <button
                  type="button"
                  className="button-link"
                  onClick={() => setFolderCreating(true)}
                  disabled={createFolder.isPending}
                >
                  新建目录
                </button>
                {uploader.button("上传图片/视频")}
              </>
            )}
            {inAi && <span className="asset-ai-badge">AI 生成 · 只读</span>}
          </div>
        }
      />

      {/* 新建目录与删除确认(应用内 Modal;内嵌 webview 不支持原生 prompt/confirm) */}
      {folderCreating && (
        <Modal title="新建目录" onClose={() => setFolderCreating(false)}>
          <div className="slot-confirm">
            <input
              value={folderName}
              maxLength={40}
              autoFocus
              placeholder={folderId ? "子目录名" : "目录名（顶层不可用 AI）"}
              onChange={(e) => setFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitCreateFolder();
              }}
            />
            {actionError && <p className="form-error">{actionError}</p>}
            <div className="slot-confirm-actions">
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setFolderCreating(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="graph-btn primary"
                disabled={!folderName.trim() || createFolder.isPending}
                onClick={submitCreateFolder}
              >
                {createFolder.isPending ? "创建中…" : "创建"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {confirmDelete && (
        <Modal
          title={confirmDelete.kind === "folder" ? "删除目录" : "删除文件"}
          onClose={() => setConfirmDelete(null)}
        >
          <div className="slot-confirm">
            <p>
              确定删除
              {confirmDelete.kind === "folder"
                ? `空目录「${confirmDelete.name}」？（非空目录会被拒绝）`
                : `「${confirmDelete.path}」？`}
              {confirmDelete.kind === "file" && (
                <span className="hint">
                  被实体卡槽位引用时会删除失败并提示引用位置。
                </span>
              )}
            </p>
            {actionError && <p className="form-error">{actionError}</p>}
            <div className="slot-confirm-actions">
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setConfirmDelete(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="graph-btn danger"
                disabled={deleteAsset.isPending || deleteFolder.isPending}
                onClick={submitDelete}
              >
                删除
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/**
 * 资产库里的「英文版」(ADR-074):作品加了英文时,每个图片、视频、音频多一个按钮,挂上它在英文下换成的版本
 * (从本作资产里选或当场上传)。同翻译页「素材」一节,挂在资产上,作品里所有用到它的地方一起换。
 */
function useLanguageVariants(projectId: string) {
  const { data: detail } = useCreatorProject(projectId);
  const hasEn = Boolean(detail?.languages?.targets.some((t) => t.lang === EN));
  const { data: view } = useLocalization(projectId, EN, hasEn);
  const refresh = useRefreshLocalization(projectId, EN);
  const [picking, setPicking] = useState<AssetFile | null>(null);
  const label = `${langName(EN)}版`;
  const variantOf = new Map((view?.media ?? []).map((m) => [m.assetId, m]));
  const isVariant = new Set((view?.media ?? []).map((m) => m.variantAssetId));
  const action = (f: AssetFile) => {
    if (!hasEn || !view || f.kind === "other") return null;
    if (isVariant.has(f.assetId)) return <span className="proj-pill">是别的素材的{label}</span>;
    const has = variantOf.has(f.assetId);
    return (
      <button type="button" className="row-action" onClick={() => setPicking(f)}>
        {has ? `${label} ✓` : `挂${label}`}
      </button>
    );
  };
  const picker =
    picking && picking.kind !== "other" ? (
      <AssetVariantPicker
        projectId={projectId}
        kind={picking.kind}
        assetId={picking.assetId}
        assetName={picking.name}
        current={variantOf.get(picking.assetId)?.variantAssetId ?? null}
        speech={variantOf.get(picking.assetId)?.speech ?? false}
        langLabel={label}
        onPick={async (variant, speech) => {
          await api.creatorSaveLocalizations(projectId, EN, { entries: [{ key: `asset/${picking.assetId}`, value: variant, speech }] });
          await refresh();
        }}
        onClose={() => setPicking(null)}
      />
    ) : null;
  return { action, picker };
}
