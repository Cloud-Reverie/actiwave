"use client";
/**
 * 发布弹窗(ADR-028):changelog + 可见性 + 封面选择(项目图片资产) + 发布/下线。
 * 发布 = 校验(不过 400 展示 issues 文案)→ 版本快照 → status=published;重复发布出新版。
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, usePublishProject, useOfflineProject } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";
import { Modal } from "@/components/modal";

const VISIBILITY_LABELS: Record<ProjectDetail["visibility"], string> = {
  private: "私有(仅作者)",
  unlisted: "链接可见(直链可玩,不进列表)",
  public: "公开(进消费端首页)",
};

export function PublishModal({
  open,
  onClose,
  id,
  project,
}: {
  open: boolean;
  onClose: () => void;
  id: string;
  project: ProjectDetail;
}) {
  const publish = usePublishProject(id);
  const offline = useOfflineProject(id);
  const [changelog, setChangelog] = useState("");
  const [visibility, setVisibility] = useState(project.visibility);
  const [coverAssetId, setCoverAssetId] = useState<string | null>(project.coverAssetId);
  const [metaMsg, setMetaMsg] = useState<string | null>(null);

  const { data: files } = useQuery({
    queryKey: ["creator", "projects", id, "cover-assets"],
    queryFn: () => api.creatorAssetFiles(id),
    enabled: open,
  });
  const images = (files?.files ?? []).filter((f) => f.kind === "image" && f.url);

  const patchProject = async (patch: { visibility?: typeof visibility; coverAssetId?: string | null }) => {
    try {
      await api.creatorUpdateProject(id, patch);
      setMetaMsg("已保存");
    } catch (err) {
      setMetaMsg((err as Error).message || "保存失败");
    }
  };

  if (!open) return null;
  return (
    <Modal title="发布作品" onClose={onClose} width={520}>
      <div className="graph-panel">
        <label className="graph-panel-hint">可见性</label>
        <select
          className="graph-panel-textarea"
          style={{ height: 38 }}
          value={visibility}
          onChange={(e) => {
            const next = e.target.value as typeof visibility;
            setVisibility(next);
            void patchProject({ visibility: next });
          }}
        >
          {Object.entries(VISIBILITY_LABELS).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>

        <label className="graph-panel-hint" style={{ marginTop: 14 }}>
          封面(从项目图片资产选;未选时播放器用首个场景图或渐变底)
        </label>
        <div className="cover-grid">
          <button
            type="button"
            className={`cover-cell${coverAssetId === null ? " selected" : ""}`}
            onClick={() => {
              setCoverAssetId(null);
              void patchProject({ coverAssetId: null });
            }}
          >
            无封面
          </button>
          {images.map((f) => (
            <button
              type="button"
              key={`${f.assetId}:${f.variant ?? ""}`}
              className={`cover-cell${coverAssetId === f.assetId ? " selected" : ""}`}
              title={f.path}
              onClick={() => {
                setCoverAssetId(f.assetId);
                void patchProject({ coverAssetId: f.assetId });
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.url ?? ""} alt={f.name} />
            </button>
          ))}
        </div>

        <label className="graph-panel-hint" style={{ marginTop: 14 }}>
          版本说明(changelog,可空)
        </label>
        <input
          className="graph-panel-textarea"
          style={{ height: 38 }}
          value={changelog}
          maxLength={2000}
          placeholder="如:第二幕视角线补完"
          onChange={(e) => setChangelog(e.target.value)}
        />

        {publish.error ? <p className="form-error">{(publish.error as Error).message}</p> : null}
        {publish.isSuccess ? (
          <p className="graph-panel-hint" style={{ color: "var(--ok, #34d399)" }}>
            已发布 v{publish.data.version};玩家存档按版本隔离,重开会开新档。
          </p>
        ) : null}
        {metaMsg ? <p className="graph-panel-hint">{metaMsg}</p> : null}

        <div className="graph-panel-actions" style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="graph-btn primary"
            disabled={publish.isPending}
            onClick={() => publish.mutate(changelog.trim() || undefined)}
          >
            {project.status === "published" ? "发布新版本" : "发布"}
          </button>
          {project.status === "published" ? (
            <button
              type="button"
              className="graph-btn danger"
              disabled={offline.isPending}
              onClick={() => offline.mutate(undefined, { onSuccess: () => setMetaMsg("已下线(版本保留)") })}
            >
              下线
            </button>
          ) : null}
        </div>
        <p className="graph-panel-hint" style={{ marginTop: 10 }}>
          发布即快照:此后编辑不影响已发布版本;再次发布生成新版本。
        </p>
      </div>
    </Modal>
  );
}
