"use client";

/**
 * 小秘书的改动卡片和提问卡片(ADR-087,设计稿「卡片」一张):
 * - 改动卡片:一轮结束、有暂存改动时出现。按分镜、设定条目、作品信息分组,每项标「原」「改」,不用红绿;
 *   待应用时可以放弃、再改改、应用;应用前发现冲突时一项都不写,列出冲突项(原 / 今),可以跳过它们应用其余,或让小秘书按最新内容重做;
 *   已应用后收成每组一行,可以撤销这一轮;撤销时之后被改过的项逐项选「还原成应用前的」或「保留现在的」。
 * - 提问卡片:小秘书拿不准时给两到四个选项,点一个就当作回答;也可以直接打字。
 * - 第二期(ADR-088):删除类的项在卡片里单独标出;「直接应用」自动写入的卡片标「已直接应用」,照样能撤销;
 *   确认卡(批量补翻)写明条数、预估点数、扣哪个额度池和余额,点确认才执行,执行中显示进度,结束后显示结果。
 * - 第三期(ADR-089):生成卡(出首帧、生成视频、配音)逐项列出会不会生成,要选的几类在卡上选,受理后显示生成进度。
 * 操作按钮的底栏贴在面板底部(卡片比面板高时也看得到)。
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError } from "@actiwave/api/client";
import { mediaAsks, mediaItemGoes, mediaTotals } from "@actiwave/api";
import type {
  AssistantActionState,
  AssistantAsk,
  AssistantChange,
  AssistantChangeset,
  AssistantRun,
  AssistantThreadDetail,
  MediaAnswers,
  MediaKind,
  MediaProposal,
  TranslateProposal,
} from "@actiwave/api";
import { api } from "@actiwave/api/client";
import {
  assistantThreadKey,
  assistantThreadsKey,
  useAssistantApplyChangeset,
  useAssistantDiscardChangeset,
  useAssistantStatus,
  useAssistantUndoChangeset,
  useCreatorCodex,
} from "@actiwave/api/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ACTION_PILL,
  actionPhase,
  actionResultText,
  cardStatus,
  changeLabel,
  GROUP_KIND,
  groupChanges,
  groupSummary,
  isRemovalItem,
  MEDIA_AMOUNT,
  MEDIA_CATEGORY,
  mediaResultText,
  MEDIA_TITLE,
  MEDIA_UNIT,
  type ActionCardView,
  type ChangeGroupView,
} from "@/lib/assistant-view";
import { points } from "@/lib/usage-format";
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
  const removal = isRemovalItem(item);
  return (
    <div className={`asst-diff-item${removal ? " removal" : ""}`}>
      <div className="asst-diff-label">
        {removal && <span className="asst-removal-tag">删除</span>}
        {changeLabel(item)}
      </div>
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
  const direct = useAssistantStatus().data?.mode === "direct";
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
    const removals = cs.items.filter(isRemovalItem).length;
    body = (
      <>
        {removals > 0 && (
          <div className="asst-card-pad asst-card-lead">
            <Notice>这一批要删掉 {removals} 样东西(标了「删除」),应用前看一眼;应用之后也能撤销。</Notice>
          </div>
        )}
        <PendingGroups groups={groups} href={href} />
      </>
    );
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
        <span className="asst-card-foot-text">
          {locked ? (locked.reason ?? "系统升级后不能再撤销") : `${cs.auto ? "按「直接应用」写入了作品" : "已写入作品"}${cs.undoable ? " · 可以撤销" : ""}`}
        </span>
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
      {!running && direct && cs.status === "pending" && !blocked.length && (
        <p className="asst-card-hint">「直接应用」只自动写入全是文字修改的一批;这一批不是,看过再点「应用」。</p>
      )}
      {foot && <footer className="asst-card-foot">{foot}</footer>}
    </section>
  );
}

interface ActionCardProps {
  card: ActionCardView;
  /** 卡后来怎样了(没有记录:还在等确认,或者已经过期) */
  state: AssistantActionState | null;
  /** 卡在最后一问,而且是这一问里同范围的最后一张 */
  latest: boolean;
  threadId: string;
  projectId: string;
  /** 这个对话还有一轮在进行(按钮先停用) */
  running: boolean;
}

/** 确认卡:补翻(ADR-088)或生成(出首帧、生成视频、配音,ADR-089) */
export function ActionCard(props: ActionCardProps) {
  const p = props.card.proposal;
  return p.kind === "media_generate" ? <MediaActionCard {...props} p={p} /> : <TranslateActionCard {...props} p={p} />;
}

/** 确认和取消:成功后刷新对话详情;确认时把新开的一轮先放进详情,面板马上订阅它的进度 */
function useActionMutations(threadId: string, projectId: string, callId: string) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: assistantThreadKey(threadId) }), qc.invalidateQueries({ queryKey: assistantThreadsKey(projectId) })]);
  const confirm = useMutation({
    mutationFn: (answers: MediaAnswers | undefined) => api.assistantConfirmAction(threadId, callId, answers ? { answers } : {}),
    onSuccess: (run: AssistantRun) => {
      qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(threadId), (old) => (old ? { ...old, lastRun: run } : old));
      void refresh();
    },
    onError: (e) => {
      setError(errorText(e));
      void refresh();
    },
  });
  const decline = useMutation({
    mutationFn: () => api.assistantDeclineAction(threadId, callId),
    onSuccess: (next) => {
      qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(threadId), (old) => (old ? { ...old, actions: [...old.actions, next] } : old));
      void refresh();
    },
    onError: (e) => {
      setError(errorText(e));
      void refresh();
    },
  });
  return { confirm, decline, error, setError, refresh };
}

/**
 * 确认卡(补翻):等确认时列出条数、分批、预估点数和扣哪个额度池;点确认开一轮去执行(这一轮不调模型),
 * 执行中显示进度条,结束后一句话说结果。过期(之后又说了话、后面又出了同样的卡)、已取消的只显示。
 */
function TranslateActionCard({ card, p, state, latest, threadId, projectId, running }: ActionCardProps & { p: TranslateProposal }) {
  const { confirm, decline, error, setError } = useActionMutations(threadId, projectId, card.callId);
  const phase = actionPhase(state, latest);
  const pill = ACTION_PILL[phase];
  const busy = running || confirm.isPending || decline.isPending;
  const translateHref = `/create/projects/${projectId}/translate?${new URLSearchParams({ lang: p.lang })}`;

  let body: React.ReactNode;
  let foot: React.ReactNode = null;
  if (phase === "awaiting" || phase === "expired" || phase === "declined") {
    body = (
      <div className="asst-card-pad">
        <p className="asst-card-text">
          把还没有{p.langName}译文的文字交给作品翻译补翻,译好直接写进作品的{p.langName}版本。
        </p>
        <dl className="asst-kv">
          <dt>要译</dt>
          <dd>
            {p.count.toLocaleString("en-US")} 条 · 原文 {p.chars.toLocaleString("en-US")} 字
          </dd>
          <dt>分批</dt>
          <dd>{p.batches} 批(一批调一次模型)</dd>
          <dt>预估</dt>
          <dd>
            <strong>约 {points(p.estimateMpt)}</strong>
          </dd>
          <dt>扣点</dt>
          <dd>{p.pool ? `${p.pool.name} · 现有 ${points(p.pool.balanceMpt)}` : "没有能用的额度池"}</dd>
        </dl>
        {p.short && phase === "awaiting" && <Notice>额度可能不够付这次的预估。确认后点数用完就会停下,已译的会留着。</Notice>}
        {phase === "awaiting" && <p className="asst-card-hint">实际花费按译出的字数算,可能和预估有出入。译完可以去翻译页逐条看、改。</p>}
      </div>
    );
    if (phase === "awaiting") {
      foot = (
        <>
          <span className="asst-spacer" />
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => (setError(null), decline.mutate())}>
            不用了
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => (setError(null), confirm.mutate(undefined))}>
            确认补翻 {p.count.toLocaleString("en-US")} 条
          </button>
        </>
      );
    } else {
      foot = (
        <span className="asst-card-foot-text">
          {phase === "declined" ? "你没有确认,这次没有补翻。" : "这张卡已经过期了。要补翻的话,跟小秘书再说一声。"}
        </span>
      );
    }
  } else {
    const total = state?.total ?? p.count;
    const done = state?.done ?? 0;
    const ratio = total > 0 ? Math.min(1, done / total) : 0;
    body = (
      <div className="asst-card-pad">
        {phase === "running" && (
          <div className="asst-meter" role="progressbar" aria-label={`补翻${p.langName}`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <span style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
        )}
        <p className="asst-card-text">{state ? actionResultText(state, p.langName, (mpt) => points(mpt)) : null}</p>
        {phase === "running" && <p className="asst-card-hint">一批一批地译,每批存好才接着下一批。</p>}
      </div>
    );
    foot =
      phase === "running" ? null : (
        <>
          <span className="asst-card-foot-text">预估 {points(p.estimateMpt)}</span>
          <span className="asst-spacer" />
          <Link className="asst-link" href={translateHref}>
            去翻译页查看
            <Glyph name="out" />
          </Link>
        </>
      );
  }

  return (
    <section className={`asst-card${phase === "expired" || phase === "declined" ? " faded" : ""}`} aria-label="需要你确认">
      <header className="asst-card-head">
        <Glyph name="l10n" />
        <strong>补翻 · {p.langName}</strong>
        <span className="asst-spacer" />
        <span className={`asst-pill ${pill.tone}`}>{pill.label}</span>
      </header>
      {body}
      {error && (
        <p className="asst-card-warn" role="alert">
          {error}
        </p>
      )}
      {running && phase === "awaiting" && <p className="asst-card-hint">小秘书这一轮说完后就能确认。</p>}
      {foot && <footer className="asst-card-foot">{foot}</footer>}
    </section>
  );
}


/** 卡上要用户选的三类:问法、两个选项(第一个是缺省) */
const MEDIA_ASKS: Record<"noImage" | "unusable" | "prefer", { question: (n: number) => string; options: Array<[string, string]> }> = {
  prefer: { question: (n) => `${n} 拍首尾帧和参考图都接了,这次用哪边?`, options: [["frames", "用首尾帧"], ["refs", "用参考图"]] },
  unusable: { question: (n) => `${n} 拍接了当前模型用不上的图:`, options: [["skip", "这几拍先跳过"], ["drop", "不带那张图,照常生成"]] },
  noImage: { question: (n) => `${n} 拍一张图都没接:`, options: [["skip", "这几拍先跳过"], ["go", "只按提示词直接生成"]] },
};
const MEDIA_LEAD: Record<MediaKind, string> = {
  frame: "按分镜页上的设置给这些拍出首帧图,出好后在分镜页各拍的首帧节点上挑用哪张。",
  video: "按分镜页上的模型、分辨率和接的图生成视频;没指定成片的拍会播最新生成的这段。",
  voice: "按设定里的音色给这些台词配音,配好后自动写回台词(那时台词改过的不写)。",
};
/** 卡上先列几项,多了收起来 */
const MEDIA_ROWS = 6;

/**
 * 生成卡(ADR-089):等确认时逐拍(逐句)列出会不会生成、为什么跳过,要选的几类在卡上选(和手动批量生成的缺省一样),
 * 按选的合计预估点数;确认后受理(这一轮不调模型),之后显示各任务的进度,生成中每几秒刷新一次。
 */
function MediaActionCard({ card, p, state, latest, threadId, projectId, running }: ActionCardProps & { p: MediaProposal }) {
  const { confirm, decline, error, setError, refresh } = useActionMutations(threadId, projectId, card.callId);
  const [answers, setAnswers] = useState<MediaAnswers>(p.answers);
  const [all, setAll] = useState(false);
  const phase = actionPhase(state, latest);
  const asks = mediaAsks(p.items);
  const totals = mediaTotals(p.items, answers);
  const unit = MEDIA_UNIT[p.media];
  const generating = phase === "done" && (state?.progress?.pending ?? 0) > 0;
  const pill = phase === "running" ? { label: "受理中", tone: "pending" as const } : generating ? { label: "生成中", tone: "pending" as const } : ACTION_PILL[phase];
  const busy = running || confirm.isPending || decline.isPending;
  const needPrefer = asks.includes("prefer") && !answers.prefer;
  const title = p.shots.length === 1 ? `「${p.shots[0]!.title}」` : `${p.shots.length} 镜`;
  const shotHref = (id: string) => `/create/projects/${projectId}/graph/shot/${encodeURIComponent(id)}`;

  // 生成中:每 5 秒刷新一次对话详情(进度从任务状态算,配音写回也在后台)
  useEffect(() => {
    if (!generating) return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [generating, threadId]);

  let body: React.ReactNode;
  let foot: React.ReactNode = null;
  if (phase === "awaiting" || phase === "expired" || phase === "declined") {
    const rows = all ? p.items : p.items.slice(0, MEDIA_ROWS);
    body = (
      <div className="asst-card-pad">
        <p className="asst-card-text">{MEDIA_LEAD[p.media]}</p>
        <ul className="asst-media-list">
          {rows.map((it) => {
            const goes = mediaItemGoes(it, answers);
            return (
              <li key={`${it.shotId}/${it.beatId}/${it.lineId ?? ""}`} className={goes ? "" : "off"}>
                <span className="asst-media-label">
                  {it.label}
                  {it.text && <span className="asst-media-text">「{it.text}」</span>}
                  {it.message && <span className="asst-media-why">{it.message}</span>}
                </span>
                <span className="asst-media-side">
                  {goes ? (
                    <>
                      {it.amount > 0 && `${it.amount} ${MEDIA_AMOUNT[p.media]}`}
                      {it.estimateMpt != null && <span className="asst-media-pts">约 {points(it.estimateMpt)}</span>}
                    </>
                  ) : (
                    <span className="asst-media-tag">{it.category === "noImage" || it.category === "unusable" || it.category === "prefer" ? "跳过" : MEDIA_CATEGORY[it.category]}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {p.items.length > MEDIA_ROWS && (
          <button type="button" className="asst-link asst-media-more" onClick={() => setAll(!all)}>
            {all ? "收起" : `还有 ${p.items.length - MEDIA_ROWS} 项,全部展开`}
          </button>
        )}
        {phase === "awaiting" &&
          asks.map((k) => {
            const ask = MEDIA_ASKS[k];
            const n = p.items.filter((i) => i.category === k).length;
            return (
              <fieldset key={k} className="asst-media-ask">
                <legend>{ask.question(n)}</legend>
                {ask.options.map(([value, label]) => (
                  <label key={value} className="asst-media-choice">
                    <input
                      type="radio"
                      name={`${card.callId}-${k}`}
                      value={value}
                      checked={(answers[k] ?? (k === "prefer" ? undefined : "skip")) === value}
                      disabled={busy}
                      onChange={() => setAnswers((a) => ({ ...a, [k]: value }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
            );
          })}
        <dl className="asst-kv">
          <dt>生成</dt>
          <dd>
            {totals.count} {unit}
            {totals.amount > 0 && ` · 共 ${totals.amount.toLocaleString("en-US")} ${MEDIA_AMOUNT[p.media]}`}
          </dd>
          <dt>预估</dt>
          <dd>
            <strong>约 {points(totals.estimateMpt)}</strong>
          </dd>
          <dt>扣点</dt>
          <dd>{p.pool ? `${p.pool.name} · 现有 ${points(p.pool.balanceMpt)}` : "没有能用的额度池"}</dd>
        </dl>
        {p.pending && phase === "awaiting" && <Notice>这几镜还有小秘书改了但没应用的内容:先在改动卡片上应用,再确认生成。</Notice>}
        {p.short && phase === "awaiting" && <Notice>额度可能不够付这次的预估;不够时整批不受理,也不扣点数。</Notice>}
        {phase === "awaiting" && <p className="asst-card-hint">实际花费按生成结果结算,可能和预估有出入。生成在后台进行,关掉面板也会继续。</p>}
      </div>
    );
    if (phase === "awaiting") {
      foot = (
        <>
          <span className="asst-spacer" />
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => (setError(null), decline.mutate())}>
            不用了
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || needPrefer || totals.count === 0}
            onClick={() => (setError(null), confirm.mutate(answers))}
          >
            {needPrefer ? "先选用哪边" : totals.count === 0 ? `没有要生成的${unit}` : `确认生成 ${totals.count} ${unit}`}
          </button>
        </>
      );
    } else {
      foot = (
        <span className="asst-card-foot-text">
          {phase === "declined" ? "你没有确认,这次没有生成。" : "这张卡已经过期了。要生成的话,跟小秘书再说一声。"}
        </span>
      );
    }
  } else {
    const total = state?.total ?? 0;
    const prog = state?.progress;
    const ratio = total > 0 && prog ? Math.min(1, (prog.ready + prog.failed) / total) : 0;
    body = (
      <div className="asst-card-pad">
        {(phase === "running" || generating) && (
          <div className="asst-meter" role="progressbar" aria-label={MEDIA_TITLE[p.media]} aria-valuemin={0} aria-valuemax={total} aria-valuenow={prog ? prog.ready + prog.failed : 0}>
            <span style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
        )}
        <p className="asst-card-text">{state ? mediaResultText(state, p.media, (mpt) => points(mpt)) : null}</p>
      </div>
    );
    foot =
      phase === "running" ? null : (
        <>
          <span className="asst-card-foot-text">预估 {points(p.estimateMpt)}</span>
          <span className="asst-spacer" />
          {p.shots.length === 1 && (
            <Link className="asst-link" href={shotHref(p.shots[0]!.id)}>
              去分镜页看
              <Glyph name="out" />
            </Link>
          )}
        </>
      );
  }

  return (
    <section className={`asst-card${phase === "expired" || phase === "declined" ? " faded" : ""}`} aria-label="需要你确认">
      <header className="asst-card-head">
        <Glyph name="shot" />
        <strong>
          {MEDIA_TITLE[p.media]} · {title}
        </strong>
        <span className="asst-spacer" />
        <span className={`asst-pill ${pill.tone}`}>{pill.label}</span>
      </header>
      {body}
      {error && (
        <p className="asst-card-warn" role="alert">
          {error}
        </p>
      )}
      {running && phase === "awaiting" && <p className="asst-card-hint">小秘书这一轮说完后就能确认。</p>}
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
