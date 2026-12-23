"use client";

/**
 * 小秘书区的公用小部件:页头、作品小封面、改动状态、作品筛选、去作品里接着对话的链接。
 */
import { ASSISTANT_OUTSIDE, type AssistantChangeRow } from "@actiwave/api";
import { useAssistantMemos } from "@actiwave/api/react";
import type { ReactNode } from "react";

/** 去作品里、在面板中打开这段对话(页面读到 ?assistant= 就打开面板并切到这段对话);不在作品里的对话在「我的作品」打开 */
export const threadHref = (project: { id: string } | null, threadId: string) => `/create/projects${project ? `/${project.id}` : ""}?assistant=${threadId}`;

/** 不属于任何作品的对话(ADR-093),作品名的位置写这个 */
export const NO_WORK = "不在作品里";

const TONES = ["mystery", "xianxia", "family", "history", "scifi"] as const;
/** 作品没有封面色:按作品 id 稳定取一种题材色 */
function toneOf(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length]!;
}

export function Cover({ project, size = 28 }: { project: { id: string; title: string }; size?: number }) {
  return (
    <span className={`ah-cover ${toneOf(project.id)}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden>
      {[...project.title.trim()][0] ?? "作"}
    </span>
  );
}

export function Head({ title, sub, children }: { title: string; sub: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      {children}
    </div>
  );
}

export const CHANGE_STATE: Record<AssistantChangeRow["status"], [string, string]> = {
  pending: ["待确认", "warn"],
  applied: ["已应用", "ok"],
  undone: ["已撤销", "muted"],
  discarded: ["未应用", "muted"],
};

/** 「还可撤销 28 天」;过了期限或不能撤销为空 */
export function undoLeft(row: Pick<AssistantChangeRow, "undoUntil">, now = Date.now()): string | null {
  if (!row.undoUntil) return null;
  const ms = new Date(row.undoUntil).getTime() - now;
  if (ms <= 0) return null;
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days} 天内可撤销`;
  const hours = Math.max(1, Math.floor(ms / 3_600_000));
  return `${hours} 小时内可撤销`;
}

export function Chip({ row }: { row: Pick<AssistantChangeRow, "status" | "undoUntil"> }) {
  const [label, tone] = CHANGE_STATE[row.status];
  const left = row.status === "applied" ? undoLeft(row) : null;
  return (
    <>
      <span className={`ah-chip ${tone}`}>{label}</span>
      {left && <span className="ah-left">{left}</span>}
    </>
  );
}

/** 「刚刚」「12 分钟前」「今天 20:51」「昨天 21:40」「12-18 22:40」「2025-12-18」 */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const min = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const time = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return `今天 ${time}`;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${time}`;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d.getFullYear() !== now.getFullYear()) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

/** 作品筛选:自己的作品(取自创作备忘列表,它列出全部自己的作品) */
export function WorkFilter({ value, onChange, outside }: { value: string; onChange: (projectId: string) => void; /** 能不能只看不在作品里的对话 */ outside?: boolean }) {
  const works = useAssistantMemos();
  const list = [...(works.data?.items ?? [])].map((m) => m.project).sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
  return (
    <span className="ah-select">
      <select aria-label="作品" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">全部作品</option>
        {outside && <option value={ASSISTANT_OUTSIDE}>{NO_WORK}</option>}
        {list.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
    </span>
  );
}

/** 列表读不到时的一行提示 */
export function LoadError({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="form-error">{error instanceof Error ? error.message : "读取失败，请刷新重试"}</p>;
}
