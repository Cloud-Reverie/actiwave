"use client";

/**
 * 小秘书的改动卡片和提问卡片(ADR-087,设计稿「卡片」一张):
 * - 改动卡片:一轮结束、有暂存改动时出现。按分镜、设定条目、作品信息分组,每项标「原」「改」,不用红绿;
 *   待应用时可以放弃、再改改、应用;应用前发现冲突时一项都不写,列出冲突项(原 / 今),可以跳过它们应用其余,或让小秘书按最新内容重做;
 *   已应用后收成每组一行,可以撤销这一轮;撤销时之后被改过的项逐项选「还原成应用前的」或「保留现在的」。
 * - 提问卡片:小秘书拿不准时给两到四个选项,点一个就当作回答;也可以直接打字。
 * 操作按钮的底栏贴在面板底部(卡片比面板高时也看得到)。
 */
import Link from "next/link";
import { useState } from "react";
import { ApiError } from "@actiwave/api/client";
import type { AssistantAsk, AssistantChange, AssistantChangeset, AssistantThreadDetail } from "@actiwave/api";
import {
  assistantThreadKey,
  useAssistantApplyChangeset,
  useAssistantDiscardChangeset,
  useAssistantUndoChangeset,
  useCreatorCodex,
} from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import { cardStatus, changeLabel, GROUP_KIND, groupChanges, groupSummary, type ChangeGroupView } from "@/lib/assistant-view";
import { hasUnsavedDrafts } from "@/lib/unsaved-changes";

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "出错了,请重试");
const clock = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function Glyph({ name }: { name: "shot" | "codex" | "project" | "graph" | "l10n" | "chev-down" | "chev-right" | "out" | "undo" | "alert" | "check" }) {
  const common = { viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "shot":
      return (
        <svg {...common}>
          <rect x="2" y="4.5" width="12" height="9" rx="1.5" />
          <path d="m2.5 4.5 2-2.5M6.5 4.5l2-2.5M10.5 4.5l2-2.5" />
        </svg>
      );
    case "codex":
      return (
        <svg {...common}>
          <circle cx="8" cy="5.5" r="2.5" />
          <path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
        </svg>
      );
    case "project":
      return (
        <svg {...common}>
          <path d="M3.5 2.5h6l3 3v8h-9Z" />
          <path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5" />
        </svg>
      );
    case "graph":
      return (
        <svg {...common}>
          <circle cx="3.5" cy="8" r="1.5" />
          <circle cx="12.5" cy="4" r="1.5" />
          <circle cx="12.5" cy="12" r="1.5" />
          <path d="M5 7.3 11 4.7M5 8.7l6 2.6" />
        </svg>
      );
    case "l10n":
      return (
        <svg {...common}>
          <path d="M2.5 4h6M5.5 2.5V4c0 3-1.5 5-3 6M4 7c.8 1.4 2 2.4 3.5 3" />
          <path d="m8.5 13.5 2.5-6 2.5 6M9.3 11.6h3.4" />
        </svg>
      );
    case "chev-down":
      return (
        <svg {...common}>
          <path d="m4 6 4 4 4-4" />
        </svg>
      );
    case "chev-right":
      return (
        <svg {...common}>
          <path d="m6 4 4 4-4 4" />
        </svg>
      );
    case "out":
      return (
        <svg {...common}>
          <path d="M6 3.5h6.5V10M12.5 3.5 4 12" />
        </svg>
      );
    case "undo":
      return (
        <svg {...common}>
          <path d="M5.5 3 2.5 6l3 3" />
          <path d="M2.5 6h7a4 4 0 0 1 0 8H7" />
        </svg>
      );
    case "alert":
      return (
        <svg {...common}>
          <path d="M8 2.5 14 13H2Z" />
          <path d="M8 6.5v3M8 11.3v.2" />
        </svg>
      );
    case "check":
      return (
        <svg {...common} strokeWidth={2.2}>
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      );
  }
}

/** 一行「原」「改」(或「前」「今」「加」「删」) */
function DiffRow({ tag, text, kind }: { tag: string; text: string; kind: "old" | "new" | "plain-old" }) {
  return (
    <div className={`asst-diff-row ${kind}`}>
      <span className="asst-diff-tag">{tag}</span>
      <span className="asst-diff-text">{text}</span>
    </div>
  );
}

function ItemDiff({ item }: { item: AssistantChange }) {
  return (
    <div className="asst-diff-item">
      <div className="asst-diff-label">{changeLabel(item)}</div>
      {item.kind === "move" ? (
        <DiffRow tag="挪" text={[item.before, item.after].filter(Boolean).join(" → ")} kind="new" />
      ) : (
        <>
          {item.before !== null && <DiffRow tag={item.after === null ? "删" : "原"} text={item.before} kind="old" />}
          {item.after !== null && <DiffRow tag={item.before === null ? "加" : "改"} text={item.after} kind="new" />}
        </>
      )}
      {item.notes.map((n) => (
        <p key={n} className="asst-diff-note">
          {n}
        </p>
      ))}
    </div>
  );
}

/** 去编辑器看这一组:分镜页、人物与场景(按条目的类型)、作品概览 */
function useGroupHref(projectId: string, groups: ChangeGroupView[]) {
  const needCodex = groups.some((g) => g.res === "codex");
  const codex = useCreatorCodex(needCodex ? projectId : "");
  return (g: ChangeGroupView): string => {
    const base = `/create/projects/${projectId}`;
    if (g.res === "shot") return `${base}/graph/shot/${encodeURIComponent(g.id)}`;
    if (g.res === "project") return `${base}/overview`;
    if (g.res === "graph") return `${base}/graph?${new URLSearchParams({ storyline: g.id })}`;
    if (g.res === "l10n") return `${base}/translate?${new URLSearchParams({ lang: g.id })}`;
    const type = codex.data?.entities.find((e) => e.slug === g.id)?.type ?? "character";
    return `${base}/codex?${new URLSearchParams({ type, entity: g.id })}`;
  };
}

function GroupHead({ g, href, open, onToggle, right }: { g: ChangeGroupView; href: string; open?: boolean; onToggle?: () => void; right?: React.ReactNode }) {
  return (
    <div className="asst-group-head">
      {onToggle ? (
        <button type="button" className="asst-group-toggle" aria-expanded={open} onClick={onToggle}>
          <Glyph name={open ? "chev-down" : "chev-right"} />
          <Glyph name={g.res} />
          <span className="asst-dim">{GROUP_KIND[g.res]}</span>
          <strong>{g.title}</strong>
        </button>
      ) : (
        <span className="asst-group-toggle static">
          <Glyph name={g.res} />
          <span className="asst-dim">{GROUP_KIND[g.res]}</span>
          <strong>{g.title}</strong>
        </span>
      )}
      <span className="asst-spacer" />
      {right ?? (
        <Link className="asst-link" href={href}>
          去编辑器查看
          <Glyph name="out" />
        </Link>
      )}
    </div>
  );
}

function PendingGroups({ groups, href }: { groups: ChangeGroupView[]; href: (g: ChangeGroupView) => string }) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  return (
    <>
      {groups.map((g) => {
        const open = !closed.has(g.key);
        return (
          <div key={g.key} className="asst-group">
            <GroupHead
              g={g}
              href={href(g)}
              open={open}
              onToggle={() =>
                setClosed((s) => {
                  const next = new Set(s);
                  if (open) next.add(g.key);
                  else next.delete(g.key);
                  return next;
                })
              }
              right={open ? undefined : <span className="asst-dim">{g.items.length} 项</span>}
            />
            {open && g.items.map((item) => <ItemDiff key={item.id} item={item} />)}
          </div>
        );
      })}
    </>
  );
}

/** 已应用、已撤销:每组一行 */
function SummaryRows({ groups, href }: { groups: ChangeGroupView[]; href: (g: ChangeGroupView) => string }) {
  return (
    <div className="asst-summary-rows">
      {groups.map((g) => (
        <div key={g.key} className="asst-summary-row">
          <Glyph name={g.res} />
          <span className="asst-dim">{GROUP_KIND[g.res]}</span>
          <strong>{g.title}</strong>
          <span className="asst-dim asst-summary-what">{groupSummary(g.items)}</span>
          <span className="asst-spacer" />
          <Link className="asst-link" href={href(g)}>
            查看
            <Glyph name="out" />
          </Link>
        </div>
      ))}
    </div>
  );
}

function Notice({ children, tone = "warning" }: { children: React.ReactNode; tone?: "warning" | "info" }) {
  return (
    <div className={`asst-notice ${tone}`}>
      <Glyph name="alert" />
      <span>{children}</span>
    </div>
  );
}

/** 冲突项(应用前)或撤销冲突项:「原 / 前」是小秘书改之前的,「今」是现在的 */
/** 冲突的一项:「原」/「前」都是小秘书改之前的内容(应用时对比用、撤销时要还原成的样子),「今」是现在作品里的 */
function ConflictItem({ item, oldTag }: { item: AssistantChange; oldTag: "原" | "前" }) {
  const old = item.before;
  return (
    <div className="asst-diff-item">
      <div className="asst-conflict-head">
        <Glyph name={item.group.res} />
        <span className="asst-dim">{GROUP_KIND[item.group.res]}</span>
        <strong>{item.group.title}</strong>
        <span className="asst-dim">{changeLabel(item)}</span>
      </div>
      {item.state === "rejected" || item.state === "missing" ? (
        <p className="asst-diff-note">{item.reason ?? "这一处已经不在了"}</p>
      ) : (
        <>
          {old !== null && <DiffRow tag={oldTag} text={old} kind="plain-old" />}
          <DiffRow tag="今" text={item.current ?? "(已清空)"} kind="new" />
        </>
      )}
    </div>
  );
}

export function ChangesetCard({
  cs,
  projectId,
  running,
  onSend,
  onRefine,
}: {
  cs: AssistantChangeset;
  projectId: string;
  /** 这个对话还有一轮在进行(卡片的按钮先停用) */
  running: boolean;
  /** 替用户说一句(按最新内容重做) */
  onSend: (text: string) => void;
  /** 再改改:把输入框交给用户 */
  onRefine: () => void;
}) {
  const qc = useQueryClient();
  const apply = useAssistantApplyChangeset();
  const discard = useAssistantDiscardChangeset();
  const undo = useAssistantUndoChangeset();
  const [error, setError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const groups = groupChanges(cs.items);
  const href = useGroupHref(projectId, groups);
  const status = cardStatus(cs, clock);
  const busy = running || apply.isPending || discard.isPending || undo.isPending;
  const vars = { id: cs.id, threadId: cs.threadId, projectId };

  /** 先把返回的卡片放进对话详情,不等重新拉取 */
  const put = (next: AssistantChangeset) =>
    qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(cs.threadId), (old) =>
      old ? { ...old, changesets: old.changesets.map((c) => (c.id === next.id ? next : c)) } : old,
    );
  /** 页面上还有没保存的修改时先提醒一次,再点才执行 */
  const guarded = (run: () => void) => {
    if (!unsaved && hasUnsavedDrafts()) {
      setUnsaved(true);
      return;
    }
    setUnsaved(false);
    setError(null);
    run();
  };
  const doApply = (skipConflicts?: boolean) =>
    guarded(() =>
      apply.mutate({ ...vars, ...(skipConflicts ? { skipConflicts } : {}) }, { onSuccess: (r) => put(r.changeset), onError: (e) => setError(errorText(e)) }),
    );
  const doUndo = (decisions?: Record<string, "restore" | "keep">) =>
    guarded(() => undo.mutate({ ...vars, ...(decisions ? { decisions } : {}) }, { onSuccess: (r) => put(r.changeset), onError: (e) => setError(errorText(e)) }));
  const doDiscard = () => {
    setError(null);
    discard.mutate(vars, { onSuccess: put, onError: (e) => setError(errorText(e)) });
  };

  const blocked = cs.items.filter((i) => i.state === "conflict" || i.state === "rejected");
  const undoBlocked = cs.items.filter((i) => i.state === "undo_conflict");
  const ready = cs.items.length - blocked.length;
  let body: React.ReactNode;
  let foot: React.ReactNode = null;

  if (cs.status === "pending" && blocked.length) {
    body = (
      <div className="asst-card-pad">
        <Notice>应用前发现 {blocked.length} 项已经被改过,这一批先没有写入。</Notice>
        {blocked.map((item) => (
          <ConflictItem key={item.id} item={item} oldTag="原" />
        ))}
      </div>
    );
    foot = (
      <>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={doDiscard}>
          放弃
        </button>
        <span className="asst-spacer" />
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onSend("冲突的那几处按最新内容重做一下")}>
          按最新内容重做
        </button>
        {ready > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => doApply(true)}>
            {blocked.length > 1 ? "跳过它们" : "跳过它"},应用其余 {ready} 项
          </button>
        )}
      </>
    );
  } else if (cs.status === "pending") {
    body = <PendingGroups groups={groups} href={href} />;
    foot = (
      <>
        {cs.issues.length ? (
          <span className="asst-issues" title={cs.issues.join("\n")}>
            <Glyph name="alert" />
            带出 {cs.issues.length} 个问题
          </span>
        ) : (
          <span className="asst-ok">
            <Glyph name="check" />
            校验通过
          </span>
        )}
        <span className="asst-spacer" />
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={doDiscard}>
          放弃
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onRefine}>
          再改改
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => doApply()}>
          {unsaved ? "仍然应用" : "应用"}
        </button>
      </>
    );
  } else if (cs.status === "applied" && undoBlocked.length) {
    const done = cs.items.filter((i) => i.state === "undone").length;
    body = (
      <div className="asst-card-pad">
        {done > 0 && <p className="asst-card-text">{done} 项已还原成应用前的内容。</p>}
        <Notice>还有 {undoBlocked.length} 项在应用之后被改过,先没有动,等你决定。</Notice>
        {undoBlocked.map((item) => (
          <div key={item.id} className="asst-undo-item">
            <ConflictItem item={item} oldTag="前" />
            <div className="asst-undo-actions">
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => doUndo({ [item.id]: "restore" })}>
                还原成应用前的
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => doUndo({ [item.id]: "keep" })}>
                保留现在的
              </button>
            </div>
          </div>
        ))}
        <p className="asst-card-hint">「前」是这一批应用前的内容,「今」是现在的样子。撤销只还原这一批改过的地方,不会碰你在别处做的修改。</p>
      </div>
    );
  } else if (cs.status === "applied") {
    const skipped = cs.items.filter((i) => i.state === "skipped").length;
    const locked = cs.items.find((i) => i.state === "locked");
    body = (
      <>
        <SummaryRows groups={groupChanges(cs.items.filter((i) => i.state !== "skipped"))} href={href} />
        {skipped > 0 && <p className="asst-card-note">{skipped} 项因为和最新内容对不上,跳过了,没有写入。</p>}
      </>
    );
    foot = (
      <>
        <span className="asst-card-foot-text">{locked ? (locked.reason ?? "系统升级后不能再撤销") : cs.undoable ? "已写入作品 · 可以撤销" : "已写入作品"}</span>
        <span className="asst-spacer" />
        {cs.undoable && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => doUndo()}>
            <Glyph name="undo" />
            撤销这一批
          </button>
        )}
      </>
    );
  } else if (cs.status === "undone") {
    const kept = cs.items.filter((i) => i.state === "kept" || i.state === "missing").length;
    body = (
      <>
        <SummaryRows groups={groups} href={href} />
        <p className="asst-card-note">已还原成应用前的内容{kept ? `,其中 ${kept} 项保留了后来的修改` : ""}。</p>
      </>
    );
  } else {
    const reason = cs.items.find((i) => i.reason)?.reason;
    body = <p className="asst-card-note">这一批修改没有写进作品{reason ? `:${reason}` : "。"}</p>;
  }

  return (
    <section className={`asst-card${cs.status === "discarded" ? " faded" : ""}`} aria-label="改动">
      <header className="asst-card-head">
        <strong>改动</strong>
        <span className="asst-dim">{cs.items.length} 项</span>
        <span className="asst-spacer" />
        <span className={`asst-pill ${status.tone}`}>{status.label}</span>
      </header>
      {body}
      {unsaved && <p className="asst-card-warn">页面上还有没保存的修改。先保存(或等自动保存完成)再操作,免得互相覆盖;确定要继续就再点一次。</p>}
      {error && (
        <p className="asst-card-warn" role="alert">
          {error}
        </p>
      )}
      {running && cs.status === "pending" && <p className="asst-card-hint">小秘书还在改,这一轮结束后再应用。</p>}
      {foot && <footer className="asst-card-foot">{foot}</footer>}
    </section>
  );
}

/** 提问卡片:点一个选项就当作回答;已经回答过(或不是最后一问)只显示 */
export function QuestionCard({ ask, active, busy, onAnswer }: { ask: AssistantAsk; active: boolean; busy: boolean; onAnswer: (text: string) => void }) {
  return (
    <section className="asst-card" aria-label="需要你定">
      <header className="asst-card-head">
        <strong>需要你定</strong>
        <span className="asst-spacer" />
        <span className={`asst-pill ${active ? "info" : "muted"}`}>{active ? "等你回答" : "已回答"}</span>
      </header>
      <div className="asst-card-pad">
        <p className="asst-question">{ask.question}</p>
        {ask.options.map((o) => (
          <button key={o} type="button" className="asst-option" disabled={!active || busy} onClick={() => onAnswer(o)}>
            <span className="asst-option-dot" aria-hidden />
            <span>{o}</span>
          </button>
        ))}
        {active && <p className="asst-card-hint">也可以直接在下面打字回答。</p>}
      </div>
    </section>
  );
}
