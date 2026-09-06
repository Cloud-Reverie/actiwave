"use client";

/**
 * 分支图画布 · 编辑面板:添加节点(分镜/结局)与边编辑(文案 + 单条件守卫)。
 * 守卫组合树(且/或/非)后置——MVP 单条件(ADR-016)。
 */
import type { GraphHistoryItem, ShotSummary } from "@actiwave/api";
import type { Condition, VariableDecl } from "@actiwave/dsl";
import { useState } from "react";

const OPS_BY_TYPE: Record<string, Array<{ value: string; text: string }>> = {
  number: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
    { value: "gt", text: ">" },
    { value: "gte", text: "≥" },
    { value: "lt", text: "<" },
    { value: "lte", text: "≤" },
  ],
  boolean: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
  ],
  string: [
    { value: "eq", text: "=" },
    { value: "ne", text: "≠" },
  ],
};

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
  onCreateShot: (title: string, intent: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [intent, setIntent] = useState("");
  const available = shots.filter((s) => !usedShotIds.has(s.id));
  return (
    <>
      {available.length === 0 && <p className="graph-panel-hint">所有分镜都已在图中,可在下方新建。</p>}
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
        placeholder="导演意图(可选,一句话)"
        value={intent}
        maxLength={200}
        onChange={(e) => setIntent(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim()}
          onClick={() => onCreateShot(title.trim(), intent.trim())}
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
                {fmt(item.createdAt)} · {nodes(item)} 节点
              </span>
            </button>
          </li>
        ))}
      </ul>
      {pending && (
        <div className="graph-confirm">
          <p>
            恢复到 <b>{fmt(pending.createdAt)}</b> 的版本?当前未保存的修改将丢失(当前图会自动存入历史,可再次恢复回来)。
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
  onSave,
}: {
  shot: ShotSummary;
  busy: boolean;
  onSave: (title: string, intent: string) => void;
}) {
  const [title, setTitle] = useState(shot.title ?? "");
  const [intent, setIntent] = useState(shot.intent ?? "");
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
        placeholder="导演意图(一句话)"
        value={intent}
        maxLength={200}
        onChange={(e) => setIntent(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && title.trim() && onSave(title.trim(), intent.trim())}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim()}
          onClick={() => onSave(title.trim(), intent.trim())}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </>
  );
}

/** 侧滑面板业务控件 · 添加/编辑结局(称号输入;nodeId 缺省=新建,nodeId 有值=编辑回填) */
export function EndingControls({
  nodeId,
  initialLabel,
  busy,
  onSubmit,
}: {
  nodeId?: string;
  initialLabel?: string;
  busy?: boolean;
  onSubmit: (label: string) => void;
}) {
  const [ending, setEnding] = useState(initialLabel ?? "");
  const submit = () => {
    if (!ending.trim() || busy) return;
    onSubmit(ending.trim());
    if (!nodeId) setEnding(""); // 新建:清空支持连续添加;编辑:由页面层关面板
  };
  return (
    <>
      <input
        autoFocus
        placeholder="结局称号(如:真相大白)"
        value={ending}
        maxLength={30}
        onChange={(e) => setEnding(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!ending.trim() || busy} onClick={submit}>
          {nodeId ? "保存" : busy ? "添加中…" : "添加"}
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
  onPatch,
  onDelete,
  onClose,
}: {
  fromTitle: string;
  toTitle: string;
  label: string;
  guard: Condition | undefined;
  variables: VariableDecl[];
  onPatch: (patch: { label?: string; guard?: Condition }) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const leaf = guard && "var" in guard ? guard : undefined;
  const decl = variables.find((v) => v.key === leaf?.var);
  const varType = decl?.type ?? "number";
  const [labelDraft, setLabelDraft] = useState(label);

  const ops = OPS_BY_TYPE[varType] ?? OPS_BY_TYPE.number!;

  const setGuard = (varKey: string) => {
    const d = variables.find((v) => v.key === varKey);
    const type = d?.type ?? "number";
    const op = type === "number" ? "gte" : "eq";
    const value = type === "number" ? d?.initial ?? 0 : type === "boolean" ? d?.initial ?? true : String(d?.initial ?? "");
    onPatch({ guard: { var: varKey, op, value } });
  };

  return (
    <div className="graph-panel">
      <h4>
        {fromTitle} → {toTitle}
      </h4>
      <label className="graph-panel-field">
        <span>文案</span>
        <input
          placeholder="连线上的选项文案(可选)"
          value={labelDraft}
          maxLength={50}
          onChange={(e) => setLabelDraft(e.target.value)}
          onBlur={() => labelDraft !== label && onPatch({ label: labelDraft })}
          onKeyDown={(e) => e.key === "Enter" && labelDraft !== label && onPatch({ label: labelDraft })}
        />
      </label>
      <label className="graph-panel-field">
        <span>守卫{leaf ? "" : "(可选)"}</span>
        {leaf ? (
          <div className="graph-guard-row">
            <select value={leaf.var} onChange={(e) => setGuard(e.target.value)}>
              {variables.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.key}
                </option>
              ))}
            </select>
            <select
              value={leaf.op ?? "eq"}
              onChange={(e) =>
                onPatch({
                  guard: { var: leaf.var, op: e.target.value as typeof leaf.op, value: leaf.value },
                })
              }
            >
              {ops.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.text}
                </option>
              ))}
            </select>
            {varType === "number" && (
              <input
                type="number"
                value={Number(leaf.value)}
                onChange={(e) =>
                  onPatch({ guard: { var: leaf.var, op: leaf.op, value: Number(e.target.value) || 0 } })
                }
              />
            )}
            {varType === "boolean" && (
              <input
                type="checkbox"
                checked={Boolean(leaf.value)}
                onChange={(e) => onPatch({ guard: { var: leaf.var, op: "eq", value: e.target.checked } })}
              />
            )}
            {varType === "string" && (
              <input
                value={String(leaf.value)}
                maxLength={100}
                onChange={(e) => onPatch({ guard: { var: leaf.var, op: leaf.op, value: e.target.value } })}
              />
            )}
            <button
              type="button"
              className="graph-btn ghost"
              title="移除守卫(变为无条件兜底边)"
              onClick={() => onPatch({ guard: undefined })}
            >
              ✕
            </button>
          </div>
        ) : variables.length > 0 ? (
          <div className="graph-guard-row">
            <select value="" onChange={(e) => e.target.value && setGuard(e.target.value)}>
              <option value="">选择变量添加条件…</option>
              {variables.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.key}({v.type})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="graph-panel-hint">作品还没有声明变量,先在作品详情里添加。</p>
        )}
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
