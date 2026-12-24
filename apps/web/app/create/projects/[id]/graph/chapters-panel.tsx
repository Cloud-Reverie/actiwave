"use client";

/**
 * 章节面板(ADR-064 E2,设计稿「创作端 · 章节分段与只看本章」):作品级章节列表,三条线共用,顺序即章序。
 * 增删改、拖动排序(也可上移、下移)、章名与题记;删章提示有多少分镜会变成未分章(服务端保存时同一事务清空)。
 * 改动先留在面板里,点「保存章节」整体写入(修改作品接口,带 baseRevision)。分镜在「编辑分镜」里选章。
 * 每章的结算(完成事件与评语,ADR-064 E3)在「编辑结算」里改,同样随「保存章节」写入;配音任务挂在面板上,切换视图不丢。
 * 卷首图与画卷背景(ADR-064 E7)在「卷首图与背景」里改,也随「保存章节」写入。
 * 面板保存后不重新挂载(配音任务还在跑);作品的章节从别处变了、面板里又没有改动时跟着更新。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUnsavedChanges } from "@/lib/unsaved-changes";
import { MAX_CHAPTERS, type Chapter, type ChapterRecap, type RecapQuote, type VariableDecl } from "@actiwave/dsl";
import type { ProjectDetail, ShotSummary } from "@actiwave/api";
import { useCreatorCodex, useCreatorUpdateProject } from "@actiwave/api/react";
import { ChapterArtEditor } from "./chapter-art-editor";
import { chapterArtSummary, chapterColor, chapterOrdinal, chapterSummary, moveItem, newChapterId } from "./chapter-view";
import { RecapEditor, useRecapVoices } from "./recap-editor";

/** 结算没填完:完成事件空、没有评语、或有评语没写台词 */
const recapIncomplete = (r: ChapterRecap | undefined) => !!r && (!r.event.trim() || r.quotes.length === 0 || r.quotes.some((q) => !q.text.trim()));

/** 保存前整理:章名、题记、完成事件与台词去首尾空白,空题记去掉 */
function tidy(chapters: Chapter[]): Chapter[] {
  return chapters.map((c) => {
    const next: Chapter = { ...c, title: c.title.trim() };
    if (c.epigraph?.trim()) next.epigraph = c.epigraph.trim();
    else delete next.epigraph;
    if (c.recap) next.recap = { event: c.recap.event.trim(), quotes: c.recap.quotes.map((q) => ({ ...q, text: q.text.trim() })) };
    return next;
  });
}

export function ChaptersPanel({
  projectId,
  revision,
  chapters,
  shots,
  loose,
  onLocate,
  onSaved,
  onDirty,
  variables,
  routed,
}: {
  projectId: string;
  revision: number;
  chapters: Chapter[];
  shots: ShotSummary[];
  /** 变量声明(评语条件) */
  variables: VariableDecl[];
  /** 本线还没分章的分镜(节点 id 与标题) */
  loose: Array<{ nodeId: string; title: string }>;
  onLocate: (nodeId: string) => void;
  onSaved: (project: ProjectDetail) => void;
  /** 面板里有没保存的改动(页面关面板时据此确认;面板保存后仍开着,不能用侧栏的输入即脏) */
  onDirty?: (dirty: boolean) => void;
  /** 这条线打开了章节路线:先后由玩家选,不写第几章 */
  routed: boolean;
}) {
  const update = useCreatorUpdateProject();
  // 设定集:评语说话人与音色(只在章节面板打开时取)
  const { data: codex } = useCreatorCodex(projectId);
  const entities = codex?.entities ?? [];
  const [draft, setDraft] = useState<Chapter[]>(() => structuredClone(chapters));
  const chaptersKey = JSON.stringify(chapters);
  const [baseKey, setBaseKey] = useState(chaptersKey);
  if (chaptersKey !== baseKey) {
    // 作品的章节变了(保存、别处改动):面板里没有改动就跟着换;有改动就留着,保存时由 baseRevision 拦冲突
    setBaseKey(chaptersKey);
    if (JSON.stringify(draft) === baseKey) setDraft(structuredClone(chapters));
  }
  const [open, setOpen] = useState<string | null>(null);
  const [recapOf, setRecapOf] = useState<string | null>(null);
  const [artOf, setArtOf] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(chapters), [draft, chapters]);
  const untitled = draft.find((c) => !c.title.trim());
  const unfinished = draft.find((c) => recapIncomplete(c.recap));
  const invalid = untitled ?? unfinished;
  useUnsavedChanges(dirty);
  const applyVoice = useCallback(
    (chapterId: string, quote: number, voice: NonNullable<RecapQuote["voice"]>) =>
      setDraft((list) =>
        list.map((c) =>
          c.id !== chapterId || !c.recap
            ? c
            : { ...c, recap: { ...c.recap, quotes: c.recap.quotes.map((q, i) => (i === quote && q.text.trim() === voice.text ? { ...q, voice } : q)) } },
        ),
      ),
    [],
  );
  const voices = useRecapVoices(projectId, applyVoice);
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
        if ("recap" in change && !change.recap) delete next.recap;
        if ("cover" in change && !change.cover) delete next.cover;
        if ("backdrop" in change && !change.backdrop) delete next.backdrop;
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
    const next = tidy(draft);
    update.mutate(
      { id: projectId, baseRevision: revision, chapters: next.length > 0 ? next : null },
      {
        onSuccess: (project) => {
          const saved = project.chapters ?? [];
          setDraft(structuredClone(saved));
          onSaved(project);
        },
        onError: (err) => setError(err instanceof Error ? err.message : "保存失败，请重试"),
      },
    );
  };

  const recapIndex = recapOf ? draft.findIndex((c) => c.id === recapOf) : -1;
  const recapChapter = recapIndex >= 0 ? draft[recapIndex] : undefined;
  const saveBar = (
    <>
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!dirty || !!invalid || update.isPending} onClick={save}>
          {update.isPending ? "保存中…" : "保存章节"}
        </button>
        {dirty && (
          <button type="button" className="graph-btn ghost" onClick={() => setDraft(structuredClone(chapters))}>
            放弃修改
          </button>
        )}
        {untitled ? (
          <span className="form-error">章名不能为空</span>
        ) : unfinished ? (
          <span className="form-error">「{unfinished.title}」的结算还没填完（完成事件与每条评语的台词都要写）</span>
        ) : null}
      </div>
      {error && <p className="form-error">{error}</p>}
    </>
  );

  const headingOf = (i: number) => `${routed ? "" : `${chapterOrdinal(i + 1)}　`}${draft[i]!.title || "（未命名）"}`;
  const artIndex = artOf ? draft.findIndex((c) => c.id === artOf) : -1;
  const artChapter = artIndex >= 0 ? draft[artIndex] : undefined;
  if (artChapter) {
    return (
      <div className="chapters-panel">
        <ChapterArtEditor
          projectId={projectId}
          chapter={artChapter}
          heading={headingOf(artIndex)}
          shots={shots}
          onChange={(change) => patch(artChapter.id, change)}
          onBack={() => setArtOf(null)}
        />
        {saveBar}
      </div>
    );
  }

  if (recapChapter) {
    return (
      <div className="chapters-panel">
        <RecapEditor
          projectId={projectId}
          chapter={recapChapter}
          chapters={chapters}
          heading={headingOf(recapIndex)}
          saved={!dirty}
          entities={entities}
          variables={variables}
          voices={voices}
          onChange={(recap) => patch(recapChapter.id, { recap })}
          onBack={() => setRecapOf(null)}
        />
        {saveBar}
      </div>
    );
  }

  return (
    <div className="chapters-panel">
      <p className="graph-panel-hint">
        {routed ? "章节各条线共用。这条线上先去哪一章由玩家选，在「章节路线」里接；这里的顺序只管列表和回廊怎么排。" : "章节各条线共用，列表顺序就是章序。"}
        分镜在「编辑分镜」里选章（右键分镜卡）。
      </p>
      {draft.length === 0 && <p className="graph-panel-hint dim">还没有章节。没有章节的作品不分卷、不出章节结算；建了章节后，发布前每条线走得到的分镜都要分好章。</p>}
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
                    {headingOf(i)}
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
                    题记（可选）
                    <input value={c.epigraph ?? ""} maxLength={120} placeholder="一句话，章节结算与回廊卷首显示" onChange={(e) => patch(c.id, { epigraph: e.target.value })} />
                  </label>
                  {savedIds.has(c.id) ? (
                    <div className="graph-panel-actions">
                      <button type="button" className="graph-btn" onClick={() => setRecapOf(c.id)}>
                        {c.recap ? "编辑结算" : "写结算"}
                      </button>
                      <button type="button" className="graph-btn" title={chapterArtSummary(c)} onClick={() => setArtOf(c.id)}>
                        卷首图与背景
                      </button>
                    </div>
                  ) : (
                    <p className="graph-panel-hint dim">保存章节后可以写结算、设卷首图与背景。</p>
                  )}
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
                      <span>{count > 0 ? `删除后，归这一章的 ${count} 个分镜会变成未分章（保存章节后生效）。` : "这一章还没有分镜，可以直接删除。"}</span>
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
      {saveBar}
      {chapters.length > 0 && loose.length > 0 && (
        <div className="chapters-loose" role="status">
          <span>
            {loose.length} 个分镜还没分章：{loose.slice(0, 5).map((l) => l.title).join("、")}
            {loose.length > 5 ? " 等" : ""}。发布前要分好，草稿可以先放着。
          </span>
          <button type="button" className="chapters-loose-link" onClick={() => onLocate(loose[0]!.nodeId)}>
            在画布上定位
          </button>
        </div>
      )}
    </div>
  );
}
