"use client";

/**
 * 小秘书面板的小部件(ADR-086,设计稿):头像、正文排版、读取进度、人设选择、历史对话;
 * 第二期(ADR-088)加了面板设置(改动怎么写进作品)和创作备忘。
 */
import { type AssistantMode, type AssistantThread, type PersonaView } from "@actiwave/api";
import { useAssistantPersonas } from "@actiwave/api/react";
import { categoryLabel, wikiHref, type WikiMeta } from "@actiwave/wiki/meta";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { IconBook, IconExternal } from "@/components/icons";
import { PLACEMENTS, type AssistantPlacement } from "@/lib/assistant-dock";
import { blocks, MEMO_LINE_MAX, MEMO_MAX_LINES, memoLines, memoProblem, toolsLine, type Inline, type ToolRow } from "@/lib/assistant-view";

/** 头像:人设的单字和底色(预置人设和自定义人设一样) */
export function PersonaAvatar({ persona, size = 28 }: { persona: Pick<PersonaView, "glyph" | "color">; size?: number }) {
  return (
    <span className="asst-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.5), background: persona.color }} aria-hidden>
      {persona.glyph}
    </span>
  );
}

function InlineText({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.t === "strong" ? <strong key={i}>{p.v}</strong> : p.t === "code" ? <code key={i}>{p.v}</code> : <span key={i}>{p.v}</span>,
      )}
    </>
  );
}

/** 助手正文:段落、列表、表格、加粗;不解析 HTML */
export function RichText({ text, streaming }: { text: string; streaming?: boolean }) {
  const list = blocks(text);
  return (
    <div className={`asst-rich${streaming ? " streaming" : ""}`}>
      {list.map((b, i) => {
        switch (b.t) {
          case "h":
            return (
              <p key={i} className="asst-rich-h">
                <InlineText parts={b.v} />
              </p>
            );
          case "ul":
          case "ol": {
            const Tag = b.t;
            return (
              <Tag key={i}>
                {b.items.map((it, j) => (
                  <li key={j}>
                    <InlineText parts={it} />
                  </li>
                ))}
              </Tag>
            );
          }
          case "table":
            return (
              <div key={i} className="asst-rich-table">
                <table>
                  {b.head && (
                    <thead>
                      <tr>
                        {b.rows[0]!.map((cell, k) => (
                          <th key={k}>
                            <InlineText parts={cell} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {b.rows.slice(b.head ? 1 : 0).map((row, j) => (
                      <tr key={j}>
                        {row.map((cell, k) => (
                          <td key={k}>
                            <InlineText parts={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return (
              <p key={i}>
                <InlineText parts={b.v} />
              </p>
            );
        }
      })}
    </div>
  );
}

/** 回答用到了哪几篇 Wiki;在 Wiki 里直接过去,在别的页面另开一页,不打断手上的事 */
export function SourceCards({ sources, inWiki, onOpen }: { sources: WikiMeta[]; inWiki: boolean; onOpen?: () => void }) {
  if (!sources.length) return null;
  return (
    <div className="asst-sources">
      <span>出自 Wiki</span>
      {sources.map((s) => (
        <Link key={s.slug} href={wikiHref(s.slug)} target={inWiki ? undefined : "_blank"} onClick={onOpen}>
          <i>
            <IconBook size={15} />
          </i>
          <span>
            <b>{s.title}</b>
            <small>{categoryLabel(s.category)}</small>
          </span>
          {!inWiki && <IconExternal size={14} />}
        </Link>
      ))}
    </div>
  );
}

const Check = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);
const Cross = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
  </svg>
);
export const Spinner = () => <span className="asst-spin" aria-hidden />;

/** 读取进度:进行中逐条显示;结束后收成一行,点开看每一次读了什么 */
export function ToolList({ rows, running }: { rows: ToolRow[]; running: boolean }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  const expanded = running || open;
  return (
    <div className="asst-tools">
      {!running && (
        <button type="button" className="asst-tools-line" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className={rows.some((r) => r.isError) ? "asst-tool-icon warn" : "asst-tool-icon ok"}>{rows.some((r) => r.isError) ? <Cross /> : <Check />}</span>
          <span>{toolsLine(rows)}</span>
          <span className="asst-caret" aria-hidden>
            {open ? "⌃" : "›"}
          </span>
        </button>
      )}
      {expanded && (
        <ul className="asst-tool-rows">
          {rows.map((r) => (
            <Fragment key={r.callId}>
              {r.note && !running && <li className="asst-tool-note">{r.note}</li>}
              <li className={r.done ? (r.isError ? "err" : "done") : "busy"}>
                <span className="asst-tool-icon">{r.done ? r.isError ? <Cross /> : <Check /> : <Spinner />}</span>
                <span className="asst-tool-text">{r.done && r.summary ? r.summary : r.label}</span>
              </li>
            </Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 点到外面或按 Esc 关掉弹出层 */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, close]);
  return ref;
}

/** 换人设:第一组是预置的三位(同一件事的三种说法),第二组是自己建的;去小秘书区新建、编辑 */
export function PersonaMenu({ current, onPick, busy }: { current: string; onPick: (id: string) => void; busy: boolean }) {
  const personas = useAssistantPersonas();
  const custom = personas.data?.custom.map((c) => c.view) ?? [];
  const row = (p: PersonaView) => (
    <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === current} disabled={busy} className={`asst-persona${p.id === current ? " current" : ""}`} onClick={() => onPick(p.id)}>
      <PersonaAvatar persona={p} size={44} />
      <span className="asst-persona-text">
        <span className="asst-persona-name">
          {p.name} {p.latin && <span className="asst-latin">{p.latin}</span>}
        </span>
        <span className="asst-persona-tag">{p.tagline}</span>
        {p.sample && <span className="asst-persona-sample">「{p.sample}」</span>}
      </span>
      {p.id === current && (
        <span className="asst-persona-check">
          <Check />
        </span>
      )}
    </button>
  );
  return (
    <div className="asst-pop asst-persona-menu" role="menu" aria-label="更换人设">
      <p className="asst-pop-head">更换人设。以下为同一内容的三种表述。</p>
      {(personas.data?.presets ?? []).map(row)}
      {custom.length > 0 && (
        <>
          <p className="asst-pop-head asst-pop-sub">自定义人设</p>
          {custom.map(row)}
        </>
      )}
      <p className="asst-pop-foot">
        人设只影响措辞，能力和确认规则完全一致；更换后从下一轮生效。<Link href="/assistant/persona">管理人设</Link>
      </p>
    </div>
  );
}

/** 面板设置:改动怎么写进作品(先给我看 / 文字修改直接应用),和创作备忘的入口 */
export function SettingsMenu({
  mode,
  busy,
  memoCount,
  placement,
  onMode,
  onMemo,
  onPlacement,
}: {
  mode: AssistantMode;
  busy: boolean;
  /** 创作备忘有几条;不在作品里时为 null,菜单里没有备忘 */
  memoCount: number | null;
  placement: AssistantPlacement;
  onMode: (mode: AssistantMode) => void;
  onMemo: () => void;
  onPlacement: (placement: AssistantPlacement) => void;
}) {
  const options: { id: AssistantMode; title: string; text: string }[] = [
    { id: "preview", title: "先预览，确认后应用", text: "改动先在卡片中展示，确认后再写入作品。" },
    {
      id: "direct",
      title: "文字修改直接应用",
      text: "仅修改文字的一批在本轮结束时自动写入作品，可在卡片中撤销。增删分镜、修改剧情线、删除内容及消耗点数的操作仍需确认。",
    },
  ];
  return (
    <div className="asst-pop asst-settings-menu" role="menu" aria-label="小秘书设置">
      {memoCount !== null && <p className="asst-pop-head">改动生效方式</p>}
      {(memoCount !== null ? options : []).map((o) => (
        <button
          key={o.id}
          type="button"
          role="menuitemradio"
          aria-checked={mode === o.id}
          disabled={busy}
          className={`asst-mode${mode === o.id ? " current" : ""}`}
          onClick={() => onMode(o.id)}
        >
          <span className="asst-mode-radio" aria-hidden />
          <span className="asst-mode-text">
            <strong>{o.title}</strong>
            <span>{o.text}</span>
          </span>
        </button>
      ))}
      {memoCount !== null && <div className="asst-pop-sep" />}
      <p className="asst-pop-head">图标位置</p>
      {PLACEMENTS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="menuitemradio"
          aria-checked={placement === o.id}
          className={`asst-mode${placement === o.id ? " current" : ""}`}
          onClick={() => onPlacement(o.id)}
        >
          <span className="asst-mode-radio" aria-hidden />
          <span className="asst-mode-text">
            <strong>{o.title}</strong>
            <span>{o.text}</span>
          </span>
        </button>
      ))}
      <div className="asst-pop-sep" />
      {memoCount !== null && (
        <button type="button" role="menuitem" className="asst-pop-row" onClick={onMemo}>
          <span>创作备忘</span>
          <span className="asst-dim">{memoCount ? `${memoCount} 条` : "暂无"}</span>
          <span className="asst-caret" aria-hidden>
            ›
          </span>
        </button>
      )}
      <p className="asst-pop-foot">
        仅对你本人生效，可随时更改。<Link href="/assistant/settings">更多设置</Link>
      </p>
    </div>
  );
}

/** 创作备忘:小秘书在这部作品里一直遵守的约定,一行一条 */
export function MemoView({ memo, saving, error, onSave, onBack }: { memo: string; saving: boolean; error: string | null; onSave: (memo: string) => void; onBack: () => void }) {
  const [text, setText] = useState(() => memoLines(memo).join("\n"));
  // 对话里小秘书刚记了新的一条:没在改的话跟着换
  const [base, setBase] = useState(memo);
  if (memo !== base) {
    if (memoLines(text).join("\n") === memoLines(base).join("\n")) setText(memoLines(memo).join("\n"));
    setBase(memo);
  }
  const problem = memoProblem(text);
  const count = memoLines(text).length;
  const changed = memoLines(text).join("\n") !== memoLines(memo).join("\n");
  return (
    <div className="asst-memo">
      <div className="asst-history-head">
        <h3>创作备忘</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          返回对话
        </button>
      </div>
      <div className="asst-memo-body">
        <p className="asst-memo-intro">
          小秘书在这部作品中始终遵守的约定，例如「全篇用第二人称」「女主说话不带语气词」。你在对话中提出的长期约定，小秘书也会自动记录。
        </p>
        <textarea
          value={text}
          rows={8}
          aria-label="创作备忘，一行一条"
          placeholder={"一行一条，例如：\n全篇用第二人称\n女主说话不带语气词"}
          onChange={(e) => setText(e.target.value)}
        />
        <p className={`asst-memo-count${problem ? " bad" : ""}`}>
          {problem ?? `${count} / ${MEMO_MAX_LINES} 条 · 每条 ${MEMO_LINE_MAX} 字以内`}
        </p>
        {error && (
          <p className="asst-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="asst-memo-foot">
        <p>备忘对这部作品的所有对话生效，修改后从下一轮起适用。</p>
        <div className="asst-memo-actions">
          <button type="button" className="btn btn-ghost btn-sm" disabled={saving || !changed} onClick={() => setText(memoLines(memo).join("\n"))}>
            还原
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={saving || !changed || !!problem} onClick={() => onSave(memoLines(text).join("\n"))}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const hhmm = (d: Date) => d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

/** 历史对话里的时间:刚刚 / 今天 14:20 / 昨天 21:40 / 12 月 14 日 */
export function threadTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return "刚刚";
  if (sameDay(d, now)) return hhmm(d);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return `昨天 ${hhmm(d)}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** 这部作品里的对话:今天 / 更早,点一条切过去 */
export function HistoryView({
  threads,
  loading,
  current,
  onPick,
  onNew,
  onRemove,
  inWork,
}: {
  /** 在作品里:只列这部作品的;不在作品里:只列问平台问题的 */
  inWork: boolean;
  threads: AssistantThread[];
  loading: boolean;
  current: string | null;
  onPick: (id: string) => void;
  onNew: () => void;
  onRemove: (id: string) => void;
}) {
  const now = new Date();
  const today = threads.filter((t) => sameDay(new Date(t.updatedAt), now));
  const earlier = threads.filter((t) => !sameDay(new Date(t.updatedAt), now));
  const group = (label: string, list: AssistantThread[]): ReactNode =>
    list.length > 0 && (
      <div className="asst-history-group">
        <p className="asst-history-label">{label}</p>
        {list.map((t) => (
          <HistoryItem key={t.id} thread={t} current={t.id === current} onPick={() => onPick(t.id)} onRemove={() => onRemove(t.id)} now={now} />
        ))}
      </div>
    );
  return (
    <div className="asst-history">
      <div className="asst-history-head">
        <h3>{inWork ? "这部作品里的对话" : "问平台问题的对话"}</h3>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onNew}>
          ＋ 新对话
        </button>
      </div>
      <div className="asst-history-list">
        {loading ? (
          <p className="row-sub">读取中…</p>
        ) : threads.length ? (
          <>
            {group("今天", today)}
            {group("更早", earlier)}
          </>
        ) : (
          <p className="row-sub">暂无对话</p>
        )}
      </div>
      <p className="asst-history-foot">
        {inWork
          ? "对话随作品保存，删除作品时一并删除；也可单独归档某段对话，归档的对话在「小秘书 · 对话」中查看。"
          : "每部作品里的对话，打开那部作品就能看到；归档的对话在「小秘书 · 对话」中查看。"}
      </p>
    </div>
  );
}

function HistoryItem({ thread, current, onPick, onRemove, now }: { thread: AssistantThread; current: boolean; onPick: () => void; onRemove: () => void; now: Date }) {
  const [menu, setMenu] = useState(false);
  const ref = useDismiss(menu, () => setMenu(false));
  return (
    <div className={`asst-history-item${current ? " current" : ""}`}>
      <button type="button" className="asst-history-pick" onClick={onPick} aria-current={current || undefined}>
        <span className="asst-history-title">{thread.title || "新对话"}</span>
        <span className="row-sub">{threadTime(thread.updatedAt, now)}</span>
      </button>
      <div className="asst-history-more" ref={ref}>
        <button type="button" className="asst-icon-btn" aria-label={`「${thread.title || "新对话"}」的更多操作`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
          ⋯
        </button>
        {menu && (
          <div className="asst-pop asst-history-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                onRemove();
              }}
            >
              归档
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
