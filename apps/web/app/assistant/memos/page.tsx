"use client";

/** 小秘书区 · 创作备忘:每部作品一份,这部作品里的所有对话共用;改了从下一轮起生效 */
import type { AssistantMemoView } from "@actiwave/api";
import { useAssistantMemos, useAssistantPutMemo } from "@actiwave/api/react";
import { useState } from "react";
import { MEMO_MAX_LINES, memoLines, memoProblem } from "@/lib/assistant-view";
import { Cover, Head, LoadError } from "../shared";

export default function AssistantMemos() {
  const memos = useAssistantMemos();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="ah-page">
      <Head
        title="创作备忘"
        sub={`小秘书在各作品中需要始终遵守的约定。对话时说「记住：……」即可添加；在此修改后，下一轮对话立即生效。每部作品最多 ${MEMO_MAX_LINES} 条。`}
      />
      <LoadError error={memos.error} />
      {memos.data?.items.length ? (
        <div className="ah-memo-grid">
          {memos.data.items.map((m) => (
            <MemoCard key={m.project.id} memo={m} editing={editing === m.project.id} onEdit={(on) => setEditing(on ? m.project.id : null)} />
          ))}
        </div>
      ) : (
        <p className="ah-empty">{memos.isLoading ? "读取中…" : "暂无作品。新建作品后，可在此为每部作品记下约定。"}</p>
      )}
    </div>
  );
}

function MemoCard({ memo, editing, onEdit }: { memo: AssistantMemoView; editing: boolean; onEdit: (on: boolean) => void }) {
  const put = useAssistantPutMemo();
  const [text, setText] = useState(memo.memo);
  const lines = memoLines(memo.memo);
  const problem = memoProblem(text);
  const start = () => {
    setText(memo.memo);
    put.reset();
    onEdit(true);
  };
  const save = () =>
    put.mutate(
      { projectId: memo.project.id, memo: memoLines(text).join("\n") },
      { onSuccess: () => onEdit(false) },
    );
  return (
    <section className={`ah-card${editing ? " ah-editing" : ""}`}>
      <h2>
        <span className="ah-work-cell">
          <Cover project={memo.project} size={24} />
          {memo.project.title}
        </span>
        <span className="ah-sub">{lines.length} 条</span>
        {!editing && (
          <button type="button" className="btn btn-ghost btn-sm ah-push" onClick={start}>
            编辑
          </button>
        )}
      </h2>
      {editing ? (
        <>
          <textarea
            className="ah-textarea"
            rows={Math.min(12, Math.max(4, memoLines(text).length + 1))}
            value={text}
            placeholder="每行一条，例如：沈砚说话不用感叹号"
            aria-label={`${memo.project.title}的创作备忘`}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="ah-edit-foot">
            <span className={problem ? "form-error" : "ah-faint"}>
              {problem ?? `每行一条 · ${memoLines(text).length} / ${MEMO_MAX_LINES} 条`}
            </span>
            {put.error && <LoadError error={put.error} />}
            <button type="button" className="btn btn-ghost btn-sm" disabled={put.isPending} onClick={() => onEdit(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={put.isPending || !!problem} onClick={save}>
              {put.isPending ? "保存中…" : "保存"}
            </button>
          </div>
        </>
      ) : lines.length ? (
        <ul className="ah-memo-list">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="ah-empty">暂无备忘。对话时说「记住：……」即可添加。</p>
      )}
    </section>
  );
}
