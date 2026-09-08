"use client";
import { displayVar, MAIN_IMAGE_SLOT_ORDER } from "@actiwave/dsl";
import { creatorProjectsQueryRoot, useCreatorCodex, useCreatorStorylines, useSaveSelection } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import type { ProjectSelection, StorylineSummary, CodexEntityInfo } from "@actiwave/api";
import { Modal } from "@/components/modal";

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
  onEdit: (varId: string) => void;
  onAdd: () => void;
}) {
  return (
    <>
      {variables.length === 0 && <p className="graph-panel-hint">还没有变量。分支图的守卫和分镜的效果都引用这里声明的变量。</p>}
      <ul className="graph-panel-list">
        {variables.map((v) => (
          <li key={`${v.entity ?? ""}.${v.key}`}>
            <button type="button" onClick={() => onEdit(`${v.entity ?? ""}.${v.key}`)} title="点击编辑">
              <span className="graph-history-meta">
                <strong>{displayVar(v.entity, v.key)}</strong> · {TYPE_LABELS[v.type] ?? v.type} ·{" "}
                {usage[displayVar(v.entity, v.key)] ?? 0} 引用
                {v.entity ? " · 实体变量" : ""}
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

/** 实体卡主图 URL(portrait 优先,与设定集/主角集同序);无图返回 null */
function entityAvatar(e: CodexEntityInfo | undefined): string | null {
  if (!e) return null;
  return (
    e.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))?.url ??
    e.media.slots.find((s) => s.url)?.url ??
    null
  );
}

/** 变量编辑/新建(行式布局)。
 *  编辑态「变量种类」只读(不支持全局↔实体切换,避免引用迁移复杂度);
 *  实体变量多一行归属者卡(头像+名+简介):点击弹主角列表,选中即切换编辑
 *  同 key 的该人物声明(页面按 varId 重挂本面板);新建态在此选归属主角。
 *  名字可改,但被引用(usage>0)时拦截改名防断链。提交只写画布草稿,顶栏「保存」才落库。 */
export function VarControls({
  existingKeys,
  usage,
  decl,
  siblings,
  entities,
  onCommit,
  onDelete,
  onSelectSibling,
}: {
  existingKeys: string[];
  usage: Record<string, number>;
  decl: VariableDecl | null;
  /** 编辑态:同 key 同组的全部声明(实体变量归属者切换的数据源) */
  siblings: VariableDecl[];
  /** 人物实体(归属者头像/名/简介) */
  entities: CodexEntityInfo[];
  onCommit: (decl: VariableDecl) => void;
  onDelete: (varId: string) => void;
  /** 切换编辑同 key 的另一实体声明 */
  onSelectSibling: (varId: string) => void;
}) {
  const editing = decl !== null;
  const [key, setKey] = useState(decl?.key ?? "");
  const [kind, setKind] = useState<"global" | "entity">(decl?.entity ? "entity" : "global");
  const [entity, setEntity] = useState(decl?.entity ?? "");
  const [type, setType] = useState<string>(decl?.type ?? "number");
  const [initialText, setInitialText] = useState<string>(decl ? valueToText(decl.initial) : "0");
  const [minText, setMinText] = useState(decl?.min !== undefined ? String(decl.min) : "");
  const [maxText, setMaxText] = useState(decl?.max !== undefined ? String(decl.max) : "");
  const [description, setDescription] = useState(decl?.description ?? "");
  const [pickerOpen, setPickerOpen] = useState(false);

  const selfId = decl ? `${decl.entity ?? ""}.${decl.key}` : "";
  const used = usage[displayVar(decl?.entity, decl?.key ?? "")] ?? 0;
  const effEntity = editing ? (decl!.entity ?? "") : kind === "entity" ? entity : "";
  const newId = `${effEntity}.${key}`;

  const keyError = !VAR_KEY_RE.test(key)
    ? "key 需以小写字母开头的 camelCase"
    : existingKeys.some((id) => id === newId && id !== selfId)
      ? "同名变量已存在"
      : editing && used > 0 && key !== decl!.key
        ? `被 ${used} 处引用,改名会断链;先清理引用再改名`
        : null;
  const min = minText.trim() === "" ? undefined : Number(minText);
  const max = maxText.trim() === "" ? undefined : Number(maxText);
  const rangeError =
    type === "number" && min !== undefined && max !== undefined && min > max ? "min 不能大于 max" : null;
  const needOwner = !editing && kind === "entity" && !entity;
  const valid = !keyError && !rangeError && key.length > 0 && !needOwner;

  const commit = () => {
    const next: VariableDecl = {
      key,
      ...(effEntity ? { entity: effEntity } : {}),
      type: type as VariableDecl["type"],
      initial: textToValue(type, initialText),
      ...(type === "number" && min !== undefined && Number.isFinite(min) ? { min } : {}),
      ...(type === "number" && max !== undefined && Number.isFinite(max) ? { max } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
    };
    onCommit(next);
  };

  const isEntityVar = editing ? Boolean(decl!.entity) : kind === "entity";
  const ownerSlug = editing ? decl!.entity : entity;
  const ownerEntity = entities.find((e) => e.slug === ownerSlug);
  const ownerAvatar = entityAvatar(ownerEntity);

  return (
    <>
      <div className="var-field">
        <label>名字</label>
        <input
          value={key}
          maxLength={64}
          placeholder="变量 key(camelCase)"
          onChange={(e) => setKey(e.target.value)}
        />
      </div>
      {keyError && <p className="form-error">{keyError}</p>}

      <div className="var-field">
        <label>类型</label>
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setInitialText(e.target.value === "number" ? "0" : e.target.value === "boolean" ? "false" : "");
          }}
        >
          <option value="number">数值 number</option>
          <option value="boolean">布尔 boolean</option>
          <option value="string">文本 string</option>
        </select>
      </div>

      <div className="var-field">
        <label>变量种类</label>
        {editing ? (
          <p className="var-kind-readonly">{decl!.entity ? "实体变量" : "全局变量"}</p>
        ) : (
          <div className="graph-panel-row" role="radiogroup" aria-label="变量种类">
            <button
              type="button"
              className={`var-kind-opt${kind === "global" ? " active" : ""}`}
              onClick={() => setKind("global")}
            >
              全局变量
            </button>
            <button
              type="button"
              className={`var-kind-opt${kind === "entity" ? " active" : ""}`}
              onClick={() => setKind("entity")}
            >
              实体变量
            </button>
          </div>
        )}
      </div>

      {isEntityVar && (
        <div className="var-field">
          <label>归属主角</label>
          <button type="button" className="var-owner-card" onClick={() => setPickerOpen(true)}>
            {ownerAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element -- 面板小图,不走 next/image 管线
              <img src={ownerAvatar} alt={ownerEntity?.name ?? ""} />
            ) : (
              <span className="var-owner-avatar">{ownerEntity?.name?.slice(0, 1) ?? "+"}</span>
            )}
            <span className="var-owner-text">
              <strong>{ownerEntity?.name ?? ownerSlug ?? "点击选择主角"}</strong>
              {ownerEntity?.profile && <small>{ownerEntity.profile.replace(/\s+/g, " ").slice(0, 60)}{ownerEntity.profile.length > 60 ? "…" : ""}</small>}
            </span>
          </button>
          {editing && siblings.length > 1 && (
            <p className="graph-panel-hint dim">点卡片切换到同名的其他主角变量(切换未保存的修改会丢弃)。</p>
          )}
          {needOwner && <p className="graph-panel-hint dim">点卡片选择归属主角。</p>}
        </div>
      )}

      <div className="var-field">
        <label>初始值</label>
        {type === "boolean" ? (
          <select value={initialText} onChange={(e) => setInitialText(e.target.value)}>
            <option value="false">false</option>
            <option value="true">true</option>
          </select>
        ) : (
          <input value={initialText} onChange={(e) => setInitialText(e.target.value)} />
        )}
      </div>

      {type === "number" && (
        <>
          <div className="var-field">
            <label>最小值(可选)</label>
            <input value={minText} onChange={(e) => setMinText(e.target.value)} />
          </div>
          <div className="var-field">
            <label>最大值(可选)</label>
            <input value={maxText} onChange={(e) => setMaxText(e.target.value)} />
          </div>
          {rangeError && <p className="form-error">{rangeError}</p>}
        </>
      )}

      <div className="var-field">
        <label>说明(可选)</label>
        <input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div className="graph-panel-actions">
        <button type="button" className="graph-btn primary" disabled={!valid} onClick={commit}>
          {editing ? "保存" : "添加"}
        </button>
        {editing && (
          <button
            type="button"
            className="graph-btn danger"
            disabled={used > 0}
            title={used > 0 ? `被 ${used} 处守卫/效果引用,先清理引用再删除` : "从画布删除该变量"}
            onClick={() => onDelete(selfId)}
          >
            删除{used > 0 ? `(被引用 ${used} 处)` : ""}
          </button>
        )}
      </div>
      <p className="graph-panel-hint dim">面板内的修改先落在画布草稿,顶栏「保存」才写入数据库。</p>

      {pickerOpen && editing && (
        <Modal title="选择归属主角" onClose={() => setPickerOpen(false)} width={360}>
          <ul className="var-owner-list">
            {siblings.map((s) => {
              const e = entities.find((x) => x.slug === s.entity);
              const av = entityAvatar(e);
              const current = s.entity === decl!.entity;
              return (
                <li key={`${s.entity ?? ""}.${s.key}`}>
                  <button
                    type="button"
                    className="var-owner-row"
                    disabled={current}
                    title={current ? "当前编辑的声明" : `切换到 ${e?.name ?? s.entity} 的同名变量`}
                    onClick={() => {
                      setPickerOpen(false);
                      if (s.entity) onSelectSibling(`${s.entity}.${s.key}`);
                    }}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 面板小图,不走 next/image 管线
                      <img src={av} alt="" />
                    ) : (
                      <span className="var-owner-avatar">{e?.name?.slice(0, 1) ?? "?"}</span>
                    )}
                    <span>{e?.name ?? s.entity}</span>
                    {current && <span className="var-owner-current">当前</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
      {pickerOpen && !editing && (
        <Modal title="选择归属主角" onClose={() => setPickerOpen(false)} width={360}>
          <ul className="var-owner-list">
            {entities.map((e) => {
              const av = entityAvatar(e);
              return (
                <li key={e.slug}>
                  <button
                    type="button"
                    className="var-owner-row"
                    onClick={() => {
                      setEntity(e.slug);
                      setPickerOpen(false);
                    }}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 面板小图,不走 next/image 管线
                      <img src={av} alt="" />
                    ) : (
                      <span className="var-owner-avatar">{e.name.slice(0, 1)}</span>
                    )}
                    <span>{e.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
    </>
  );
}

/** 主角集编辑(ADR-028 主角集改造):prompt + 候选行(人物实体 + 简介)。
 *  剧情线生命周期跟随主角:加主角保存时自动建线(标题=实体名),
 *  删主角保存时连带删除其剧情线;存量行保留既有绑定。
 *  即时落库(server 跨引用校验);≥2 行才可保存;单线项目禁配(开始游戏直进)。 */
export function SelectionControls({ id, lines }: { id: string; lines: StorylineSummary[] }) {
  const { data: view } = useCreatorStorylines(id);
  const { data: codex } = useCreatorCodex(id);
  const saveSel = useSaveSelection(id);
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState<string | undefined>(undefined);
  const [rows, setRows] = useState<Array<{ character: string; storyline: string; intro?: string }> | null>(null);
  const [initDone, setInitDone] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkDone, setLinkDone] = useState(false);

  const characters = (codex?.entities ?? []).filter((e) => e.type === "character");
  if (view && !initDone) {
    setPrompt(view.selection?.prompt ?? "");
    setRows(view.selection ? view.selection.candidates.map((c) => ({ character: c.character, storyline: c.storyline, intro: c.intro })) : []);
    setInitDone(true);
  }

  const currentRows = rows ?? [];
  const rowError = (r: { character: string; storyline: string }, i: number): string | null => {
    if (!characters.some((c) => c.slug === r.character)) return "请选择人物实体";
    if (currentRows.some((o, j) => j !== i && o.character === r.character)) return "同一人物已占一行";
    return null;
  };
  // 行数 ≥2 即多线(每行一条线,保存时缺线自动建);存量绑定线不存在的行也走自动建
  const canSave = currentRows.length >= 2 && currentRows.every((r, i) => !rowError(r, i));
  const busy = saveSel.isPending || linkBusy;

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "storylines"] });
    void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "graph"] });
    void qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
  };

  /** 保存编排:缺线行自动建线 → 落 selection → 不再被绑定的旧线连带删除(线随主角) */
  const saveWithLines = async () => {
    setLinkBusy(true);
    setLinkError(null);
    setLinkDone(false);
    try {
      const next: Array<{ character: string; storyline: string; intro?: string }> = [];
      for (const r of currentRows) {
        let slug = r.storyline;
        if (!slug || !lines.some((l) => l.slug === slug)) {
          const name = characters.find((c) => c.slug === r.character)?.name ?? "主线";
          const created = await api.creatorCreateStoryline(id, { title: name });
          slug = created.slug;
        }
        next.push({ ...r, storyline: slug });
      }
      await api.creatorSaveSelection(id, {
        ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
        candidates: next,
      } satisfies ProjectSelection);
      const after = new Set(next.map((r) => r.storyline));
      const before = view?.selection?.candidates ?? [];
      for (const c of before) {
        if (!after.has(c.storyline)) await api.creatorDeleteStoryline(id, c.storyline);
      }
      setLinkDone(true);
      invalidate();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "保存失败,请重试");
      invalidate(); // 部分成功(如建了线)时以服务端状态刷新回来
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <>
      <p className="graph-panel-hint">
        多视角玩法:每行一位可选主角(头像取实体卡主图);剧情线跟随主角——加主角自动建线,
        删主角连带删线。开始游戏后玩家选主角进线;同一镜可被多线引用(镜象)共享数据。
      </p>
      {!view?.selection && currentRows.length === 0 && (
        <p className="graph-panel-hint dim">尚未配置:点「➕ 主角」添加至少两位可选主角,保存时各自自动建剧情线。</p>
      )}
      <input
        value={prompt ?? ""}
        maxLength={2000}
        placeholder="选角画面引导语(可选,如:选择你在本作的视角)"
        onChange={(e) => setPrompt(e.target.value)}
      />
      <ul className="graph-panel-list">
        {currentRows.map((r, i) => {
          const lineTitle = lines.find((l) => l.slug === r.storyline)?.title;
          return (
            <li key={i} className="graph-panel-row" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="graph-panel-row">
                <select
                  value={r.character}
                  onChange={(e) => setRows(currentRows.map((x, j) => (j === i ? { ...x, character: e.target.value } : x)))}
                >
                  <option value="">选择人物…</option>
                  {characters.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <span className="graph-panel-hint" style={{ flex: 1 }}>
                  {lineTitle ? `剧情线:${lineTitle}` : "保存时自动建线"}
                </span>
              </div>
              <div className="graph-panel-row">
                <input
                  value={r.intro ?? ""}
                  maxLength={2000}
                  placeholder="行内简介(可选,缺省用实体卡 profile)"
                  onChange={(e) => setRows(currentRows.map((x, j) => (j === i ? { ...x, intro: e.target.value } : x)))}
                />
                <button type="button" className="graph-btn danger" title="删主角(保存后连带删除其剧情线)" onClick={() => setRows(currentRows.filter((_, j) => j !== i))}>
                  🗑
                </button>
              </div>
              {rowError(r, i) && <p className="form-error">{rowError(r, i)}</p>}
            </li>
          );
        })}
      </ul>
      {(saveSel.error || linkError) && (
        <p className="form-error">{linkError ?? (saveSel.error instanceof Error ? saveSel.error.message : String(saveSel.error ?? ""))}</p>
      )}
      {linkDone && !linkError && <p className="graph-panel-hint">已保存主角集(剧情线已随主角同步)。</p>}
      <div className="graph-panel-actions" style={{ display: "flex", gap: 8 }}>
        <button type="button" className="graph-btn primary" disabled={!canSave || busy} onClick={() => void saveWithLines()}>
          {busy ? "同步中…" : "保存主角集"}
        </button>
        <button
          type="button"
          className="graph-btn"
          disabled={busy}
          title="清除主角配置,剧情线保留"
          onClick={() => {
            saveSel.mutate(null, { onSuccess: invalidate });
            setRows([]);
          }}
        >
          清除
        </button>
        <button
          type="button"
          className="graph-btn"
          disabled={currentRows.length >= 6 || busy}
          onClick={() => setRows([...currentRows, { character: "", storyline: "" }])}
        >
          ➕ 主角
        </button>
      </div>
    </>
  );
}
