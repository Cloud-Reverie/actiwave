"use client";

/**
 * 顶栏右侧的保存状态(已保存、待保存、保存中、保存失败),点开是恢复点列表(方案「分镜画布新布局」、ADR-080)。
 * - 恢复点保留 30 天:停手半小时后的第一次改动、AI 小秘书改动前、导入剧本前、恢复之前各留一个;
 * - 预览只是看:画布换成那一版,只读;恢复之前服务端也先留一个恢复点,所以恢复本身也能撤回;
 * - 没保存上的改动、和别处撞上的字段也列在这里(弹层里就地处理是第 1 期的下一步)。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, type RestorePointSummary } from "@actiwave/api/react";
import { fieldSpec, opScope, type SessionConflict, type SessionRejection } from "@actiwave/canvas-model";
import { useDismiss } from "@/components/canvas-island";
import { IslandIcon } from "@/components/icons";
import type { SaveStatus } from "./use-shot-session";

export const RESTORE_REASON_LABEL: Record<RestorePointSummary["reason"], string> = {
  idle: "停手一阵后的第一次改动之前",
  assistant: "AI 小秘书改动之前",
  import: "导入剧本之前",
  restore: "恢复到别的版本之前",
};

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: "已保存",
  pending: "待保存",
  saving: "保存中…",
  failed: "保存失败",
};

export function formatPointTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`;
}

/** 冲突、没保存上的改动落在哪:「第 2 拍 · 情节」这样的说法 */
export function scopeLabel(op: SessionConflict["op"], where: (target: ReturnType<typeof opScope>["target"]) => string): string {
  const { target, field } = opScope(op);
  if (field.startsWith("@")) return `${where(target)} · ${field.includes("order") ? "顺序" : "增删"}`;
  const spec = fieldSpec(target.kind, field);
  return `${where(target)} · ${spec?.label ?? field}`;
}

export function restorePointsKey(projectId: string, shotId: string) {
  return [...creatorProjectsQueryRoot, projectId, "shot", shotId, "restore-points"] as const;
}

export function SaveStatusButton({
  projectId,
  shotId,
  status,
  error,
  conflicts,
  rejections,
  where,
  previewing,
  onPreview,
  onRestore,
  onKeepMine,
  onDismiss,
  onRetry,
}: {
  projectId: string;
  shotId: string;
  status: SaveStatus;
  error: string | null;
  conflicts: readonly SessionConflict[];
  rejections: readonly SessionRejection[];
  where: (target: ReturnType<typeof opScope>["target"]) => string;
  previewing: string | null;
  onPreview: (point: RestorePointSummary) => void;
  onRestore: (point: RestorePointSummary) => Promise<void>;
  onKeepMine: (id: string) => void;
  onDismiss: (id: string) => void;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, trigger);
  const points = useQuery({
    queryKey: restorePointsKey(projectId, shotId),
    queryFn: () => api.creatorShotRestorePoints(projectId, shotId),
    enabled: open,
    staleTime: 10_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!open) setFailure(null);
  }, [open]);
  const attention = conflicts.length + rejections.length;
  return (
    <div className="shc-save" ref={anchor}>
      <button
        ref={trigger}
        type="button"
        className={`shc-save-btn status-${status}${attention ? " attention" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {status === "saved" ? <IslandIcon name="check" size={16} /> : <i className="shc-save-dot" aria-hidden />}
        <span role="status">{STATUS_LABEL[status]}</span>
        {attention > 0 && <span className="shc-save-count">{attention} 处待处理</span>}
        <IslandIcon name="chevron" size={14} />
      </button>
      {open && (
        <div className="shc-save-pop" role="dialog" aria-label="保存状态与恢复点">
          {status === "failed" && (
            <section className="shc-save-alert">
              <p>
                <strong>保存失败</strong>
                {error ? `：${error}` : ""}。改动还在这个页面里，会自动重试；这时关掉页面会丢。
              </p>
              <button type="button" className="shc-link-btn" onClick={onRetry}>
                现在重试
              </button>
            </section>
          )}
          {conflicts.length > 0 && (
            <section className="shc-save-list">
              <h4>别处也改了这几处</h4>
              <p className="shc-save-note">另一个标签页或 AI 小秘书改了同一个字段。选一个留下；改的是别的拍或别的字段时已经自动合并了。</p>
              {conflicts.map((c) => (
                <div key={c.id} className="shc-save-row">
                  <span>{scopeLabel(c.op, where)}</span>
                  <button type="button" className="shc-link-btn" onClick={() => onKeepMine(c.id)}>
                    保留我的
                  </button>
                  <button type="button" className="shc-link-btn" onClick={() => onDismiss(c.id)}>
                    用现在的
                  </button>
                </div>
              ))}
            </section>
          )}
          {rejections.length > 0 && (
            <section className="shc-save-list">
              <h4>这几处没保存上</h4>
              {rejections.map((r) => (
                <div key={r.id} className="shc-save-row">
                  <span>
                    {scopeLabel(r.op, where)}：{r.message}
                  </span>
                  <button type="button" className="shc-link-btn" onClick={() => onDismiss(r.id)}>
                    知道了
                  </button>
                </div>
              ))}
            </section>
          )}
          <header className="shc-save-head">
            <h4>恢复点</h4>
            <span>保留 30 天</span>
          </header>
          <p className="shc-save-note">改动自动保存，⌘Z 管这次打开页面期间的改动。要回到更早的样子，从这里恢复。</p>
          {points.isLoading && <p className="shc-save-note">正在读恢复点…</p>}
          {points.error && <p className="form-error">{points.error instanceof Error ? points.error.message : "读不到恢复点"}</p>}
          {points.data && points.data.items.length === 0 && <p className="shc-save-note">还没有恢复点。停手一阵后再改、导入剧本、AI 小秘书改动之前都会自动留一个。</p>}
          <ul className="shc-points">
            {points.data?.items.map((p) => (
              <li key={p.id} className={previewing === p.id ? "current" : undefined}>
                <div className="shc-point-text">
                  <strong>{formatPointTime(p.createdAt)}</strong>
                  <span>{RESTORE_REASON_LABEL[p.reason]}</span>
                  <small>
                    {p.title ? `「${p.title}」 · ` : ""}
                    {p.beats} 拍 · {p.lines} 句台词
                  </small>
                </div>
                <div className="shc-point-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onPreview(p);
                      setOpen(false);
                    }}
                  >
                    预览
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={async () => {
                      setBusy(p.id);
                      setFailure(null);
                      try {
                        await onRestore(p);
                        setOpen(false);
                      } catch (err) {
                        setFailure(err instanceof Error ? err.message : "恢复失败，请重试");
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    {busy === p.id ? "恢复中…" : "恢复到这一版"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {failure && <p className="form-error">{failure}</p>}
          <p className="shc-save-foot">预览只是看，不会改动。恢复之前也会先留一个恢复点。</p>
        </div>
      )}
    </div>
  );
}
