"use client";
/**
 * 翻译页的一行:左原文(@ 引用显示成小标签;原文改过时标出改了哪里),右译文(直接改)。
 * 改完 ⌘/Ctrl+Enter 保存并跳到下一行(标签类一行写完回车也行),Esc 撤销没存的改动。
 * AI 译的或原文改过的行,看过没问题点「确认」;「AI 重译」只重译这一行。
 */
import { memo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { LocalizationEntry, LocalizationUnitView } from "@actiwave/api";
import { displayWidth, isCjkLang, MENTION_RE, SENTENCE_STRETCH, translationIssues, translationMentions } from "@actiwave/dsl";
import { ROW_STATE_LABEL, rowState } from "@/lib/localization";

export interface MentionInfo {
  /** 引用 token → 实体 id */
  resolve: (token: string) => string | undefined;
  /** 实体 id → 原文名与译名 */
  names: ReadonlyMap<string, { name: string; translated: string | null }>;
}

/** 原文里的 @名字 换成小标签 */
function withMentions(text: string, mark?: (s: string) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  const re = new RegExp(MENTION_RE.source, "g");
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(mark ? mark(text.slice(last, m.index)) : text.slice(last, m.index));
    out.push(
      <span key={`m${m.index}`} className="tr-mention">
        {m[1]}
      </span>,
    );
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(mark ? mark(text.slice(last)) : text.slice(last));
  return out;
}

/** 两段文字的不同之处:去掉相同的开头和结尾,中间就是改动(作者通常只改一处) */
function changedSpan(a: string, b: string): { head: number; tailA: number; tailB: number } {
  const x = [...a];
  const y = [...b];
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  return { head, tailA: x.length - tail, tailB: y.length - tail };
}

function Diff({ text, from, to, tag }: { text: string; from: number; to: number; tag: "ins" | "del" }) {
  const chars = [...text];
  const Tag = tag;
  return (
    <>
      {chars.slice(0, from).join("")}
      {to > from ? <Tag>{chars.slice(from, to).join("")}</Tag> : null}
      {chars.slice(to).join("")}
    </>
  );
}

/** 长度提示:标签按显示宽度(汉字 1,字母 0.5),句子按字数(西文放宽 3 倍);接近上限才显示 */
function lengthHint(unit: LocalizationUnitView, value: string, lang: string): { text: string; over: boolean } | null {
  if (!unit.max || unit.max >= 2000) return null;
  if (unit.form === "sentence") {
    const max = unit.max * (isCjkLang(lang) ? 1 : SENTENCE_STRETCH);
    const n = [...value].length;
    return n >= max * 0.7 ? { text: `${n} / ${max} 字`, over: n > max } : null;
  }
  const widths = unit.form === "list" ? value.split("\n").map((v) => displayWidth(v.trim())) : [displayWidth(value)];
  const w = Math.max(0, ...widths);
  return w >= unit.max * 0.7 ? { text: `${Math.ceil(w * 2) / 2} / ${unit.max} 宽`, over: w > unit.max } : null;
}

const rowsFor = (text: string) => Math.min(10, Math.max(1, text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil([...l].length / 46)), 0)));

export const UnitRow = memo(function UnitRow({
  unit,
  lang,
  mentions,
  busy,
  aiBusy,
  onSave,
  onAi,
  onNext,
}: {
  unit: LocalizationUnitView;
  lang: string;
  mentions: MentionInfo;
  busy: boolean;
  aiBusy: boolean;
  onSave: (entries: LocalizationEntry[]) => Promise<boolean>;
  onAi: (key: string) => void;
  onNext: (key: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const state = rowState(unit);
  const value = draft ?? unit.value ?? "";
  const dirty = draft !== null && draft !== (unit.value ?? "");
  // 没改时用服务端算的问题;改着的时候当场算
  const issues = dirty ? translationIssues(unit, draft, lang, mentions.resolve) : (unit.issues ?? []);
  const length = value ? lengthHint(unit, value, lang) : null;

  // 原文里的 @ 引用:译文里有没有(按实体比,写名字、译名或 id 都算)
  const wanted = [...new Set([...unit.source.matchAll(new RegExp(MENTION_RE.source, "g"))].map((m) => m[1]!))];
  const have = new Set(translationMentions(value).map((t) => mentions.resolve(t) ?? `?${t}`));
  const chips = wanted.map((token) => {
    const id = mentions.resolve(token);
    const name = id ? mentions.names.get(id) : undefined;
    return { token, id, label: name?.translated ?? name?.name ?? token, ok: id ? have.has(id) : have.has(`?${token}`) };
  });

  const insert = (label: string) => {
    const el = area.current;
    const text = `@{${label}}`;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const next = value.slice(0, at) + text + value.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  const save = async (andNext: boolean) => {
    const text = value.trim();
    let ok = true;
    if (dirty) ok = await onSave([{ key: unit.key, value: text || null }]);
    else if (unit.value && (state === "ai" || state === "stale" || state === "inherited"))
      ok = await onSave([{ key: unit.key, value: unit.value, origin: unit.origin ?? "human", reviewed: true }]);
    if (!ok) return;
    setDraft(null);
    if (andNext) onNext(unit.key);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      setDraft(null);
      return;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey || unit.form === "label")) {
      e.preventDefault();
      void save(true);
    }
  };

  const stale = state === "stale" && unit.was !== undefined;
  const span = stale ? changedSpan(unit.was!, unit.source) : null;
  const canConfirm = !dirty && Boolean(unit.value) && (state === "ai" || state === "stale" || state === "inherited");

  return (
    <div className={`tr-row ${state}${dirty ? " dirty" : ""}`} data-key={unit.key}>
      <div className="tr-src">
        <span className="tr-label">{unit.label}</span>
        <p className="tr-text" lang="zh">
          {span ? <Diff text={unit.source} from={span.head} to={span.tailB} tag="ins" /> : withMentions(unit.source)}
        </p>
        {stale ? (
          <p className="tr-was">
            <span>翻译时的原文</span>
            <Diff text={unit.was!} from={span!.head} to={span!.tailA} tag="del" />
          </p>
        ) : null}
      </div>
      <div className="tr-dst">
        <textarea
          ref={area}
          lang={lang}
          value={value}
          rows={rowsFor(value || unit.source)}
          placeholder={state === "missing" ? "还没译,写在这里" : ""}
          aria-label={`${unit.label}的译文`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        <div className="tr-foot">
          <span className={`tr-state ${state}`}>{dirty ? "改了没存" : ROW_STATE_LABEL[state]}</span>
          {chips.map((c) => (
            <button
              key={c.token}
              type="button"
              className={`tr-chip${c.ok ? " ok" : ""}`}
              title={c.ok ? "译文里有这个引用" : "译文里缺这个引用,点一下插到光标处"}
              disabled={c.ok || busy}
              onClick={() => insert(c.label)}
            >
              @{c.label}
            </button>
          ))}
          {length ? <span className={`tr-length${length.over ? " over" : ""}`}>{length.text}</span> : null}
          {issues.map((i) => (
            <span key={i.code} className="tr-issue">
              {i.message}
            </span>
          ))}
          <span className="tr-actions">
            {dirty ? (
              <>
                <button type="button" className="graph-btn" disabled={busy} onClick={() => setDraft(null)}>
                  撤销
                </button>
                <button type="button" className="graph-btn primary" disabled={busy} onClick={() => void save(false)}>
                  保存
                </button>
              </>
            ) : canConfirm ? (
              <button type="button" className="graph-btn primary" disabled={busy} title="看过没问题(⌘/Ctrl+Enter 确认并跳到下一条)" onClick={() => void save(false)}>
                {state === "stale" ? "仍然适用" : "确认"}
              </button>
            ) : null}
            <button type="button" className="graph-btn" disabled={busy || aiBusy || dirty} onClick={() => onAi(unit.key)}>
              {aiBusy ? "AI 译中…" : unit.value ? "AI 重译" : "AI 译这条"}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
});
