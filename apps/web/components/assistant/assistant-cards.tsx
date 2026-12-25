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
 * - 批量生成(ADR-096):生成卡多了定妆照和设定图,已经有的、正在出的合成一句;批量写视频提示词的卡,写好的放进改动卡片。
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
  LocalPlan,
  MediaAnswers,
  MediaAskKind,
  MediaKind,
  MediaProposal,
  PromptsProposal,
  TranslateProposal,
} from "@actiwave/api";
import { api } from "@actiwave/api/client";
import {
  assistantThreadKey,
  assistantThreadsRoot,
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
  batchSummary,
  changeLabel,
  changeLines,
  GROUP_KIND,
  foldsAtFirst,
  groupChanges,
  groupSummary,
  isRemovalItem,
  MEDIA_AMOUNT,
  MEDIA_CATEGORY,
  mediaNoun,
  mediaResultText,
  mediaRows,
  mediaScopeText,
  promptsKeptText,
  promptsResultText,
  promptsWhyText,
  MEDIA_TITLE,
  MEDIA_UNIT,
  type ActionCardView,
  type ActionPhase,
  type ChangeGroupView,
  type ChangeLineView,
} from "@/lib/assistant-view";
import { useVoicePreview } from "@/components/voice-picker";
import { points } from "@/lib/usage-format";
import { hasUnsavedDrafts } from "@/lib/unsaved-changes";

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "操作失败，请重试。");
const clock = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function Glyph({ name }: { name: "shot" | "codex" | "project" | "graph" | "route" | "l10n" | "chev-down" | "chev-right" | "out" | "undo" | "alert" | "check" }) {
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
    case "route":
      return (
        <svg {...common}>
          <circle cx="3.5" cy="12.5" r="1.5" />
          <path d="M5 12.5h4.2a2.3 2.3 0 0 0 0-4.6H6.8a2.3 2.3 0 0 1 0-4.6H10" />
          <path d="M12.5 1.8v5M12.5 2.2h-2.2v2h2.2" />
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

type VoicePreview = ReturnType<typeof useVoicePreview>;

/** 设置类的几项合成的一行:「第 1–4 拍 · 时长 6 秒 → 5 秒」;选音色的行带试听 */
function SettingLine({ line, voice }: { line: Extract<ChangeLineView, { kind: "setting" }>; voice: VoicePreview }) {
  return (
    <div className="asst-diff-item">
      <div className="asst-setting-row">
        <span className="asst-dim">{line.label}</span>
        <span className="asst-setting-value">
          <span className="asst-setting-old">{line.before}</span>
          <span aria-label="改成">→</span>
          <span className="asst-setting-new">
            <strong>{line.after}</strong>
            {line.voice && (
              <button
                type="button"
                className="asst-link asst-setting-listen"
                disabled={voice.loading !== null}
                title="用这个音色念一句试听（按一次配音计费）"
                onClick={() => void voice.preview(line.voice!)}
              >
                {voice.loading === line.voice ? "合成中…" : "试听"}
              </button>
            )}
          </span>
        </span>
      </div>
      {line.notes.map((n) => (
        <p key={n} className="asst-diff-note">
          {n}
        </p>
      ))}
    </div>
  );
}

/** 去编辑器看这一组:分镜页、人物与场景(按条目的类型)、概览 */
function useGroupHref(projectId: string, groups: ChangeGroupView[]) {
  const needCodex = groups.some((g) => g.res === "codex");
  const codex = useCreatorCodex(needCodex ? projectId : "");
  return (g: ChangeGroupView): string => {
    const base = `/create/projects/${projectId}`;
    if (g.res === "shot") return `${base}/graph/shot/${encodeURIComponent(g.id)}`;
    if (g.res === "project") return `${base}/overview`;
    if (g.res === "graph") return `${base}/graph?${new URLSearchParams({ storyline: g.id })}`;
    if (g.res === "route") return `${base}/route?${new URLSearchParams({ storyline: g.id })}`;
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
          在编辑器中查看
          <Glyph name="out" />
        </Link>
      )}
    </div>
  );
}

function PendingGroups({ groups, href, projectId }: { groups: ChangeGroupView[]; href: (g: ChangeGroupView) => string; projectId: string }) {
  // 改动很多时各组先收起来(有删除的组照样展开);点过的组按点的来
  const fold = foldsAtFirst(groups);
  const [toggled, setToggled] = useState<Map<string, boolean>>(() => new Map());
  const voice = useVoicePreview(projectId);
  const isOpen = (g: ChangeGroupView) => toggled.get(g.key) ?? (!fold || g.items.some(isRemovalItem));
  const allOpen = groups.every(isOpen);
  return (
    <>
      {fold && (
        <div className="asst-fold-bar">
          <span className="asst-dim">
            共 {groups.length} 组：{batchSummary(groups.flatMap((g) => g.items))}
          </span>
          <span className="asst-spacer" />
          <button type="button" className="asst-link" onClick={() => setToggled(new Map(groups.map((g) => [g.key, !allOpen])))}>
            {allOpen ? "全部收起" : "全部展开"}
          </button>
        </div>
      )}
      {groups.map((g) => {
        const open = isOpen(g);
        return (
          <div key={g.key} className="asst-group">
            <GroupHead
              g={g}
              href={href(g)}
              open={open}
              onToggle={() => setToggled((m) => new Map(m).set(g.key, !open))}
              right={open ? undefined : <span className="asst-dim asst-summary-what">{groupSummary(g.items)}</span>}
            />
            {open && changeLines(g.items).map((l) => (l.kind === "item" ? <ItemDiff key={l.key} item={l.item} /> : <SettingLine key={l.key} line={l} voice={voice} />))}
          </div>
        );
      })}
      {voice.error && (
        <p className="asst-card-warn" role="alert">
          {voice.error}
        </p>
      )}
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
        <p className="asst-diff-note">{item.reason ?? "该处内容已不存在。"}</p>
      ) : (
        <>
          {old !== null && <DiffRow tag={oldTag} text={old} kind="plain-old" />}
          <DiffRow tag="今" text={item.current ?? "（已清空）"} kind="new" />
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
        <Notice>应用前检测到 {blocked.length} 项已被修改，本批未写入。</Notice>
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
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onSend("请按最新内容重做有冲突的几处。")}>
          按最新内容重做
        </button>
        {ready > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => doApply(true)}>
            跳过冲突项，应用其余 {ready} 项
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
            <Notice>本批将删除 {removals} 项内容（标有「删除」），请在应用前确认；应用后仍可撤销。</Notice>
          </div>
        )}
        <PendingGroups groups={groups} href={href} projectId={projectId} />
      </>
    );
    foot = (
      <>
        {cs.issues.length ? (
          <span className="asst-issues" title={cs.issues.join("\n")}>
            <Glyph name="alert" />
            发现 {cs.issues.length} 个问题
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
          继续修改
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
        {done > 0 && <p className="asst-card-text">{done} 项已还原为应用前的内容。</p>}
        <Notice>另有 {undoBlocked.length} 项在应用后被修改过，暂未还原，请选择处理方式。</Notice>
        {undoBlocked.map((item) => (
          <div key={item.id} className="asst-undo-item">
            <ConflictItem item={item} oldTag="前" />
            <div className="asst-undo-actions">
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => doUndo({ [item.id]: "restore" })}>
                还原为应用前内容
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => doUndo({ [item.id]: "keep" })}>
                保留当前内容
              </button>
            </div>
          </div>
        ))}
        <p className="asst-card-hint">「前」为本批应用前的内容，「今」为当前内容。撤销仅还原本批修改的部分，不影响你在其他位置所做的修改。</p>
      </div>
    );
  } else if (cs.status === "applied") {
    const skipped = cs.items.filter((i) => i.state === "skipped").length;
    const locked = cs.items.find((i) => i.state === "locked");
    body = (
      <>
        <SummaryRows groups={groupChanges(cs.items.filter((i) => i.state !== "skipped"))} href={href} />
        {skipped > 0 && <p className="asst-card-note">{skipped} 项与最新内容不一致，已跳过，未写入。</p>}
      </>
    );
    foot = (
      <>
        <span className="asst-card-foot-text">
          {locked ? (locked.reason ?? "系统升级后无法撤销") : `${cs.auto ? "已按「直接应用」写入作品" : "已写入作品"}${cs.undoable ? " · 可撤销" : ""}`}
        </span>
        <span className="asst-spacer" />
        {cs.undoable && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => doUndo()}>
            <Glyph name="undo" />
            撤销本批
          </button>
        )}
      </>
    );
  } else if (cs.status === "undone") {
    const kept = cs.items.filter((i) => i.state === "kept" || i.state === "missing").length;
    body = (
      <>
        <SummaryRows groups={groups} href={href} />
        <p className="asst-card-note">已还原为应用前的内容{kept ? `，其中 ${kept} 项保留了之后的修改` : ""}。</p>
      </>
    );
  } else {
    const reason = cs.items.find((i) => i.reason)?.reason;
    body = <p className="asst-card-note">本批修改未写入作品{reason ? `：${reason}` : "。"}</p>;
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
      {unsaved && <p className="asst-card-warn">页面上有未保存的修改。请先保存（或等待自动保存完成）再操作，以免相互覆盖；确定继续请再次点击。</p>}
      {error && (
        <p className="asst-card-warn" role="alert">
          {error}
        </p>
      )}
      {running && cs.status === "pending" && <p className="asst-card-hint">小秘书仍在修改，请在本轮结束后应用。</p>}
      {!running && direct && cs.status === "pending" && !blocked.length && (
        <p className="asst-card-hint">「直接应用」仅自动写入纯文字修改的批次；本批包含其他修改，请确认后点击「应用」。</p>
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

/** 确认卡:补翻(ADR-088)、生成(出首帧、生成视频、配音,ADR-089;定妆照、设定图,ADR-096)或批量写提示词(ADR-096) */
export function ActionCard(props: ActionCardProps) {
  const p = props.card.proposal;
  switch (p.kind) {
    case "media_generate":
      return <MediaActionCard {...props} p={p} />;
    case "prompts_write":
      return <PromptsActionCard {...props} p={p} />;
    case "l10n_translate":
      return <TranslateActionCard {...props} p={p} />;
  }
}

/** 确认卡的外框:标题、状态、正文、出错提示和底栏 */
function ConfirmShell({ icon, title, phase, pill, error, running, foot, children }: {
  icon: React.ComponentProps<typeof Glyph>["name"];
  title: string;
  phase: ActionPhase;
  pill: { label: string; tone: string };
  error: string | null;
  running: boolean;
  foot: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={`asst-card${phase === "expired" || phase === "declined" ? " faded" : ""}`} aria-label="待确认">
      <header className="asst-card-head">
        <Glyph name={icon} />
        <strong>{title}</strong>
        <span className="asst-spacer" />
        <span className={`asst-pill ${pill.tone}`}>{pill.label}</span>
      </header>
      {children}
      {error && (
        <p className="asst-card-warn" role="alert">
          {error}
        </p>
      )}
      {running && phase === "awaiting" && <p className="asst-card-hint">小秘书本轮回复结束后即可确认。</p>}
      {foot && <footer className="asst-card-foot">{foot}</footer>}
    </section>
  );
}

/** 等确认时的底栏:暂不需要、确认 */
function ConfirmFoot({ busy, off, label, onDecline, onConfirm }: { busy: boolean; off?: boolean; label: string; onDecline: () => void; onConfirm: () => void }) {
  return (
    <>
      <span className="asst-spacer" />
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onDecline}>
        暂不需要
      </button>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy || off} onClick={onConfirm}>
        {label}
      </button>
    </>
  );
}

/** 确认和取消:成功后刷新对话详情;确认时把新开的一轮先放进详情,面板马上订阅它的进度 */
function useActionMutations(threadId: string, projectId: string, callId: string) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: assistantThreadKey(threadId) }), qc.invalidateQueries({ queryKey: assistantThreadsRoot })]);
  const confirm = useMutation({
    mutationFn: (body: { answers?: MediaAnswers; platform?: boolean }) =>
      api.assistantConfirmAction(threadId, callId, { ...(body.answers ? { answers: body.answers } : {}), ...(body.platform ? { route: "platform" as const } : {}) }),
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
 * 交给我的 Codex 的卡(ADR-092 第四期):「用你的 Codex · 不扣点数」,可以改用平台模型(这张卡这一次)。
 * 选了平台模型时显示「改回我的 Codex」。电脑没连上时提醒先连上(否则任务会失败,不扣点数)。
 */
function LocalRoute({ local, platform, platformMpt, busy, onChange }: { local: LocalPlan; platform: boolean; platformMpt: number; busy: boolean; onChange: (platform: boolean) => void }) {
  return (
    <>
      <div className={`asst-card-route${platform ? " platform" : ""}`}>
        <span>{platform ? "改用平台模型 · 从额度池扣点数" : "用你的 Codex · 不扣点数"}</span>
        <button type="button" className="asst-link" disabled={busy} onClick={() => onChange(!platform)}>
          {platform ? "改回我的 Codex" : `改用平台模型（约 ${points(platformMpt)}）`}
        </button>
      </div>
      {!platform && !local.online && (
        <Notice>你的电脑「{local.device ?? "本机"}」现在没有连上。请先打开电脑并确认连接器在运行，再确认；电脑一直没连上时任务会失败，不扣点数。</Notice>
      )}
    </>
  );
}

/** 「模型」一行:我的 Codex（本机）· 电脑,或平台模型 */
const localModelText = (local: LocalPlan) => `我的 Codex（本机）· ${local.device ?? "本机"}${local.online ? "" : "（未连接）"}`;

/**
 * 确认卡(补翻):等确认时列出条数、分批、预估点数和扣哪个额度池;点确认开一轮去执行(这一轮不调模型),
 * 执行中显示进度条,结束后一句话说结果。过期(之后又说了话、后面又出了同样的卡)、已取消的只显示。
 */
function TranslateActionCard({ card, p, state, latest, threadId, projectId, running }: ActionCardProps & { p: TranslateProposal }) {
  const { confirm, decline, error, setError } = useActionMutations(threadId, projectId, card.callId);
  const [platform, setPlatform] = useState(false);
  const local = p.local && !platform ? p.local : null;
  // 选了平台模型时的预估、额度池、够不够
  const estimateMpt = p.local && platform ? (p.local.platformMpt ?? 0) : p.estimateMpt;
  const pool = p.local && platform ? p.local.pool : p.pool;
  const short = p.local && platform ? p.local.short : p.short;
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
          将尚无{p.langName}译文的文字交由作品翻译补翻，译文直接写入作品的{p.langName}版本。
        </p>
        <dl className="asst-kv">
          <dt>要译</dt>
          <dd>
            {p.count.toLocaleString("en-US")} 条 · 原文 {p.chars.toLocaleString("en-US")} 字
          </dd>
          <dt>分批</dt>
          <dd>{p.batches} 批（每批调用一次模型）</dd>
          {local && (
            <>
              <dt>模型</dt>
              <dd>{localModelText(local)}</dd>
            </>
          )}
          <dt>预估</dt>
          <dd>
            <strong>{local ? "0 点" : `约 ${points(estimateMpt)}`}</strong>
          </dd>
          <dt>扣点</dt>
          <dd>{local ? "不扣点数" : pool ? `${pool.name} · 现有 ${points(pool.balanceMpt)}` : "无可用额度池"}</dd>
        </dl>
        {p.local && phase === "awaiting" && (
          <LocalRoute local={p.local} platform={platform} platformMpt={p.local.platformMpt ?? 0} busy={busy} onChange={setPlatform} />
        )}
        {short && !local && phase === "awaiting" && <Notice>额度可能不足以支付本次预估。确认后点数用尽即停止，已完成的译文会保留。</Notice>}
        {phase === "awaiting" && <p className="asst-card-hint">实际花费按译出字数计算，可能与预估不同。完成后可在翻译页逐条查看和修改。</p>}
      </div>
    );
    if (phase === "awaiting") {
      foot = (
        <ConfirmFoot
          busy={busy}
          label={`确认补翻 ${p.count.toLocaleString("en-US")} 条`}
          onDecline={() => (setError(null), decline.mutate())}
          onConfirm={() => (setError(null), confirm.mutate({ platform }))}
        />
      );
    } else {
      foot = (
        <span className="asst-card-foot-text">
          {phase === "declined" ? "未确认，本次未补翻。" : "此卡片已过期。如需补翻，请再次告知小秘书。"}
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
        {phase === "running" && <p className="asst-card-hint">按批次翻译，每批保存后再进行下一批。</p>}
      </div>
    );
    foot =
      phase === "running" ? null : (
        <>
          <span className="asst-card-foot-text">{p.local && !state?.platform ? "我的 Codex · 不扣点数" : `预估 ${points(p.local ? (p.local.platformMpt ?? 0) : p.estimateMpt)}`}</span>
          <span className="asst-spacer" />
          <Link className="asst-link" href={translateHref}>
            在翻译页查看
            <Glyph name="out" />
          </Link>
        </>
      );
  }

  return (
    <ConfirmShell icon="l10n" title={`补翻 · ${p.langName}`} phase={phase} pill={pill} error={error} running={running} foot={foot}>
      {body}
    </ConfirmShell>
  );
}

/**
 * 确认卡(批量写视频提示词,ADR-096):等确认时写要写几拍、为什么要写、哪些不动、预估点数;点确认开一轮去写(几拍一起写),
 * 执行中显示进度,写好的在后面的改动卡片里,应用后才写进作品。
 */
function PromptsActionCard({ card, p, state, latest, threadId, projectId, running }: ActionCardProps & { p: PromptsProposal }) {
  const { confirm, decline, error, setError } = useActionMutations(threadId, projectId, card.callId);
  const [platform, setPlatform] = useState(false);
  const local = p.local && !platform ? p.local : null;
  const price = p.local && platform ? { estimateMpt: p.local.platformMpt ?? 0, pool: p.local.pool, short: p.local.short } : p;
  const phase = actionPhase(state, latest);
  const pill = phase === "running" ? { label: "写作中", tone: "pending" } : ACTION_PILL[phase];
  const busy = running || confirm.isPending || decline.isPending;
  const kept = promptsKeptText(p);

  let body: React.ReactNode;
  let foot: React.ReactNode = null;
  if (phase === "awaiting" || phase === "expired" || phase === "declined") {
    body = (
      <div className="asst-card-pad">
        <p className="asst-card-text">按各拍的剧本、设定和画风撰写视频提示词，写好后放入改动卡片，由你查看并应用。</p>
        <dl className="asst-kv">
          <dt>要写</dt>
          <dd>
            {p.count} 拍 · {promptsWhyText(p)}
          </dd>
          <dt>范围</dt>
          <dd>{p.shots.length === 1 ? `「${p.shots[0]!.title}」` : `${p.shots.length} 镜`}</dd>
          {p.note && (
            <>
              <dt>要求</dt>
              <dd>{p.note}</dd>
            </>
          )}
          {local && (
            <>
              <dt>模型</dt>
              <dd>{localModelText(local)}</dd>
            </>
          )}
          <dt>预估</dt>
          <dd>
            <strong>{local ? "0 点" : `约 ${points(price.estimateMpt)}`}</strong>
          </dd>
          <dt>扣点</dt>
          <dd>{local ? "不扣点数" : price.pool ? `${price.pool.name} · 现有 ${points(price.pool.balanceMpt)}` : "无可用额度池"}</dd>
        </dl>
        {kept && <p className="asst-card-hint">{kept}</p>}
        {p.local && phase === "awaiting" && (
          <LocalRoute local={p.local} platform={platform} platformMpt={p.local.platformMpt ?? 0} busy={busy} onChange={setPlatform} />
        )}
        {price.short && !local && phase === "awaiting" && <Notice>额度可能不足以支付本次预估。确认后点数用尽即停止，已写好的会保留。</Notice>}
        {phase === "awaiting" && <p className="asst-card-hint">实际花费按写出的字数计算，可能与预估不同。</p>}
      </div>
    );
    foot =
      phase === "awaiting" ? (
        <ConfirmFoot
          busy={busy}
          label={`确认写 ${p.count} 拍`}
          onDecline={() => (setError(null), decline.mutate())}
          onConfirm={() => (setError(null), confirm.mutate({ platform }))}
        />
      ) : (
        <span className="asst-card-foot-text">{phase === "declined" ? "未确认，本次未写。" : "此卡片已过期。如需撰写，请再次告知小秘书。"}</span>
      );
  } else {
    const total = state?.total ?? p.count;
    const done = state?.done ?? 0;
    body = (
      <div className="asst-card-pad">
        {phase === "running" && (
          <div className="asst-meter" role="progressbar" aria-label="批量写视频提示词" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <span style={{ width: `${total > 0 ? Math.round(Math.min(1, done / total) * 100) : 0}%` }} />
          </div>
        )}
        <p className="asst-card-text">{state ? promptsResultText(state, (mpt) => points(mpt)) : null}</p>
      </div>
    );
    foot =
      phase === "running" ? null : (
        <span className="asst-card-foot-text">{p.local && !state?.platform ? "我的 Codex · 不扣点数" : `预估 ${points(p.local ? (p.local.platformMpt ?? 0) : p.estimateMpt)}`}</span>
      );
  }

  return (
    <ConfirmShell icon="shot" title="写视频提示词" phase={phase} pill={pill} error={error} running={running} foot={foot}>
      {body}
    </ConfirmShell>
  );
}

/** 卡上要用户选的几类:问法、两个选项(第一个是缺省) */
const MEDIA_ASKS: Record<MediaAskKind, { question: (n: number) => string; options: Array<[string, string]> }> = {
  prefer: { question: (n) => `${n} 拍同时接了首尾帧和参考图，本次使用哪一种？`, options: [["frames", "使用首尾帧"], ["refs", "使用参考图"]] },
  unusable: { question: (n) => `${n} 拍接了当前模型无法使用的图片：`, options: [["skip", "暂时跳过这几拍"], ["drop", "不使用该图片，照常生成"]] },
  noImage: { question: (n) => `${n} 拍未接任何图片：`, options: [["skip", "暂时跳过这几拍"], ["go", "仅按提示词生成"]] },
  noAnchor: { question: (n) => `${n} 个人物还没有定妆照，几张图中的样貌可能不一致：`, options: [["skip", "暂时跳过，先出定妆照"], ["go", "不等定妆照，直接生成"]] },
};
const MEDIA_LEAD: Record<MediaKind, string> = {
  frame: "按分镜页的设置为这些拍生成首帧图，完成后在分镜页各拍的首帧节点中选择使用哪一张。",
  video: "按分镜页设置的模型、分辨率和所接图片生成视频；未指定成片的拍将播放最新生成的视频。",
  voice: "按设定中的音色为这些台词配音，完成后自动写回台词（期间被修改的台词不写回）。",
  anchor: "按外观描述和作品画风，为每个人物生成定妆照。先完成的一张自动使用，不满意可以在「人物与场景」中点图更换。",
  imageset: "按外观描述和作品画风补齐设定图；人物的其他角度以定妆照为参考。完成后自动使用，不满意可以在「人物与场景」中点图更换。",
};
/** 卡上先列几项,多了收起来 */
const MEDIA_ROWS = 6;

/**
 * 生成卡(ADR-089、ADR-096):等确认时逐拍(逐句、逐个条目)列出会不会生成、为什么跳过,要选的几类在卡上选(和手动批量生成的缺省一样),
 * 按选的合计预估点数;确认后受理(这一轮不调模型),之后显示各任务的进度,生成中每几秒刷新一次。
 */
function MediaActionCard({ card, p, state, latest, threadId, projectId, running }: ActionCardProps & { p: MediaProposal }) {
  const { confirm, decline, error, setError, refresh } = useActionMutations(threadId, projectId, card.callId);
  const [answers, setAnswers] = useState<MediaAnswers>(p.answers);
  const [all, setAll] = useState(false);
  const [platform, setPlatform] = useState(false);
  const phase = actionPhase(state, latest);
  const asks = mediaAsks(p.items);
  const totals = mediaTotals(p.items, answers, platform && !!p.local);
  const local = p.local && !platform ? p.local : null;
  /** 这一批会交给我的 Codex 的几项,和改用平台模型时的预估 */
  const localGo = local ? p.items.filter((i) => i.local && mediaItemGoes(i, answers)).length : 0;
  const platformMpt = p.local ? mediaTotals(p.items, answers, true).estimateMpt : 0;
  const pool = p.local && platform ? p.local.pool : p.pool;
  const short = p.local && platform ? p.local.short : p.short;
  const unit = MEDIA_UNIT[p.media];
  const generating = phase === "done" && (state?.progress?.pending ?? 0) > 0;
  const pill = phase === "running" ? { label: "受理中", tone: "pending" as const } : generating ? { label: "生成中", tone: "pending" as const } : ACTION_PILL[phase];
  const busy = running || confirm.isPending || decline.isPending;
  const needPrefer = asks.includes("prefer") && !answers.prefer;
  const { rows: listed, rest } = mediaRows(p);
  /** 生成之后去哪里看、去哪里挑 */
  const base = `/create/projects/${projectId}`;
  const where =
    p.media === "anchor" ? { href: `${base}/codex?type=character`, label: "在人物与场景中查看" }
    : p.media === "imageset" ? { href: `${base}/codex`, label: "在人物与场景中查看" }
    : p.shots.length === 1 ? { href: `${base}/graph/shot/${encodeURIComponent(p.shots[0]!.id)}`, label: "在分镜页查看" }
    : p.media === "voice" ? null
    : { href: `${base}/frames`, label: "在画面与视频中查看" };

  // 生成中:每 5 秒刷新一次对话详情(进度从任务状态算,配音写回也在后台)
  useEffect(() => {
    if (!generating) return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [generating, threadId]);

  let body: React.ReactNode;
  let foot: React.ReactNode = null;
  if (phase === "awaiting" || phase === "expired" || phase === "declined") {
    const rows = all ? listed : listed.slice(0, MEDIA_ROWS);
    body = (
      <div className="asst-card-pad">
        <p className="asst-card-text">{MEDIA_LEAD[p.media]}</p>
        <ul className="asst-media-list">
          {rows.map((it) => {
            const goes = mediaItemGoes(it, answers);
            return (
              <li key={it.entityId ?? `${it.shotId}/${it.beatId}/${it.lineId ?? ""}`} className={goes ? "" : "off"}>
                <span className="asst-media-label">
                  {it.label}
                  {it.text && <span className="asst-media-text">「{it.text}」</span>}
                  {it.message && <span className="asst-media-why">{it.message}</span>}
                </span>
                <span className="asst-media-side">
                  {goes ? (
                    <>
                      {it.amount > 0 && `${it.amount} ${MEDIA_AMOUNT[p.media]}`}
                      {it.local && local ? (
                        <span className="asst-media-pts self">我的 Codex</span>
                      ) : (
                        (it.local && platform ? it.platformMpt : it.estimateMpt) != null && (
                          <span className="asst-media-pts">约 {points((it.local && platform ? it.platformMpt : it.estimateMpt) ?? 0)}</span>
                        )
                      )}
                    </>
                  ) : (
                    <span className="asst-media-tag">{asks.some((k) => k === it.category) ? "跳过" : MEDIA_CATEGORY[it.category]}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {listed.length > MEDIA_ROWS && (
          <button type="button" className="asst-link asst-media-more" onClick={() => setAll(!all)}>
            {all ? "收起" : `还有 ${listed.length - MEDIA_ROWS} 项，全部展开`}
          </button>
        )}
        {rest && <p className="asst-card-hint">{rest}</p>}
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
          {local && localGo > 0 && (
            <>
              <dt>模型</dt>
              <dd>
                {localModelText(local)}
                {localGo < totals.count && `（${localGo} ${unit}）`}
              </dd>
            </>
          )}
          <dt>预估</dt>
          <dd>
            <strong>{local && totals.estimateMpt === 0 ? "0 点" : `约 ${points(totals.estimateMpt)}`}</strong>
          </dd>
          <dt>扣点</dt>
          <dd>{local && totals.estimateMpt === 0 ? "不扣点数" : pool ? `${pool.name} · 现有 ${points(pool.balanceMpt)}` : "无可用额度池"}</dd>
        </dl>
        {p.local && phase === "awaiting" && (localGo > 0 || platform) && (
          <LocalRoute local={p.local} platform={platform} platformMpt={platformMpt} busy={busy} onChange={setPlatform} />
        )}
        {p.pending && phase === "awaiting" && <Notice>这几镜有小秘书修改但尚未应用的内容：请先在改动卡片中应用，再确认生成。</Notice>}
        {short && !(local && totals.estimateMpt === 0) && phase === "awaiting" && <Notice>额度可能不足以支付本次预估；不足时整批不受理，也不扣除点数。</Notice>}
        {phase === "awaiting" && <p className="asst-card-hint">实际花费按生成结果结算，可能与预估不同。生成在后台进行，关闭面板后仍会继续。</p>}
      </div>
    );
    if (phase === "awaiting") {
      foot = (
        <ConfirmFoot
          busy={busy}
          off={needPrefer || totals.count === 0}
          label={needPrefer ? "请先选择使用哪一种" : totals.count === 0 ? `没有需要生成的${mediaNoun(p.media)}` : `确认生成 ${totals.count} ${unit}`}
          onDecline={() => (setError(null), decline.mutate())}
          onConfirm={() => (setError(null), confirm.mutate({ answers, platform }))}
        />
      );
    } else {
      foot = (
        <span className="asst-card-foot-text">
          {phase === "declined" ? "未确认，本次未生成。" : "此卡片已过期。如需生成，请再次告知小秘书。"}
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
          <span className="asst-card-foot-text">{p.local && !state?.platform ? "我的 Codex · 不扣点数" : `预估 ${points(p.local ? (p.local.platformMpt ?? 0) : p.estimateMpt)}`}</span>
          <span className="asst-spacer" />
          {where && (
            <Link className="asst-link" href={where.href}>
              {where.label}
              <Glyph name="out" />
            </Link>
          )}
        </>
      );
  }

  return (
    <ConfirmShell icon={p.entities ? "codex" : "shot"} title={`${MEDIA_TITLE[p.media]} · ${mediaScopeText(p)}`} phase={phase} pill={pill} error={error} running={running} foot={foot}>
      {body}
    </ConfirmShell>
  );
}

/** 提问卡片:点一个选项就当作回答;已经回答过(或不是最后一问)只显示 */
export function QuestionCard({ ask, active, busy, onAnswer }: { ask: AssistantAsk; active: boolean; busy: boolean; onAnswer: (text: string) => void }) {
  return (
    <section className="asst-card" aria-label="需要你决定">
      <header className="asst-card-head">
        <strong>需要你决定</strong>
        <span className="asst-spacer" />
        <span className={`asst-pill ${active ? "info" : "muted"}`}>{active ? "待回答" : "已回答"}</span>
      </header>
      <div className="asst-card-pad">
        <p className="asst-question">{ask.question}</p>
        {ask.options.map((o) => (
          <button key={o} type="button" className="asst-option" disabled={!active || busy} onClick={() => onAnswer(o)}>
            <span className="asst-option-dot" aria-hidden />
            <span>{o}</span>
          </button>
        ))}
        {active && <p className="asst-card-hint">也可直接在下方输入回答。</p>}
      </div>
    </section>
  );
}
