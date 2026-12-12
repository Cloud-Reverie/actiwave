"use client";

/**
 * 剧情线画卷背景(ADR-063 C9):剧情回廊的底图,横版必有、竖版可选。
 * 可以生成(按作品画风、本线各幕简介与出现的地点拼提示词,横版 2048×576、竖版 576×2048),也可以从素材库选。
 * 生成好的先在这里预览,作者点「用这张」才采纳并设为背景;不满意可以带着补充描述重新生成。
 * 横竖两格(BackdropSlots)与章节画卷背景(ADR-064 E7)共用:剧情线设了立即保存,章节的随「保存章节」写入。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BACKDROP_SIZE, type BackdropOrientation, type StorylineBackdrop } from "@actiwave/dsl";
import type { BackdropGenerateResult, StorylineBackdropView } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { useStorylineBackdrop } from "@actiwave/api/react";
import { AssetPickerOverlay } from "../codex/asset-picker";

interface Job {
  assetId: string;
  prompt: string;
  state: "running" | "ready" | "failed";
  url?: string;
  error?: string;
}

const LABEL: Record<BackdropOrientation, string> = { landscape: "横版", portrait: "竖版" };

/** 等图片任务完成:就绪返回地址,失败或超时抛错 */
async function waitImageUrl(projectId: string, assetId: string, timeoutMs = 180_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await api.creatorGetAsset(projectId, assetId);
    if (st.status === "ready" && st.url) return st.url;
    if (st.status === "failed") throw new Error(typeof st.meta?.error === "string" ? st.meta.error : "生成失败");
  }
  throw new Error("生成超时，可稍后在任务队列查看");
}

export function StorylineBackdropPanel({
  projectId,
  slug,
  lineTitle,
  backdrop,
}: {
  projectId: string;
  slug: string;
  lineTitle: string;
  backdrop: StorylineBackdropView | null;
}) {
  const save = useStorylineBackdrop(projectId);
  return (
    <BackdropSlots
      projectId={projectId}
      backdrop={backdrop}
      busy={save.isPending}
      onApply={(next) => save.mutateAsync({ slug, backdrop: next })}
      onGenerate={(input) => api.creatorGenerateBackdrop(projectId, slug, input)}
      intro={<>剧情回廊的底图：玩家在回廊里看「{lineTitle}」时铺在最底层，节点画在上面。没设时用主题纹样包的全景，再没有就把封面虚化。</>}
      footer="生成按作品画风、本线各幕简介与出现的地点拼提示词，约半分钟一张，走作品的生成额度；设好后在试玩的剧情回廊里看效果，发布后玩家才看到。"
      emptyLandscape="还没有画卷背景。"
      emptyPortrait="没有竖版：手机竖屏先用纹样包的竖版，再没有就把横版裁切铺满。"
    />
  );
}

/** 横竖两格:当前图、生成的候选、从素材库选与移除。onApply 收到整套新背景(null = 清除) */
export function BackdropSlots({
  projectId,
  backdrop,
  busy,
  onApply,
  onGenerate,
  intro,
  footer,
  emptyLandscape,
  emptyPortrait,
}: {
  projectId: string;
  backdrop: StorylineBackdropView | null;
  busy: boolean;
  onApply: (next: StorylineBackdrop | null) => Promise<unknown> | void;
  onGenerate: (input: { orientation: BackdropOrientation; note?: string }) => Promise<BackdropGenerateResult>;
  intro: ReactNode;
  footer: ReactNode;
  emptyLandscape: string;
  emptyPortrait: string;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [jobs, setJobs] = useState<Partial<Record<BackdropOrientation, Job>>>({});
  const [picking, setPicking] = useState<BackdropOrientation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  // 开发模式 StrictMode 会挂载、卸载、再挂载一次:挂载时要置回 true,否则异步结果全被丢掉(P-105)
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const patchJob = (o: BackdropOrientation, patch: Partial<Job> | null) =>
    setJobs((j) => {
      const next = { ...j };
      if (patch === null) delete next[o];
      else next[o] = { ...next[o]!, ...patch };
      return next;
    });

  /** 设或去掉一张:去掉横版等于清除整个背景(竖版不能单独存在) */
  const apply = async (o: BackdropOrientation, assetId: string | null) => {
    setError(null);
    let next: StorylineBackdrop | null;
    if (o === "landscape") next = assetId ? { landscape: { assetId }, ...(backdrop?.portrait ? { portrait: { assetId: backdrop.portrait.assetId } } : {}) } : null;
    else if (backdrop) next = { landscape: { assetId: backdrop.landscape.assetId }, ...(assetId ? { portrait: { assetId } } : {}) };
    else return;
    try {
      await onApply(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  };

  const generate = async (o: BackdropOrientation) => {
    setError(null);
    try {
      const res = await onGenerate({ orientation: o, ...(note.trim() ? { note: note.trim() } : {}) });
      setJobs((j) => ({ ...j, [o]: { assetId: res.assetId, prompt: res.prompt, state: "running" } }));
      void qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
      const url = await waitImageUrl(projectId, res.assetId);
      if (alive.current) patchJob(o, { state: "ready", url });
    } catch (err) {
      if (!alive.current) return;
      const message = err instanceof Error ? err.message : "生成失败";
      setJobs((j) => (j[o] ? { ...j, [o]: { ...j[o]!, state: "failed", error: message } } : j));
      if (!jobs[o]) setError(message);
    }
  };

  const adopt = async (o: BackdropOrientation, job: Job) => {
    setError(null);
    try {
      await api.creatorAdoptAsset(projectId, job.assetId);
      await apply(o, job.assetId);
      patchJob(o, null);
      void qc.invalidateQueries({ queryKey: ["creator", "projects", projectId, "asset-files"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "采纳失败");
    }
  };

  return (
    <div className="backdrop-panel">
      <p className="graph-panel-hint">{intro}</p>
      <label className="graph-panel-field">
        补充描述（可选，生成时拼进提示词）
        <input maxLength={200} placeholder="如：雪夜、黄昏的港口、只画远山和水面" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {(["landscape", "portrait"] as const).map((o) => {
        const current = backdrop?.[o];
        const job = jobs[o];
        const size = BACKDROP_SIZE[o];
        const needsLandscape = o === "portrait" && !backdrop;
        return (
          <section key={o} className="backdrop-slot" aria-label={`画卷背景${LABEL[o]}`}>
            <div className="backdrop-slot-head">
              <strong>{LABEL[o]}</strong>
              <span className="graph-panel-hint dim">
                {size.width}×{size.height}
                {o === "portrait" ? " · 可选，手机竖屏用" : ""}
              </span>
            </div>
            {current ? (
              current.url ? (
                <img className={`backdrop-preview ${o}`} src={current.url} alt={`当前${LABEL[o]}画卷背景`} />
              ) : (
                <p className="graph-panel-hint">图片不可用（可能已被删除），换一张或移除。</p>
              )
            ) : (
              <p className="graph-panel-hint">
                {o === "landscape" ? emptyLandscape : emptyPortrait}
              </p>
            )}
            {job && (
              <div className="backdrop-candidate">
                {job.state === "running" ? (
                  <p className="graph-panel-hint">生成中…约半分钟，可以先做别的，关掉面板后可在任务队列里找到。</p>
                ) : job.state === "failed" ? (
                  <p className="form-error">生成失败：{job.error}</p>
                ) : (
                  <>
                    <img className={`backdrop-preview ${o}`} src={job.url} alt={`新生成的${LABEL[o]}`} />
                    <div className="graph-panel-actions">
                      <button type="button" className="graph-btn primary" disabled={busy} onClick={() => void adopt(o, job)}>
                        用这张
                      </button>
                      <button type="button" className="graph-btn ghost" onClick={() => patchJob(o, null)}>
                        不用
                      </button>
                    </div>
                  </>
                )}
                <details className="backdrop-prompt">
                  <summary>本次提示词</summary>
                  <p>{job.prompt}</p>
                </details>
              </div>
            )}
            <div className="graph-panel-actions">
              <button
                type="button"
                className="graph-btn"
                disabled={job?.state === "running" || needsLandscape}
                title={needsLandscape ? "先设横版" : "走作品的生成额度"}
                onClick={() => void generate(o)}
              >
                {current || job ? "重新生成" : "生成"}
              </button>
              <button type="button" className="graph-btn ghost" disabled={needsLandscape} title={needsLandscape ? "先设横版" : undefined} onClick={() => setPicking(o)}>
                从素材库选
              </button>
              {current && (
                <button
                  type="button"
                  className="graph-btn ghost"
                  disabled={busy}
                  title={o === "landscape" && backdrop?.portrait ? "竖版不能单独存在，会一起移除" : undefined}
                  onClick={() => void apply(o, null)}
                >
                  移除
                </button>
              )}
            </div>
          </section>
        );
      })}
      {error && <p className="form-error">{error}</p>}
      <p className="graph-panel-hint dim">{footer}</p>
      {picking && (
        <AssetPickerOverlay
          projectId={projectId}
          slotName={`画卷背景·${LABEL[picking]}`}
          onClose={() => setPicking(null)}
          onPick={(file) => {
            const o = picking;
            setPicking(null);
            void apply(o, file.assetId);
          }}
        />
      )}
    </div>
  );
}
