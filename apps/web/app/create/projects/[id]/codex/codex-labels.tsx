"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { creatorProjectsQueryRoot, useCreatorProject } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { CODEX_LABEL_KEYS, CODEX_LABEL_MAX, normalizeCodexLabels, type CodexLabelKey, type PlayCodexLabels } from "@actiwave/runtime-core";
import { Modal } from "@/components/modal";
import { AiDraftButton, AiDraftPreview, useAiDraft } from "@/components/ai-draft";

/** 玩家端的默认名（中文界面；英文界面另有英文默认名） */
const DEFAULTS: Record<CodexLabelKey, { label: string; fallback: string }> = {
  title: { label: "图鉴页标题与入口", fallback: "图鉴" },
  character: { label: "人物分类", fallback: "人物" },
  item: { label: "物品分类", fallback: "物品" },
  scene: { label: "地点分类", fallback: "地点" },
  custom: { label: "词条分类", fallback: "词条" },
};

/**
 * 图鉴的自定义名称（ADR-063 C3）：作品内容，不放进主题。玩家在图鉴页标题、分类、主菜单入口与收录提示里看到；
 * 每项最多 8 个字，不填用默认名，全空即恢复默认。
 */
export function CodexLabelsButton({ projectId, className }: { projectId: string; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} title="改玩家看到的图鉴名称与分类名">
        图鉴名称
      </button>
      {open && <CodexLabelsDialog projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  );
}

function CodexLabelsDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { data: project } = useCreatorProject(projectId);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<PlayCodexLabels | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = draft ?? project?.codexLabels ?? {};
  // AI 起草（C4）：一次三套，点「用这套」填进表单（空项用默认名），保存仍走下面的按钮
  const ai = useAiDraft(() => api.creatorDraftCodexLabels(projectId));

  const save = async () => {
    if (!project) return;
    setSaving(true);
    setError(null);
    try {
      await api.creatorUpdateProject(projectId, { baseRevision: project.revision, codexLabels: normalizeCodexLabels(current) });
      await queryClient.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败,请重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="图鉴名称" onClose={onClose} width={440}>
      <div className="codex-labels">
        <p className="graph-panel-hint">玩家在图鉴页、分类标签、主菜单入口和收录提示里看到这些名字。每项最多 {CODEX_LABEL_MAX} 个字（英文约 {CODEX_LABEL_MAX * 2} 个字母）；不填用默认名（英文界面显示英文默认名）。</p>
        {CODEX_LABEL_KEYS.map((key) => (
          <label key={key} className="graph-panel-field">
            {DEFAULTS[key].label}
            <input
              value={current[key] ?? ""}
              maxLength={CODEX_LABEL_MAX * 2}
              placeholder={DEFAULTS[key].fallback}
              disabled={!project}
              onChange={(e) => setDraft({ ...current, [key]: e.target.value })}
            />
          </label>
        ))}
        <AiDraftButton state={ai} disabled={!project || saving} title="AI 按作品题材起三套名称，先预览再选用" />
        <AiDraftPreview state={ai} heading="AI 起的三套名称（选用后记得保存）">
          {(d) => (
            <>
              <span className="graph-panel-hint dim">依次是：图鉴标题 · 人物 · 物品 · 地点 · 词条</span>
              {d.sets.map((set, i) => (
                <div key={i} className="ai-draft-set">
                  <span>{CODEX_LABEL_KEYS.map((key) => set[key] || DEFAULTS[key].fallback).join(" · ")}</span>
                  <button
                    type="button"
                    className="graph-btn"
                    onClick={() => {
                      setDraft(normalizeCodexLabels(set) ?? {});
                      ai.clear();
                    }}
                  >
                    用这套
                  </button>
                </div>
              ))}
            </>
          )}
        </AiDraftPreview>
        {error && <p className="form-error">{error}</p>}
        <div className="graph-panel-actions">
          <button type="button" className="graph-btn codex-labels-reset" onClick={() => setDraft({})} disabled={saving}>
            全部恢复默认
          </button>
          <button type="button" className="graph-btn primary" onClick={() => void save()} disabled={!project || saving}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
