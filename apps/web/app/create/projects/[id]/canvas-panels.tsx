"use client";

/**
 * 作品画布 · SideSheet 业务控件:premise/style 长文本、作品信息(标题/简介)、
 * 变量管理(列表 + 添加/编辑/删除)。容器是通用 SideSheet。
 * 变量 key 是 graph 守卫/分镜效果的引用锚:编辑态只读,删除受引用计数拦截。
 */
import type { VariableDecl } from "@actiwave/dsl";
import { useState } from "react";

const VAR_KEY_RE = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const TYPE_LABELS: Record<string, string> = { number: "数值", boolean: "布尔", string: "文本" };
const initialOf = (type: string): string | number | boolean =>
  type === "number" ? 0 : type === "boolean" ? false : "";

function valueToText(v: string | number | boolean): string {
  return typeof v === "boolean" ? (v ? "true" : "false") : String(v);
}

function textToValue(type: string, text: string): string | number | boolean {
  if (type === "number") {
    const n = Number(text);
    return Number.isFinite(n) ? n : 0;
  }
  if (type === "boolean") return text === "true";
  return text;
}

/** 长文本卡编辑(premise 20000 / style 2000) */
export function TextControls({
  label,
  value,
  max,
  rows = 10,
  busy,
  onCommit,
}: {
  label: string;
  value: string;
  max: number;
  rows?: number;
  busy: boolean;
  onCommit: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <>
      <p className="graph-panel-hint">{label}</p>
      <textarea
        className="graph-panel-textarea"
        rows={rows}
        maxLength={max}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="graph-panel-hint dim">
        {text.length} / {max}
      </p>
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || text === value}
          onClick={() => onCommit(text)}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
      </div>
    </>
  );
}

/** 作品信息(标题/简介;hub 卡双击) */
export function HubControls({
  title: initialTitle,
  synopsis: initialSynopsis,
  busy,
  onCommit,
}: {
  title: string;
  synopsis: string | null;
  busy: boolean;
  onCommit: (title: string, synopsis: string) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [synopsis, setSynopsis] = useState(initialSynopsis ?? "");
  return (
    <>
      <p className="graph-panel-hint">作品标题与一句话简介(列表页展示)。</p>
      <input value={title} maxLength={100} placeholder="标题" onChange={(e) => setTitle(e.target.value)} />
      <textarea
        className="graph-panel-textarea"
        rows={4}
        maxLength={2000}
        placeholder="简介(可选)"
        value={synopsis}
        onChange={(e) => setSynopsis(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !title.trim() || (title === initialTitle && synopsis === (initialSynopsis ?? ""))}
          onClick={() => onCommit(title.trim(), synopsis.trim())}
        >
          {busy ? "保存中…" : "保存到画布"}
        </button>
      </div>
    </>
  );
}

/** 设定集入口占位(画布即将上线) */
export function CodexPlaceholder() {
  return (
    <p className="graph-panel-hint">设定集画布即将上线。实体卡(角色/场景)将在这里创建与管理,并被分镜与生成分支引用。</p>
  );
}

/** 变量管理列表:每行 key/类型/引用数,点击行进入编辑;底部「添加变量」 */
export function VarsListControls({
  variables,
  usage,
  onEdit,
  onAdd,
}: {
  variables: VariableDecl[];
  usage: Record<string, number>;
  onEdit: (key: string) => void;
  onAdd: () => void;
}) {
  return (
    <>
      {variables.length === 0 && <p className="graph-panel-hint">还没有变量。分支图的守卫和分镜的效果都引用这里声明的变量。</p>}
      <ul className="graph-panel-list">
        {variables.map((v) => (
          <li key={v.key}>
            <button type="button" onClick={() => onEdit(v.key)} title="点击编辑">
              <span className="graph-history-meta">
                <strong>{v.key}</strong> · {TYPE_LABELS[v.type] ?? v.type} · {usage[v.key] ?? 0} 引用
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="graph-panel-sep" />
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" onClick={onAdd}>
          ➕ 添加变量
        </button>
      </div>
    </>
  );
}

/** 变量编辑/新建。新建可填 key;编辑态 key 只读(它是分支图/分镜的引用锚,改名=断链)。
 *  删除:被引用(usage>0)时禁用并提示。提交只写画布草稿,顶栏「保存」才落库。 */
export function VarControls({
  existingKeys,
  usage,
  decl,
  onCommit,
  onDelete,
}: {
  existingKeys: string[];
  usage: Record<string, number>;
  decl: VariableDecl | null;
  onCommit: (decl: VariableDecl) => void;
  onDelete: (key: string) => void;
}) {
  const [key, setKey] = useState(decl?.key ?? "");
  const [type, setType] = useState<string>(decl?.type ?? "number");
  const [initialText, setInitialText] = useState<string>(decl ? valueToText(decl.initial) : "0");
  const [minText, setMinText] = useState(decl?.min !== undefined ? String(decl.min) : "");
  const [maxText, setMaxText] = useState(decl?.max !== undefined ? String(decl.max) : "");
  const [description, setDescription] = useState(decl?.description ?? "");

  const editing = decl !== null;
  const keyError =
    !editing && !VAR_KEY_RE.test(key)
      ? "key 需以小写字母开头的 camelCase"
      : !editing && existingKeys.includes(key)
        ? "key 已存在"
        : null;
  const min = minText.trim() === "" ? undefined : Number(minText);
  const max = maxText.trim() === "" ? undefined : Number(maxText);
  const rangeError =
    type === "number" && min !== undefined && max !== undefined && min > max ? "min 不能大于 max" : null;
  const valid = !keyError && !rangeError && (editing || key.length > 0);

  const commit = () => {
    const next: VariableDecl = {
      key: decl?.key ?? key,
      type: type as VariableDecl["type"],
      initial: textToValue(type, initialText),
      ...(type === "number" && min !== undefined && Number.isFinite(min) ? { min } : {}),
      ...(type === "number" && max !== undefined && Number.isFinite(max) ? { max } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
    };
    onCommit(next);
  };

  const used = usage[decl?.key ?? ""] ?? 0;

  return (
    <>
      <input value={decl?.key ?? key} readOnly={editing} maxLength={64} placeholder="变量 key(camelCase)" onChange={(e) => setKey(e.target.value)} />
      {keyError && <p className="form-error">{keyError}</p>}
      <select value={type} onChange={(e) => {
        setType(e.target.value);
        setInitialText(e.target.value === "number" ? "0" : e.target.value === "boolean" ? "false" : "");
      }}>
        <option value="number">数值 number</option>
        <option value="boolean">布尔 boolean</option>
        <option value="string">文本 string</option>
      </select>
      {type === "boolean" ? (
        <select value={initialText} onChange={(e) => setInitialText(e.target.value)}>
          <option value="false">false</option>
          <option value="true">true</option>
        </select>
      ) : (
        <input
          value={initialText}
          placeholder="初值"
          onChange={(e) => setInitialText(e.target.value)}
        />
      )}
      {type === "number" && (
        <div className="graph-panel-row">
          <input value={minText} placeholder="min(可选)" onChange={(e) => setMinText(e.target.value)} />
          <input value={maxText} placeholder="max(可选)" onChange={(e) => setMaxText(e.target.value)} />
        </div>
      )}
      {rangeError && <p className="form-error">{rangeError}</p>}
      <input value={description} maxLength={200} placeholder="说明(可选)" onChange={(e) => setDescription(e.target.value)} />
      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!valid} onClick={commit}>
          {editing ? "保存到画布" : "添加到画布"}
        </button>
        {editing && (
          <button
            type="button"
            className="graph-btn danger"
            disabled={used > 0}
            title={used > 0 ? `被 ${used} 处守卫/效果引用,先清理引用再删除` : "从画布删除该变量"}
            onClick={() => onDelete(decl.key)}
          >
            🗑 删除变量{used > 0 ? `(被引用 ${used} 处)` : ""}
          </button>
        )}
      </div>
      <p className="graph-panel-hint dim">面板内的修改先落在画布草稿,顶栏「保存」才写入数据库。</p>
    </>
  );
}
