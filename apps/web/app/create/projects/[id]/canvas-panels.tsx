"use client";
import { displayVar, MAIN_IMAGE_SLOT_ORDER } from "@actiwave/dsl";
import { creatorProjectsQueryRoot, useCreatorCodex, useCreatorStorylines, useSaveSelection } from "@actiwave/api/react";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import type { ProjectSelection, StorylineSummary, CodexEntityInfo } from "@actiwave/api";
import { Modal } from "@/components/modal";
import type { VarGroupView } from "./canvas-layout";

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

/** 变量管理列表:按变量分组展示(key/种类/引用合计),点击行进组内声明编辑;
 *  底部「添加变量」。实体变量组一行(不再按主角逐行重复)。 */
export function VarsListControls({
  groups,
  onEdit,
  onAdd,
}: {
  groups: VarGroupView[];
  onEdit: (varId: string) => void;
  onAdd: () => void;
}) {
  return (
    <>
      {groups.length === 0 && <p className="graph-panel-hint">还没有变量。分支图的守卫和分镜的效果都引用这里声明的变量。</p>}
      <ul className="graph-panel-list">
        {groups.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => onEdit(g.firstDeclId)} title="点击编辑">
              <span className="graph-history-meta">
                <strong>{g.displayKey}</strong>
                {g.isEntity && g.entityCount > 1 ? ` ×${g.entityCount}` : ""}
                {` · ${TYPE_LABELS[g.type] ?? g.type} · ${g.usageTotal} 引用`}
                {g.isEntity ? " · 实体变量" : ""}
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
 *  实体变量语义:创建即每位主角各一份——新建时自动展开(无需选归属主角);
 *  编辑态归属主角卡列出全部主角,点击切换定义各自配置(该主角尚无同名声明时页面自动补一行)。
 *  「变量种类」编辑态只读(不支持全局↔实体切换,避免引用迁移复杂度)。
 *  名字可改,被引用(deleteUsage>0)时拦截改名防断链;删除实体变量=删全主角同名声明。
 *  提交只写画布草稿,顶栏「保存」才落库。 */
export function VarControls({
  existingKeys,
  deleteUsage,
  decl,
  entities,
  onCommit,
  onDelete,
  onSelectOwner,
}: {
  existingKeys: string[];
  /** 当前编辑声明所在组的引用合计(删除/改名拦截;新建=0) */
  deleteUsage: number;
  decl: VariableDecl | null;
  /** 全部实体卡(人物=type character;归属列表与新建展开的数据源) */
  entities: CodexEntityInfo[];
  /** 新建实体变量传全主角多行,其余单行;页面按打开时的旧锚替换/追加 */
  onCommit: (decls: VariableDecl[]) => void;
  onDelete: (varId: string) => void;
  /** 编辑态切换归属主角 */
  onSelectOwner: (entitySlug: string) => void;
}) {
  const editing = decl !== null;
  const characters = entities.filter((e) => e.type === "character");
  const [key, setKey] = useState(decl?.key ?? "");
  const [kind, setKind] = useState<"global" | "entity">(decl?.entity ? "entity" : "global");
  const [type, setType] = useState<string>(decl?.type ?? "number");
  const [initialText, setInitialText] = useState<string>(decl ? valueToText(decl.initial) : "0");
  const [minText, setMinText] = useState(decl?.min !== undefined ? String(decl.min) : "");
  const [maxText, setMaxText] = useState(decl?.max !== undefined ? String(decl.max) : "");
  const [description, setDescription] = useState(decl?.description ?? "");
  const [pickerOpen, setPickerOpen] = useState(false);

  const selfId = decl ? `${decl.entity ?? ""}.${decl.key}` : "";
  // 查重:新建实体按「任意主角同名」判重(展开会撞行);其余按 (entity,key) 精确判重
  const candidateId =
    editing || kind === "global" ? `${decl?.entity ?? ""}.${key}` : `*.${key}`;
  const dupExists =
    candidateId === "*."
      ? false
      : candidateId.startsWith("*.")
        ? existingKeys.some((id) => id.slice(id.indexOf(".") + 1) === key)
        : existingKeys.some((id) => id === candidateId && id !== selfId);

  const keyError = !VAR_KEY_RE.test(key)
    ? "key 需以小写字母开头的 camelCase"
    : dupExists
      ? "同名变量已存在"
      : editing && deleteUsage > 0 && key !== decl!.key
        ? `被 ${deleteUsage} 处引用,改名会断链;先清理引用再改名`
        : null;
  const noCharacters = !editing && kind === "entity" && characters.length === 0;
  const min = minText.trim() === "" ? undefined : Number(minText);
  const max = maxText.trim() === "" ? undefined : Number(maxText);
  const rangeError =
    type === "number" && min !== undefined && max !== undefined && min > max ? "min 不能大于 max" : null;
  const valid = !keyError && !rangeError && !noCharacters && key.length > 0;

  const commit = () => {
    const base = {
      key,
      type: type as VariableDecl["type"],
      initial: textToValue(type, initialText),
      ...(type === "number" && min !== undefined && Number.isFinite(min) ? { min } : {}),
      ...(type === "number" && max !== undefined && Number.isFinite(max) ? { max } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
    };
    if (editing) {
      onCommit([{ ...base, ...(decl!.entity ? { entity: decl!.entity } : {}) }]);
    } else if (kind === "entity") {
      onCommit(characters.map((e) => ({ ...base, entity: e.slug }))); // 创建即全主角各一份
    } else {
      onCommit([base]);
    }
  };

  const isEntityVar = editing ? Boolean(decl!.entity) : kind === "entity";
  const ownerEntity = entities.find((e) => e.slug === decl?.entity);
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

      {isEntityVar && editing && (
        <div className="var-field">
          <label>归属主角</label>
          <button type="button" className="var-owner-card" onClick={() => setPickerOpen(true)}>
            {ownerAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element -- 面板小图,不走 next/image 管线
              <img src={ownerAvatar} alt={ownerEntity?.name ?? ""} />
            ) : (
              <span className="var-owner-avatar">{ownerEntity?.name?.slice(0, 1) ?? "?"}</span>
            )}
            <span className="var-owner-text">
              <strong>{ownerEntity?.name ?? decl!.entity}</strong>
              {ownerEntity?.profile && (
                <small>
                  {ownerEntity.profile.replace(/\s+/g, " ").slice(0, 60)}
                  {ownerEntity.profile.length > 60 ? "…" : ""}
                </small>
              )}
            </span>
          </button>
          <p className="graph-panel-hint dim">点卡片切换到其他主角,分别定义各自的这份变量。</p>
        </div>
      )}
      {isEntityVar && !editing && (
        <div className="var-field">
          <label>归属主角</label>
          <p className="var-kind-readonly">
            {noCharacters
              ? "设定集还没有人物实体——先到设定集创建主角,再建实体变量。"
              : `保存后自动为每位主角各创建一份(共 ${characters.length} 位)。`}
          </p>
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
            disabled={deleteUsage > 0}
            title={
              deleteUsage > 0
                ? `被 ${deleteUsage} 处守卫/效果引用,先清理引用再删除`
                : isEntityVar
                  ? "删除该变量的全部主角声明"
                  : "从画布删除该变量"
            }
            onClick={() => onDelete(selfId)}
          >
            删除{deleteUsage > 0 ? `(被引用 ${deleteUsage} 处)` : ""}
          </button>
        )}
      </div>
      <p className="graph-panel-hint dim">面板内的修改先落在画布草稿,顶栏「保存」才写入数据库。</p>

      {pickerOpen && (
        <Modal title="选择归属主角" onClose={() => setPickerOpen(false)} width={360}>
          <ul className="var-owner-list">
            {characters.map((e) => {
              const av = entityAvatar(e);
              const current = e.slug === decl!.entity;
              return (
                <li key={e.slug}>
                  <button
                    type="button"
                    className="var-owner-row"
                    disabled={current}
                    title={current ? "当前编辑的声明" : `切换到 ${e.name} 的同名变量`}
                    onClick={() => {
                      setPickerOpen(false);
                      onSelectOwner(e.slug);
                    }}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 面板小图,不走 next/image 管线
                      <img src={av} alt="" />
                    ) : (
                      <span className="var-owner-avatar">{e.name.slice(0, 1)}</span>
                    )}
                    <span>{e.name}</span>
                    {current && <span className="var-owner-current">当前</span>}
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

/** 主角集编辑(ADR-039):prompt + 候选行(人物实体 + 手选剧情线 + 简介)。
 *  剧情线独立存在,主角集只是绑定:每行手选已有剧情线,或选「自动新建」;
 *  移除主角只解绑不删线;未绑定线在下方显式管理(删除或绑给主角)——不再有隐式孤儿线。
 *  单主角也配完整结构(≥1 行可保存);即时落库(server 跨引用校验)。 */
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
  const [delBusy, setDelBusy] = useState<string | null>(null);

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
    if (r.storyline && currentRows.some((o, j) => j !== i && o.storyline === r.storyline)) return "该剧情流已绑给其他主角";
    return null;
  };
  // ≥1 行即可保存(单主角照常走选角画面);storyline 留空 = 保存时自动新建(以人物名命名)
  const canSave = currentRows.length >= 1 && currentRows.every((r, i) => !rowError(r, i));
  const busy = saveSel.isPending || linkBusy;

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "storylines"] });
    void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, id, "graph"] });
    void qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
  };

  /** 保存编排:留空行先自动建线(标题=人物名)→ 落 selection。不做隐式删线——孤儿线由下方显式管理 */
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
      setLinkDone(true);
      invalidate();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "保存失败,请重试");
      invalidate(); // 部分成功(如建了线)时以服务端状态刷新回来
    } finally {
      setLinkBusy(false);
    }
  };

  /** 删未绑定线(至少保留一条由 server 拦);有内容的线二次确认 */
  const deleteUnbound = async (line: StorylineSummary) => {
    if (line.shotCount > 0 && !window.confirm(`剧情流「${line.title}」含 ${line.shotCount} 个分镜节点,确定删除?(分镜本身保留,剧情图结构将清空)`)) return;
    setDelBusy(line.slug);
    try {
      await api.creatorDeleteStoryline(id, line.slug);
      invalidate();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "删除失败,请重试");
    } finally {
      setDelBusy(null);
    }
  };

  const unbound = lines.filter((l) => !currentRows.some((r) => r.storyline === l.slug));
  const addRow = () => {
    // 反孤儿默认值:有未绑定的已有线则优先绑定,否则留空(保存时新建)
    setRows([...currentRows, { character: "", storyline: unbound[0]?.slug ?? "", intro: undefined }]);
  };

  return (
    <>
      <p className="graph-panel-hint">
        开局选角:每行一位可选主角并绑定其剧情线——可手选已有剧情流,或留「自动新建」;
        移除主角只解绑不删线。单主角也走选角画面;未配置选角卡时开始游戏直接进入第一条线。
      </p>
      {!view?.selection && currentRows.length === 0 && (
        <p className="graph-panel-hint dim">尚未配置:点「➕ 主角」添加主角——已有剧情流(如 AI 生成的主线)可直接绑给主角,不必新建。</p>
      )}
      <input
        value={prompt ?? ""}
        maxLength={2000}
        placeholder="选角画面引导语(可选,如:选择你在本作的视角)"
        onChange={(e) => setPrompt(e.target.value)}
      />
      <ul className="graph-panel-list">
        {currentRows.map((r, i) => {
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
                <select
                  value={r.storyline}
                  title="该主角开局进入的剧情流"
                  onChange={(e) => setRows(currentRows.map((x, j) => (j === i ? { ...x, storyline: e.target.value } : x)))}
                >
                  <option value="">➕ 自动新建(以人物名命名)</option>
                  {lines.map((l) => (
                    <option
                      key={l.slug}
                      value={l.slug}
                      disabled={currentRows.some((o, j) => j !== i && o.storyline === l.slug)}
                    >
                      {l.title}{l.shotCount > 0 ? ` · ${l.shotCount}镜` : " · 空线"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="graph-panel-row">
                <input
                  value={r.intro ?? ""}
                  maxLength={2000}
                  placeholder="行内简介(可选,缺省用实体卡 profile)"
                  onChange={(e) => setRows(currentRows.map((x, j) => (j === i ? { ...x, intro: e.target.value } : x)))}
                />
                <button type="button" className="graph-btn danger" title="移除该主角(只解绑剧情流,不删线)" onClick={() => setRows(currentRows.filter((_, j) => j !== i))}>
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
      {linkDone && !linkError && <p className="graph-panel-hint">已保存主角集。</p>}
      <div className="graph-panel-actions" style={{ display: "flex", gap: 8 }}>
        <button type="button" className="graph-btn primary" disabled={!canSave || busy} onClick={() => void saveWithLines()}>
          {busy ? "同步中…" : "保存主角集"}
        </button>
        <button
          type="button"
          className="graph-btn"
          disabled={busy}
          title="清除主角配置(开始游戏直接进入第一条线;剧情线保留)"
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
          onClick={addRow}
        >
          ➕ 主角
        </button>
      </div>
      {unbound.length > 0 && (
        <>
          <p className="graph-panel-hint dim" style={{ marginTop: 12 }}>
            未绑定主角的剧情流(玩家无法进入)——绑给主角或删除:
          </p>
          <ul className="graph-panel-list">
            {unbound.map((l) => (
              <li key={l.slug} className="graph-panel-row">
                <span style={{ flex: 1 }}>
                  {l.title}
                  <span className="graph-panel-hint"> · {l.shotCount > 0 ? `${l.shotCount} 个分镜节点` : "空线"}</span>
                </span>
                <button
                  type="button"
                  className="graph-btn danger"
                  disabled={delBusy === l.slug || busy}
                  onClick={() => void deleteUnbound(l)}
                >
                  {delBusy === l.slug ? "删除中…" : "删除"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
