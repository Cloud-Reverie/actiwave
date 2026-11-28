"use client";
import { useState, type ReactNode } from "react";

/**
 * AI 起草(ADR-063 C4)的共用状态:只生成草稿,作者在预览里点「采用」才填进表单,保存仍走原来的按钮。
 * run 每次渲染都可以是新的闭包(取当前表单值),start 用的是最新那一个。
 */
export function useAiDraft<T>(run: () => Promise<T>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<T | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      setDraft(await run());
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI 起草失败,请重试");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, draft, start, clear: () => setDraft(null) };
}

export type AiDraftState<T> = ReturnType<typeof useAiDraft<T>>;

/** 「AI 起草」按钮:有草稿在预览时隐藏(由预览里的「重新起草」接手) */
export function AiDraftButton<T>({ state, disabled, title }: { state: AiDraftState<T>; disabled?: boolean; title: string }) {
  if (state.draft) return null;
  return (
    <button type="button" className="graph-btn ai-draft-btn" disabled={disabled || state.busy} title={title} onClick={() => void state.start()}>
      {state.busy ? "AI 起草中…" : "✨ AI 起草"}
    </button>
  );
}

/** 草稿预览:内容由调用方渲染;onAdopt 缺省时不显示「采用」(如多套候选各自带按钮) */
export function AiDraftPreview<T>({
  state,
  heading,
  onAdopt,
  children,
}: {
  state: AiDraftState<T>;
  heading: string;
  onAdopt?: (draft: T) => void;
  children: (draft: T) => ReactNode;
}) {
  const { draft } = state;
  return (
    <>
      {state.error && <p className="form-error">{state.error}</p>}
      {draft && (
        <div className="ai-draft" role="group" aria-label={heading}>
          <div className="ai-draft-head">{heading}</div>
          {children(draft)}
          <div className="graph-panel-actions">
            <button type="button" className="graph-btn" onClick={state.clear}>
              放弃
            </button>
            <button type="button" className="graph-btn" disabled={state.busy} onClick={() => void state.start()}>
              {state.busy ? "起草中…" : "重新起草"}
            </button>
            {onAdopt && (
              <button
                type="button"
                className="graph-btn primary"
                disabled={state.busy}
                onClick={() => {
                  onAdopt(draft);
                  state.clear();
                }}
              >
                采用
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** 预览里的一行:标签 + 草稿文字(空的显示「未给出」) */
export function AiDraftField({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="ai-draft-field">
      <span className="ai-draft-label">{label}</span>
      <span className={value ? "ai-draft-value" : "ai-draft-value dim"}>{value || "未给出"}</span>
    </div>
  );
}
