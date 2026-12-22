"use client";

/**
 * 编辑弹层的零件(方案「节点编辑弹层」):各节点编辑器共用。
 * - 改动不经过「确定」:每次输入就是一个带旧值的操作,停手约 1 秒自动保存;连续打字并成撤销的一步。
 * - 输入框先在本地记着打到一半的字:不合规(例如台词清空)时不发,在字段下面说明,离开输入框时退回到已存的值。
 * - 字段下方就地显示待处理问题;同一字段在别处也被改了时,并排显示两个值让创作者选(单字段冲突)。
 * - 低频设置是一张列表,一行一项,点开就地修改,一次只展开一项。
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { CodexEntityInfo, LocalizationUnitView, ProjectDetail } from "@actiwave/api";
import type { Shot, VariableDecl } from "@actiwave/dsl";
import {
  jsonEqual,
  opScope,
  setOp,
  type NodeRef,
  type ImagePortRef,
  type OpTarget,
  type PromptContext,
  type SessionConflict,
  type ShotIssue,
  type ShotOp,
} from "@actiwave/canvas-model";
import { DeskStatus, TranslationRows } from "@/components/edit-language";
import { MentionInput, MentionTextarea } from "@/components/mention-field";
import { langName } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
import type { BeatMedia } from "./beat-media";
import type { BoardImages, CodexCard } from "./board-images";
import type { BoardVideos } from "./board-videos";
import type { PromptEnv } from "./use-prompt-writes";
import type { VoiceJobs } from "./use-voice-jobs";

export interface EditorEnv {
  projectId: string;
  project: ProjectDetail | undefined;
  /** 画面上看到的内容(预览恢复点时是那一版) */
  shot: Shot;
  /** 改不了的原因(预览恢复点、手机、改译文时的结构);null = 能改 */
  lockReason: string | null;
  /** 正在改译文时的译文工作台;null = 原文 */
  desk: TranslationDesk | null;
  /** 手机上只看不改(第 6 期之前):输入框换成文字,不显示改动用的按钮 */
  viewOnly: boolean;
  /** 按最新内容拼操作并执行;返回改不了的原因,null = 改了 */
  change: (build: (view: Shot) => ReadonlyArray<ShotOp | undefined>, undoKey?: string) => string | null;
  conflicts: readonly SessionConflict[];
  keepMine: (id: string) => void;
  dismiss: (id: string) => void;
  /** 这个节点的待处理问题 */
  issues: readonly ShotIssue[];
  entities: CodexEntityInfo[];
  variables: VariableDecl[];
  entityName: (id: string) => string | undefined;
  shots: ReadonlyArray<{ id: string; title: string | null; thumbUrl?: string | null }>;
  /** 跳到另一个节点的弹层(出现「‹ 返回」) */
  open: (ref: NodeRef) => void;
  media: ReadonlyMap<string, BeatMedia>;
  /** 画布板:图从哪来、设定卡、拼提示词要的上下文、哪些画面口还能接 */
  board: {
    images: BoardImages;
    codex: readonly CodexCard[];
    promptCtx: PromptContext;
    imageName: (nodeId: string) => string | undefined;
    canAddImage: (port: ImagePortRef) => boolean;
    /** 视频节点(指定成片)的文件 */
    videos: BoardVideos;
  };
  voice: VoiceJobs;
  /** 提示词编辑器:AI 写、写提示词的模型、字数上限 */
  prompt: PromptEnv;
  /** 当前剧情线(结局信息的关键选择候选看这条线) */
  storyline: string;
  /** 结局信息的关键选择候选;null = 这一镜不是结局 */
  endingTargets: Array<{ value: string; label: string }> | null;
  saved: boolean;
}

const EnvContext = createContext<EditorEnv | null>(null);
export const EditorEnvProvider = EnvContext.Provider;

export function useEditorEnv(): EditorEnv {
  const env = useContext(EnvContext);
  if (!env) throw new Error("useEditorEnv outside the edit modal");
  return env;
}

/** 改一个字段;undoKey 缺省按目标和字段拼(同一个字段的连续改动并成撤销的一步) */
export function setField(env: EditorEnv, target: OpTarget, field: string, value: unknown, undoKey?: string): string | null {
  return env.change((view) => [setOp(view, target, field, value)], undoKey ?? `${targetKey(target)}/${field}`);
}

export function targetKey(t: OpTarget): string {
  switch (t.kind) {
    case "shot": return "shot";
    case "beat": return `beat:${t.beat}`;
    case "line": return `line:${t.beat}/${t.line}`;
    case "choice": return `choice:${t.choice}`;
    case "option": return `option:${t.choice}/${t.option}`;
    case "node": return `node:${t.node}`;
    case "beatBoard": return `beatBoard:${t.beat}`;
  }
}

export function conflictOf(list: readonly SessionConflict[], target: OpTarget, field: string): SessionConflict | undefined {
  return list.find((c) => {
    const scope = opScope(c.op);
    return scope.field === field && jsonEqual(scope.target, target);
  });
}

/**
 * 输入框的本地缓冲:打到一半不合规的内容只留在本地;外面的值变了(撤销、别处写入、换了节点)就跟着换。
 * commit 返回不合规的原因,null = 已经应用。
 */
export function useBuffer<T>(value: T, commit: (next: T) => string | null) {
  const [local, setLocal] = useState<T>(value);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<T>(value);
  useEffect(() => {
    if (jsonEqual(value, last.current)) return;
    last.current = value;
    setLocal(value);
    setError(null);
  }, [value]);
  const update = (next: T) => {
    setLocal(next);
    const err = commit(next);
    setError(err);
    if (!err) last.current = next;
  };
  const revert = () => {
    if (!error) return;
    setLocal(last.current);
    setError(null);
  };
  return { local, error, update, revert };
}

/** 文本框:单行或多行,可带 @ 补全;不合规的内容不发,离开时退回 */
export function TextBox({
  value,
  onCommit,
  multiline,
  rows = 3,
  mention,
  maxLength,
  placeholder,
  ariaLabel,
  className,
  readOnly,
}: {
  value: string;
  onCommit: (next: string) => string | null;
  multiline?: boolean;
  rows?: number;
  /** 带 @ 补全(情节、台词、说话人) */
  mention?: boolean;
  maxLength?: number;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  /** 暂时不能改(例如 AI 正在写这一段) */
  readOnly?: boolean;
}) {
  const env = useEditorEnv();
  const buf = useBuffer(value, onCommit);
  let box: ReactNode;
  if (env.viewOnly) {
    return <p className={`shc-view-text${className ? ` ${className}` : ""}${value.trim() ? "" : " empty"}`}>{value.trim() ? value : "没写"}</p>;
  }
  if (mention && multiline) {
    box = (
      <MentionTextarea
        entities={env.entities}
        value={buf.local}
        onChange={buf.update}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        className="shc-input shc-textarea"
        readOnly={readOnly}
        ariaLabel={ariaLabel}
      />
    );
  } else if (mention) {
    box = <MentionInput entities={env.entities} value={buf.local} onChange={buf.update} maxLength={maxLength} placeholder={placeholder} />;
  } else if (multiline) {
    box = <textarea className="shc-input shc-textarea" rows={rows} value={buf.local} maxLength={maxLength} placeholder={placeholder} aria-label={ariaLabel} readOnly={readOnly} onChange={(e) => buf.update(e.target.value)} />;
  } else {
    box = <input className="shc-input" value={buf.local} maxLength={maxLength} placeholder={placeholder} aria-label={ariaLabel} onChange={(e) => buf.update(e.target.value)} />;
  }
  return (
    <div className={`shc-textbox${className ? ` ${className}` : ""}`} onBlur={buf.revert}>
      {box}
      {buf.error && <p className="shc-issue issue" role="alert">{buf.error}</p>}
    </div>
  );
}

/** 冲突里两个值怎么显示 */
export function showValue(v: unknown): string {
  if (v === undefined || v === null || v === "") return "（空）";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `${v.length} 项`;
  return "（一组设置）";
}

/** 同一个字段在别处也改了:并排显示两个值,选一个 */
export function ConflictBox({ conflict, label, format = showValue }: { conflict: SessionConflict; label: string; format?: (v: unknown) => string }) {
  const env = useEditorEnv();
  const mine = conflict.op.op === "set" ? conflict.op.value : undefined;
  return (
    <div className="shc-conflict" role="alert">
      <span className="shc-conflict-tag">「{label}」在别处也改了</span>
      <p className="shc-conflict-note">另一个标签页或 AI 小秘书改了同一处。别的字段已经自动合并，只有这一处要你选。</p>
      <div className="shc-conflict-pair">
        <div>
          <span className="shc-conflict-who">你这里的</span>
          <p className="shc-conflict-value">{format(mine)}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.keepMine(conflict.id)}>
            用这个
          </button>
        </div>
        <div>
          <span className="shc-conflict-who">别处改成的</span>
          <p className="shc-conflict-value">{format(conflict.current)}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.dismiss(conflict.id)}>
            用这个
          </button>
        </div>
      </div>
    </div>
  );
}

/** 这个字段的待处理问题(台词的问题带台词 id) */
export function FieldIssues({ field, line }: { field: string; line?: string }) {
  const env = useEditorEnv();
  const list = env.issues.filter((i) => i.field === field && (line === undefined ? i.line === undefined : i.line === line));
  if (list.length === 0) return null;
  return (
    <>
      {list.map((i, n) => (
        <p key={n} className={`shc-issue ${i.level}`}>
          {i.message}
        </p>
      ))}
    </>
  );
}

/** 一个字段:标题、输入、就地问题、冲突 */
export function Field({
  label,
  target,
  field,
  line,
  aside,
  format,
  children,
}: {
  label: string;
  target?: OpTarget;
  field: string;
  line?: string;
  aside?: ReactNode;
  format?: (v: unknown) => string;
  children: ReactNode;
}) {
  const env = useEditorEnv();
  const conflict = target ? conflictOf(env.conflicts, target, field) : undefined;
  return (
    <div className="shc-field">
      <div className="shc-field-head">
        <span className="shc-field-label">{label}</span>
        {aside}
      </div>
      {children}
      <FieldIssues field={field} line={line} />
      {conflict && <ConflictBox conflict={conflict} label={label} format={format} />}
    </div>
  );
}

export interface LowRow {
  key: string;
  label: string;
  value: ReactNode;
  /** 点开后的编辑;缺省 = 只读,不带箭头、点不开 */
  editor?: ReactNode;
  /** 有待处理问题 */
  issue?: boolean;
  /** 有冲突 */
  conflict?: boolean;
}

/** 低频设置:一行一项,点开就地修改,一次只展开一项 */
export function LowList({ rows, title = "设置" }: { rows: readonly LowRow[]; title?: string }) {
  const { viewOnly } = useEditorEnv();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="shc-sec">
      <h4 className="shc-sec-title">{title}</h4>
      <ul className="shc-low">
        {rows.map((r) => {
          const expanded = open === r.key && r.editor !== undefined && !viewOnly;
          return (
            <li key={r.key} className={expanded ? "open" : undefined}>
              {r.editor !== undefined && !viewOnly ? (
                <button type="button" className="shc-low-row" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.key)}>
                  <span className="shc-low-label">{r.label}</span>
                  <span className="shc-low-value">{r.value}</span>
                  {(r.issue || r.conflict) && <span className={`shc-low-dot${r.conflict ? " conflict" : ""}`} aria-label={r.conflict ? "有冲突" : "有待处理问题"} />}
                  <span className="shc-low-chev" aria-hidden>
                    ›
                  </span>
                </button>
              ) : (
                <div className="shc-low-row static">
                  <span className="shc-low-label">{r.label}</span>
                  <span className="shc-low-value">{r.value}</span>
                </div>
              )}
              {expanded && <div className="shc-low-editor">{r.editor}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 中栏的一块 */
export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`shc-sec${className ? ` ${className}` : ""}`}>
      <div className="shc-sec-head">
        <h4 className="shc-sec-title">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * 两栏、三栏的左栏和中栏。左栏上是主体(预览不变淡),下面是低频设置;中栏是高频字段。
 * 改不了的时候(预览恢复点、改译文)设置和字段变淡、不能点;改译文时中栏顶上是这个节点的译文行,可以改。
 * 手机上只看不改(viewOnly):字段本身就换成了文字,不变淡;译文行也不能改。
 */
export function Columns({ body, low, mid, translation }: { body?: ReactNode; low?: ReactNode; mid?: ReactNode; translation?: ReactNode }) {
  const env = useEditorEnv();
  const frozen = env.lockReason !== null && !env.viewOnly;
  return (
    <>
      <div className="shc-col left">
        {body}
        {low !== undefined && (
          <fieldset className={frozen ? "shc-dim" : undefined} disabled={frozen}>
            {low}
          </fieldset>
        )}
      </div>
      {mid !== undefined && (
        <div className="shc-col mid">
          {translation && <fieldset disabled={env.viewOnly}>{translation}</fieldset>}
          <fieldset className={frozen ? "shc-dim" : undefined} disabled={frozen}>
            {mid}
          </fieldset>
        </div>
      )}
    </>
  );
}

/** 改译文时这个节点的译文行(和翻译页是同一批条目、同一个编辑行) */
export function TranslationSection({ units }: { units: readonly LocalizationUnitView[] }) {
  const env = useEditorEnv();
  if (!env.desk) return null;
  return (
    <Section title={`${langName(env.desk.lang)}译文`} className="shc-tr">
      <DeskStatus desk={env.desk} />
      <TranslationRows desk={env.desk} units={units} empty={<p className="shc-hint-text">这里没有要翻译的文字。</p>} />
    </Section>
  );
}
