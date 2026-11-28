"use client";

/**
 * 章节面板(ADR-064 E2,设计稿「创作端 · 章节分段与只看本章」):作品级章节列表,三条线共用,顺序即章序。
 * 增删改、拖动排序(也可上移、下移)、章名与题记;删章提示有多少分镜会变成未分章(服务端保存时同一事务清空)。
 * 改动先留在面板里,点「保存章节」整体写入(修改作品接口,带 baseRevision)。分镜在「编辑分镜」里选章。
 */
import { useEffect, useMemo, useState } from "react";
import { useUnsavedChanges } from "@/lib/unsaved-changes";
import { MAX_CHAPTERS, type Chapter } from "@actiwave/dsl";
import type { ProjectDetail, ShotSummary } from "@actiwave/api";
import { useCreatorUpdateProject } from "@actiwave/api/react";
import { chapterColor, chapterOrdinal, chapterSummary, moveItem, newChapterId } from "./chapter-view";

export function ChaptersPanel({
  projectId,
  revision,
  chapters,
  shots,
  loose,
  onLocate,
  onSaved,
  onDirty,
  extra,
}: {
  projectId: string;
  revision: number;
  chapters: Chapter[];
  shots: ShotSummary[];
  /** 本线还没分章的分镜(节点 id 与标题) */
  loose: Array<{ nodeId: string; title: string }>;
  onLocate: (nodeId: string) => void;
  onSaved: (project: ProjectDetail) => void;
  /** 面板里有没保存的改动(页面关面板时据此确认;面板保存后仍开着,不能用侧栏的输入即脏) */
  onDirty?: (dirty: boolean) => void;
  /** 展开一章时附加的操作(结算、卷首图、画卷背景,E3、E7 接入) */
  extra?: (chapter: Chapter, index: number) => React.ReactNode;
}) {
  const update = useCreatorUpdateProject();
  const [draft, setDraft] = useState<Chapter[]>(() => structuredClone(chapters));
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(chapters), [draft, chapters]);
  const invalid = draft.find((c) => !c.title.trim());
  useUnsavedChanges(dirty);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const savedIds = new Set(chapters.map((c) => c.id));
  const shotsIn = (id: string) => shots.filter((s) => s.chapter === id).length;

  const patch = (id: string, change: Partial<Chapter>) =>
    setDraft((list) =>
      list.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...change };
        if (next.epigraph === "") delete next.epigraph;
        return next;
      }),
    );
  const add = () => {
    const id = newChapterId(new Set(draft.map((c) => c.id)));
    setDraft((list) => [...list, { id, title: `新章节` }]);
    setOpen(id);
  };
  const move = (from: number, to: number) => setDraft((list) => moveItem(list, from, to));
  const save = () => {
    setError(null);
    const next = draft.map((c) => ({ ...c, title: c.title.trim(), ...(c.epigraph?.trim() ? { epigraph: c.epigraph.trim() } : {}) }));
    for (const c of next) if (!c.epigraph) delete c.epigraph;
    update.mutate(
      { id: projectId, baseRevision: revision, chapters: next.length > 0 ? next : null },
      {
        onSuccess: (project) => {
          setDraft(structuredClone(project.chapters ?? []));
          onSaved(project);
        },
        onError: (err) => setError(err instanceof Error ? err.message : "保存失败,请重试"),
      },
    );
  };

  return (
    <div className="chapters-panel">
      <p className="graph-panel-hint">章节各条线共用,列表顺序就是章序;分镜在「编辑分镜」里选章(右键分镜卡)。</p>
      {draft.length === 0 && <p className="graph-panel-hint dim">还没有章节。没有章节的作品不分卷、不出章节结算;建了章节后,发布前每条线走得到的分镜都要分好章。</p>}
      <ol className="chapters-list">
        {draft.map((c, i) => {
          const expanded = open === c.id;
          const count = shotsIn(c.id);
          return (
            <li
              key={c.id}
              className={`chapters-item${expanded ? " open" : ""}${dragFrom === i ? " dragging" : ""}`}
              onDragOver={(e) => {
                if (dragFrom !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null) move(dragFrom, i);
                setDragFrom(null);
              }}
            >
              <div className="chapters-row">
                <span
                  className="chapters-handle"
                  draggable
                  aria-hidden="true"
                  title="拖动调整章序"
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    setDragFrom(i);
                  }}
                  onDragEnd={() => setDragFrom(null)}
                >
                  ⋮⋮
                </span>
                <span className="chapters-dot" aria-hidden="true" style={{ background: chapterColor(i) }} />
                <button type="button" className="chapters-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : c.id)}>
                  <strong>
                    {chapterOrdinal(i + 1)}　{c.title || "(未命名)"}
                  </strong>
                  <span>{savedIds.has(c.id) ? chapterSummary(c, shots) : "新建 · 保存后可分镜归章"}</span>
                </button>
              </div>
              {expanded && (
                <div className="chapters-editor">
                  <label className="graph-panel-field">
                    章名
                    <input value={c.title} maxLength={40} onChange={(e) => patch(c.id, { title: e.target.value })} />
                  </label>
                  <label className="graph-panel-field">
                    题记(可选)
                    <input value={c.epigraph ?? ""} maxLength={120} placeholder="一句话,章节结算与回廊卷首显示" onChange={(e) => patch(c.id, { epigraph: e.target.value })} />
                  </label>
                  {extra && savedIds.has(c.id) && <div className="graph-panel-actions">{extra(c, i)}</div>}
                  <div className="graph-panel-actions">
                    <button type="button" className="graph-btn ghost" disabled={i === 0} onClick={() => move(i, i - 1)}>
                      上移
                    </button>
                    <button type="button" className="graph-btn ghost" disabled={i === draft.length - 1} onClick={() => move(i, i + 1)}>
                      下移
                    </button>
                    <button type="button" className="graph-btn danger" onClick={() => setRemoving(c.id)}>
                      删除本章
                    </button>
                  </div>
                  {removing === c.id && (
                    <div className="chapters-confirm" role="alert">
                      <span>{count > 0 ? `删除后,归这一章的 ${count} 个分镜会变成未分章(保存章节后生效)。` : "这一章还没有分镜,可以直接删除。"}</span>
                      <div className="graph-panel-actions">
                        <button
                          type="button"
                          className="graph-btn danger"
                          onClick={() => {
                            setDraft((list) => list.filter((x) => x.id !== c.id));
                            setRemoving(null);
                            setOpen(null);
                          }}
                        >
                          确认删除
                        </button>
                        <button type="button" className="graph-btn ghost" onClick={() => setRemoving(null)}>
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="chapters-add" disabled={draft.length >= MAX_CHAPTERS} onClick={add}>
        ＋ 新建章节
      </button>
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!dirty || !!invalid || update.isPending} onClick={save}>
          {update.isPending ? "保存中…" : "保存章节"}
        </button>
        {dirty && (
          <button type="button" className="graph-btn ghost" onClick={() => setDraft(structuredClone(chapters))}>
            放弃修改
          </button>
        )}
        {invalid && <span className="form-error">章名不能为空</span>}
      </div>
      {error && <p className="form-error">{error}</p>}
      {chapters.length > 0 && loose.length > 0 && (
        <div className="chapters-loose" role="status">
          <span>
            {loose.length} 个分镜还没分章:{loose.slice(0, 5).map((l) => l.title).join("、")}
            {loose.length > 5 ? " 等" : ""}。发布前要分好,草稿可以先放着。
          </span>
          <button type="button" className="chapters-loose-link" onClick={() => onLocate(loose[0]!.nodeId)}>
            在画布上定位
          </button>
        </div>
      )}
    </div>
  );
}
