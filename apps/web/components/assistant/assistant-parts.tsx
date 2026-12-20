"use client";

/**
 * 小秘书面板的小部件(ADR-086,设计稿):头像、正文排版、读取进度、人设选择、历史对话;
 * 第二期(ADR-088)加了面板设置(改动怎么写进作品)和创作备忘。
 */
import { type AssistantMode, type AssistantThread, type PersonaView } from "@actiwave/api";
import { useAssistantPersonas } from "@actiwave/api/react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { AssistantPlacement } from "@/lib/assistant-dock";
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
      <p className="asst-pop-head">更换人设。下面是同一件事的三种说法。</p>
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
  memoCount: number;
  placement: AssistantPlacement;
  onMode: (mode: AssistantMode) => void;
  onMemo: () => void;
  onPlacement: (placement: AssistantPlacement) => void;
}) {
  const places: { id: AssistantPlacement; title: string; text: string }[] = [
    { id: "header", title: "放在顶栏", text: "面板在右侧一列展开。" },
    { id: "float", title: "浮在页面上", text: "点图标在旁边展开,按住能拖到左边或右边;拖回顶栏就放回去。" },
  ];
  const options: { id: AssistantMode; title: string; text: string }[] = [
    { id: "preview", title: "先给我看", text: "改动放在卡片上,你看过点「应用」才写进作品。" },
    {
      id: "direct",
      title: "文字修改直接应用",
      text: "只改文字的一批,在这一轮说完时自动写进作品,卡片上能撤销。加删分镜、改剧情线、删东西和花点数的事仍然先问你。",
    },
  ];
  return (
    <div className="asst-pop asst-settings-menu" role="menu" aria-label="小秘书设置">
      <p className="asst-pop-head">改动怎么写进作品</p>
      {options.map((o) => (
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
      <div className="asst-pop-sep" />
      <p className="asst-pop-head">小秘书的图标</p>
      {places.map((o) => (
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
      <button type="button" role="menuitem" className="asst-pop-row" onClick={onMemo}>
        <span>创作备忘</span>
        <span className="asst-dim">{memoCount ? `${memoCount} 条` : "还没有"}</span>
        <span className="asst-caret" aria-hidden>
          ›
        </span>
      </button>
      <p className="asst-pop-foot">只对你自己生效,随时可以改回来。</p>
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
          小秘书在这部作品里一直遵守的约定,比如「全篇用第二人称」「女主说话不带语气词」。你在对话里说过的长期约定,她也会自己记进来。
        </p>
        <textarea
          value={text}
          rows={8}
          aria-label="创作备忘,一行一条"
          placeholder={"一行一条,比如:\n全篇用第二人称\n女主说话不带语气词"}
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
        <p>新对话会带上这部作品最近一段对话的备忘。改了从下一句起生效。</p>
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
