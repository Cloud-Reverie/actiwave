"use client";

/**
 * 小秘书面板的小部件(ADR-086,设计稿):头像、正文排版、读取进度、人设选择、历史对话。
 */
import { PERSONAS, PERSONA_IDS, type AssistantThread, type Persona, type PersonaId } from "@actiwave/api";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { blocks, toolsLine, type Inline, type ToolRow } from "@/lib/assistant-view";

/** 占位头像:人设的单字(正式头像第一期起换) */
export function PersonaAvatar({ persona, size = 28 }: { persona: Persona; size?: number }) {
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

/** 换人设:同一件事的三种说法 */
export function PersonaMenu({ current, onPick, busy }: { current: PersonaId; onPick: (id: PersonaId) => void; busy: boolean }) {
  return (
    <div className="asst-pop asst-persona-menu" role="menu" aria-label="换一种说话方式">
      <p className="asst-pop-head">换一种说话方式。下面是同一件事的三种说法</p>
      {PERSONA_IDS.map((id) => {
        const p = PERSONAS[id];
        return (
          <button key={id} type="button" role="menuitemradio" aria-checked={id === current} disabled={busy} className={`asst-persona${id === current ? " current" : ""}`} onClick={() => onPick(id)}>
            <PersonaAvatar persona={p} size={44} />
            <span className="asst-persona-text">
              <span className="asst-persona-name">
                {p.name} <span className="asst-latin">{p.latin}</span>
              </span>
              <span className="asst-persona-tag">{p.tagline}</span>
              <span className="asst-persona-sample">「{p.sample}」</span>
            </span>
            {id === current && (
              <span className="asst-persona-check">
                <Check />
              </span>
            )}
          </button>
        );
      })}
      <p className="asst-pop-foot">只影响措辞。能力和确认规则完全一样;换了之后从下一轮生效。</p>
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
}: {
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
        <h3>这部作品里的对话</h3>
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
          <p className="row-sub">还没有对话</p>
        )}
      </div>
      <p className="asst-history-foot">对话跟着作品保存,删除作品时一并删除;也可以单独移走某一段。</p>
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
              从列表移走
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
