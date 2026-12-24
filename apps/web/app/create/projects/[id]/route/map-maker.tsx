"use client";

/** 「AI 画一张」地图(ADR-097):画好先在这里看,点「用这张」才采纳并设为底图 */
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { waitImageUrl } from "../graph/wait-image";

type Job = { state: "asking" } | { state: "running"; prompt: string } | { state: "ready"; assetId: string; url: string; prompt: string } | { state: "failed"; error: string };

export function MapMaker({ projectId, storyline, onUse, onClose }: { projectId: string; storyline: string; onUse: (assetId: string, url: string | null) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const put = (next: Job | null) => alive.current && setJob(next);

  const make = async () => {
    setJob({ state: "asking" });
    try {
      const { assetId, prompt } = await api.creatorGenerateRouteMap(projectId, storyline, note.trim() ? { note: note.trim() } : {});
      put({ state: "running", prompt });
      void qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
      put({ state: "ready", assetId, url: await waitImageUrl(projectId, assetId), prompt });
    } catch (err) {
      put({ state: "failed", error: err instanceof Error ? err.message : "没有画成" });
    }
  };
  const use = async (done: { assetId: string; url: string }) => {
    setSaving(true);
    try {
      const { url } = await api.creatorAdoptAsset(projectId, done.assetId);
      void qc.invalidateQueries({ queryKey: ["creator", "projects", projectId, "asset-files"] });
      onUse(done.assetId, url || done.url);
      onClose();
    } catch (err) {
      put({ state: "failed", error: err instanceof Error ? err.message : "没有存上" });
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const busy = job?.state === "asking" || job?.state === "running";
  return (
    <div className="route-map-maker">
      <label className="route-field">
        想要什么样的地图
        <input maxLength={200} value={note} disabled={busy} placeholder="如：老旧的航海图，北边是冰原" onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="route-hint">按作品画风和路线上的地点来画，约半分钟，走作品的生成额度。</p>
      {busy && (
        <p className="route-hint" role="status">
          正在画…可以先调别的，收起以后到「任务队列」里找。
        </p>
      )}
      {job?.state === "failed" && <p className="form-error">没有画成：{job.error}</p>}
      {job?.state === "ready" && (
        <>
          <img src={job.url} alt="刚画好的地图" />
          <details className="backdrop-prompt">
            <summary>本次提示词</summary>
            <p>{job.prompt}</p>
          </details>
        </>
      )}
      <div className="route-row">
        {job?.state === "ready" && (
          <button type="button" className="graph-btn primary" disabled={saving} onClick={() => void use(job)}>
            用这张
          </button>
        )}
        <button type="button" className={`graph-btn${job?.state === "ready" ? "" : " primary"}`} disabled={busy || saving} onClick={() => void make()}>
          {job?.state === "ready" || job?.state === "failed" ? "再画一张" : busy ? "正在画…" : "开始画"}
        </button>
        <button type="button" className="route-text-btn" onClick={onClose}>
          收起
        </button>
      </div>
    </div>
  );
}
