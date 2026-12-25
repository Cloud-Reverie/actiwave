"use client";
import { useState, type ReactNode } from "react";
import type { AssetFile, AssetFolder } from "@actiwave/api";
import { ContentCard } from "@/components/content-card";
import { ListShell } from "@/components/list-view";
import {
  CollectionControls,
  useCollectionPreferences,
} from "@/components/collection-controls";

const KIND_LABEL: Record<string, string> = { image: "图片", video: "视频", audio: "音频" };

export function AssetLibraryContents({
  title,
  files,
  folders,
  breadcrumb,
  loading,
  error,
  inAi,
  onExit,
  onFolder,
  onDeleteFile,
  onDeleteFolder,
  actions,
  onRetry,
  fileExtra,
}: {
  title: string;
  files: AssetFile[];
  folders: AssetFolder[];
  breadcrumb: { id: string | null; name: string }[];
  loading: boolean;
  error?: string | null;
  inAi: boolean;
  onExit: () => void;
  onFolder: (id: string | null) => void;
  onDeleteFile: (file: AssetFile) => void;
  onDeleteFolder: (folder: AssetFolder) => void;
  actions: ReactNode;
  onRetry: () => void;
  /** 每个文件多出的操作(作品加了别的语言时的「英文版」,ADR-074) */
  fileExtra?: (file: AssetFile) => ReactNode;
}) {
  const [view, update] = useCollectionPreferences("assets");
  const [q, setQ] = useState("");
  const filtered = files.filter((f) =>
    f.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()),
  );
  const fileActions = (f: AssetFile) => (
    <div className="proj-card-actions">
      {fileExtra?.(f)}
      {f.url && (
        <a className="row-action" href={f.url} target="_blank" rel="noreferrer">
          查看原文件 ↗
        </a>
      )}
      {f.source === "upload" && !inAi && (
        <button
          className="row-action danger"
          type="button"
          onClick={() => onDeleteFile(f)}
        >
          删除
        </button>
      )}
    </div>
  );
  return (
    <ListShell
      title={`${title} · 资产库`}
      toolbar={
        <>
          <CollectionControls view={view} onChange={update} />
          {actions}
        </>
      }
      banner={
        <div className="asset-collection-toolbar">
          <nav className="asset-crumb" aria-label="目录路径">
            <button type="button" className="asset-crumb-item" onClick={onExit}>
              ← 切换作品
            </button>
            {breadcrumb.map((c, i) => (
              <span key={c.id ?? "root"} className="asset-crumb-seg">
                <span className="asset-crumb-sep">/</span>
                <button
                  type="button"
                  className="asset-crumb-item"
                  disabled={i === breadcrumb.length - 1}
                  onClick={() => {
                    setQ("");
                    onFolder(c.id);
                  }}
                >
                  {c.name}
                </button>
              </span>
            ))}
          </nav>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索当前目录…"
            aria-label="搜索当前目录文件"
          />
          {error && (
            <button className="row-action" type="button" onClick={onRetry}>
              重试
            </button>
          )}
        </div>
      }
      error={error}
      loading={loading}
      isEmpty={!folders.length && !filtered.length}
      emptyText={
        q
          ? "当前目录没有匹配文件。"
          : inAi
            ? "AI 出好的图和视频会自动归到这里。"
            : "目录还是空的。上传图片，或新建目录整理素材。"
      }
      pager={
        <div className="list-pager">
          <span className="hint">
            当前目录 {folders.length} 个文件夹 · {filtered.length} /{" "}
            {files.length} 个文件
          </span>
          <span className="hint">
            {inAi ? "系统目录只读" : "被引用的文件会受到删除保护"}
          </span>
        </div>
      }
    >
      {folders.length > 0 && (
        <div className="asset-folder-strip">
          {folders.map((f) => (
            <div className="asset-folder-entry" key={f.id}>
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  onFolder(f.id);
                }}
              >
                <span aria-hidden>▰</span>
                <strong>{f.name}</strong>
                {f.kind === "system" && <small>AI</small>}
              </button>
              {f.kind === "user" && !inAi && (
                <button
                  type="button"
                  className="row-action danger"
                  onClick={() => onDeleteFolder(f)}
                >
                  删除
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {view.mode === "cards" ? (
        <div className={`card-grid size-${view.size}`}>
          {filtered.map((f) => (
            <ContentCard
              key={`${f.assetId}:${f.variant ?? ""}`}
              className="asset-content-card"
            >
              <div className="proj-card-cover-wrap">
                {f.kind === "audio" && f.url ? (
                  <div className="proj-card-cover fallback asset-audio-cover">
                    <span aria-hidden>♪</span>
                    <audio src={f.url} controls preload="none" />
                  </div>
                ) : f.kind === "video" && f.url ? (
                  <video
                    className="proj-card-cover"
                    src={f.url}
                    controls
                    muted
                    playsInline
                    preload="metadata"
                  />
                ) : f.url ? (
                  <img
                    className="proj-card-cover"
                    src={f.url}
                    alt={f.name}
                    loading="lazy"
                  />
                ) : (
                  <div className="proj-card-cover fallback">
                    <span>暂无预览</span>
                  </div>
                )}
              </div>
              <div className="proj-card-body">
                <h2 className="proj-card-title" title={f.name}>
                  {f.name}
                </h2>
                <p className="proj-card-synopsis" title={f.path}>
                  {f.path}
                </p>
                <p className="proj-card-meta">
                  <span className="proj-pill">
                    {KIND_LABEL[f.kind] ?? "其他"}
                  </span>
                  <span>{f.source === "upload" ? "手动上传" : "AI 生成"}</span>
                </p>
                {fileActions(f)}
              </div>
            </ContentCard>
          ))}
        </div>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>文件</th>
              <th>类型</th>
              <th>来源</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((f) => (
              <tr key={`${f.assetId}:${f.variant ?? ""}`}>
                <td>
                  {f.name}
                  <small className="asset-table-path">{f.path}</small>
                </td>
                <td>{KIND_LABEL[f.kind] ?? "其他"}</td>
                <td>{f.source === "upload" ? "上传" : "AI 生成"}</td>
                <td>{fileActions(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </ListShell>
  );
}
