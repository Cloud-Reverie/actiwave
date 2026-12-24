"use client";

/**
 * 分支图画布 · 编辑面板:添加节点(分镜/结局)与边编辑(文案 + 单条件守卫)。
 * 守卫组合树(且/或/非)后置——MVP 单条件(ADR-016)。
 */
import type { GraphHistoryItem, ShotSummary } from "@actiwave/api";
import type { Chapter, Condition, VariableDecl } from "@actiwave/dsl";
import { Select } from "@/components/select";
import { useDraftSettled } from "@/components/draft-change";
import { chapterLabel, type ChapterNames, type EntityName } from "./chapter-view";
import { ConditionEditor } from "./condition-editor";
import { useState } from "react";


/** 侧滑面板业务控件 · 添加分镜(已有列表选点 + 快速新建);容器是通用 SideSheet */
export function ShotControls({
  shots,
  usedShotIds,
  busy,
  onPickShot,
  onCreateShot,
}: {
  shots: ShotSummary[];
  usedShotIds: Set<string>;
  busy: boolean;
  onPickShot: (s: ShotSummary) => void;
  /** 创建成功返回 true:清空输入,面板关闭时不再确认放弃 */
  onCreateShot: (title: string, intent: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [intent, setIntent] = useState("");
  const settled = useDraftSettled();
  const create = async () => {
    if (!(await onCreateShot(title.trim(), intent.trim()))) return;
    setTitle("");
    setIntent("");
    settled();
  };
  const available = shots.filter((s) => !usedShotIds.has(s.id));
  return (
    <>
      {available.length === 0 && <p className="graph-panel-hint">{shots.length === 0 ? "写上标题，建第一个分镜。" : "所有分镜都已在图中，可在下方新建。"}</p>}
      <ul className="graph-panel-list">
        {available.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onPickShot(s)} title={s.intent ?? ""}>
              {s.title ?? s.id}
            </button>
          </li>
        ))}
      </ul>
      <div className="graph-panel-sep" />
      <input
        placeholder="新建分镜标题"
        value={title}
        maxLength={100}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input
        placeholder="这一镜讲什么（可选，一句话）"
        value={intent}
        maxLength={200}
        onChange={(e) => setIntent(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim()}
          onClick={() => void create()}
        >
          {busy ? "创建中…" : "创建并添加"}
        </button>
      </div>
    </>
  );
}

/** 侧滑面板业务控件 · 历史版本(新→旧列表;选中弹确认,确认后回调恢复) */
export function HistoryControls({
  loading,
  items,
  onRestore,
}: {
  loading: boolean;
  items: GraphHistoryItem[];
  onRestore: (item: GraphHistoryItem) => void;
}) {
  const [pending, setPending] = useState<GraphHistoryItem | null>(null);

  if (loading) return <p className="graph-panel-hint">加载中…</p>;
  if (items.length === 0)
    return <p className="graph-panel-hint">还没有历史版本。每次保存会自动记录当时的图。</p>;

  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const nodes = (item: GraphHistoryItem) => item.graph?.nodes?.length ?? 0;

  return (
    <>
      <ul className="graph-panel-list">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => setPending(item)}>
              <span className="graph-history-meta">
                {fmt(item.createdAt)} · {nodes(item)} 节点{item.by === "assistant" ? " · 小秘书修改前" : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {pending && (
        <div className="graph-confirm">
          <p>
            恢复到 <b>{fmt(pending.createdAt)}</b> 的版本？当前未保存的修改将丢失（当前图会自动存入历史，可再次恢复回来）。
          </p>
          <div className="graph-panel-actions">
            <button
              type="button"
              className="graph-btn danger"
              onClick={() => {
                setPending(null);
                onRestore(pending);
              }}
            >
              恢复
            </button>
            <button type="button" className="graph-btn" onClick={() => setPending(null)}>
              取消
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** 侧滑面板业务控件 · 编辑分镜(双击分镜卡打开;标题/导演意图) */
export function EditShotControls({
  shot,
  busy,
  chapters = [],
  chapterName = chapterLabel,
  onSave,
}: {
  shot: ShotSummary;
  busy: boolean;
  /** 作品的章节(ADR-064);没有章节时不显示选章 */
  chapters?: Chapter[];
  /** 章怎么叫:打开了章节路线的线不写第几章 */
  chapterName?: (index: number, title: string) => string;
  onSave: (title: string, intent: string, chapter?: string | null) => void;
}) {
  const [title, setTitle] = useState(shot.title ?? "");
  const [intent, setIntent] = useState(shot.intent ?? "");
  const known = (id?: string) => (id && chapters.some((c) => c.id === id) ? id : "");
  const [chapter, setChapter] = useState(known(shot.chapter));
  // 只在改了章节时提交 chapter,免得没分章的旧分镜被写一次
  const chapterPatch = chapter === known(shot.chapter) ? undefined : chapter || null;
  const submit = () => title.trim() && onSave(title.trim(), intent.trim(), chapterPatch);
  return (
    <>
      <input
        autoFocus
        placeholder="分镜标题"
        value={title}
        maxLength={100}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input
        placeholder="导演意图（一句话）"
        value={intent}
        maxLength={200}
        onChange={(e) => setIntent(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      {chapters.length > 0 && (
        <label className="graph-panel-field">
          所属章节
          <Select
            value={chapter}
            ariaLabel="所属章节"
            options={[{ value: "", label: "未分章" }, ...chapters.map((c, i) => ({ value: c.id, label: chapterName(i, c.title) }))]}
            onChange={setChapter}
          />
        </label>
      )}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim()}
          onClick={submit}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </>
  );
}

/** 侧滑面板业务控件 · 添加结局:结局=完整分镜(同构化,ADR-018),
 *  输入结局名快速创建一行结局分镜并挂为 ending 节点(正文在结局分镜画布里编辑) */
export function EndingControls({
  busy,
  onSubmit,
}: {
  busy?: boolean;
  /** 添加成功返回 true:清空输入支持连续添加,面板关闭时不再确认放弃;关面板由页面层负责 */
  onSubmit: (title: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const settled = useDraftSettled();
  const submit = async () => {
    if (!title.trim() || busy) return;
    if (!(await onSubmit(title.trim()))) return;
    setTitle("");
    settled();
  };
  return (
    <>
      <p className="graph-panel-hint">结局也是一张分镜卡：这里输入结局名，创建后双击卡片进入分镜画布写正文；结局没有出边。</p>
      <input
        autoFocus
        placeholder="结局名（如：真相大白）"
        value={title}
        maxLength={100}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void submit()}
      />
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!title.trim() || busy} onClick={() => void submit()}>
          {busy ? "添加中…" : "添加"}
        </button>
      </div>
    </>
  );
}

/** 边编辑面板:文案 + 单条件守卫(变量/算子/值,类型跟随变量声明)+ 删除 */
export function EdgeEditPanel({
  fromTitle,
  toTitle,
  label,
  guard,
  variables,
  entityName,
  chapters,
  onPatch,
  onDelete,
  onClose,
}: {
  fromTitle: string;
  toTitle: string;
  label: string;
  guard: Condition | undefined;
  variables: VariableDecl[];
  entityName?: EntityName;
  /** 条件里能写「去过某章」的章 */
  chapters?: ChapterNames;
  onPatch: (patch: { label?: string; guard?: Condition }) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [labelDraft, setLabelDraft] = useState(label);

  return (
    <div className="graph-panel">
      <h4>
        {fromTitle} → {toTitle}
      </h4>
      <label className="graph-panel-field">
        <span>文案</span>
        <input
          placeholder="连线上的选项文案（可选）"
          value={labelDraft}
          maxLength={50}
          onChange={(e) => setLabelDraft(e.target.value)}
          onBlur={() => labelDraft !== label && onPatch({ label: labelDraft })}
          onKeyDown={(e) => e.key === "Enter" && labelDraft !== label && onPatch({ label: labelDraft })}
        />
      </label>
      <label className="graph-panel-field">
        <span>守卫{guard ? "" : "（可选）"}</span>
        <ConditionEditor
          value={guard}
          variables={variables}
          entityName={entityName}
          chapters={chapters}
          onChange={(next) => onPatch({ guard: next })}
          removeTitle="移除守卫（变为无条件兜底边）"
        />
      </label>
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn danger" onClick={onDelete}>
          删除这条边
        </button>
        <button type="button" className="graph-btn" onClick={onClose}>
          关闭
        </button>
      </div>
    </div>
  );
}
