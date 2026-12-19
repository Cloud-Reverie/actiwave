"use client";

/**
 * 对话记录的一轮(侧边面板):状态、这一轮的信息和花费、消息(工具调用带参数和给模型的结果)、
 * 记在这一轮名下的改动、模型调用(账本)、发起时抄下的设置。只读。
 */
import { PERSONAS, skillLabel, type AssistantAuditMessage, type AssistantAuditRunDetail, type AssistantChangeset } from "@actiwave/api";
import { useAdminAssistantRun } from "@actiwave/api/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { count, points, STATE_LABEL, STATE_TONE, stamp, utcDay, yuan } from "@/lib/usage-format";
import { askOf, duration, RUN_STATUS_LABEL, RUN_STATUS_TONE, stopLabel } from "./labels";

const full = (iso: string) => new Date(iso).toLocaleString("zh-CN", { hour12: false });

const CHANGESET_LABEL: Record<AssistantChangeset["status"], string> = { pending: "待应用", applied: "已应用", discarded: "已放弃", undone: "已撤销" };
const CHANGESET_TONE: Record<AssistantChangeset["status"], string> = { pending: "warn", applied: "ok", discarded: "off", undone: "off" };

function Meta({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="task-meta">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AuditRunSheet({ id, onClose, onFilter }: { id: string | null; onClose: () => void; onFilter: (k: "userId" | "projectId", id: string) => void }) {
  const { data, isLoading, error } = useAdminAssistantRun(id);
  return (
    <SideSheet open={id !== null} title="这一轮的记录" onClose={onClose} width={640} guardChanges={false}>
      {isLoading || !data ? (
        error ? <p className="form-error">{error instanceof Error ? error.message : "读取失败"}</p> : <Loading />
      ) : (
        <Detail d={data} onFilter={onFilter} />
      )}
    </SideSheet>
  );
}

function Detail({ d, onFilter }: { d: AssistantAuditRunDetail; onFilter: (k: "userId" | "projectId", id: string) => void }) {
  const r = d.run;
  const [copied, setCopied] = useState(false);
  const ask = askOf(r);
  const day = utcDay(new Date(r.createdAt));
  return (
    <div className="task-detail usage-detail asst-audit">
      <p className="usage-detail-state">
        <span className={`ai-status ${RUN_STATUS_TONE[r.status]}`}>
          {RUN_STATUS_LABEL[r.status]}
          {stopLabel(r.stopReason) && r.stopReason !== r.status ? ` · ${stopLabel(r.stopReason)}` : ""}
        </span>
        {r.error && <span className="row-sub">{r.error}</span>}
      </p>
      <section>
        <h5>这一轮</h5>
        <Meta
          rows={[
            ["轮次 ID", <span key="id" className="mono">{r.id}</span>],
            [
              "创作者",
              <button key="u" type="button" className="link-btn" onClick={() => onFilter("userId", r.user.id)} title="只看这位创作者">
                {r.user.name}
              </button>,
            ],
            [
              "作品",
              r.project ? (
                <button key="p" type="button" className="link-btn" onClick={() => onFilter("projectId", r.project!.id)} title="只看这部作品">
                  {r.project.title}
                </button>
              ) : (
                "—"
              ),
            ],
            ["对话", r.threadTitle || "(未命名对话)"],
            ["说的话", <span key="ask" className={ask.dim ? "ai-dim" : undefined}>{ask.text}</span>],
            ["人设", PERSONAS[r.persona]?.name ?? r.persona],
            ["模型", r.modelKey ? <span key="m" className="mono">{r.modelKey}</span> : "—"],
            ["提示词", `第 ${d.promptVersion} 版`],
            ["执行", r.worker ? <span key="w">worker <span className="mono">{r.worker}</span></span> : "server 进程内"],
            ["发起 → 结束", `${full(r.createdAt)} → ${r.finishedAt ? `${full(r.finishedAt)}（${duration(r.createdAt, r.finishedAt)}）` : "未结束"}`],
          ]}
        />
      </section>
      <section>
        <h5>用量与花费</h5>
        <Meta
          rows={[
            ["步数", `${r.steps} 步 · ${r.toolCalls} 次工具 · ${r.changesets} 批改动`],
            ["tokens", `输入 ${count(r.usage.input)} · 输出 ${count(r.usage.output)} · 缓存读 ${count(r.usage.cacheRead)}`],
            ["成本", yuan(r.costMilli)],
            ["点数", `对话 ${points(r.chatMpt)} · 生成 ${points(r.creationMpt)}`],
          ]}
        />
      </section>
      <section>
        <h5>消息</h5>
        {d.messages.length ? <Messages messages={d.messages} /> : <p className="ai-dim">这一轮没有落库的消息</p>}
      </section>
      {d.changesets.length > 0 && (
        <section>
          <h5>改动</h5>
          {d.changesets.map((c) => (
            <ChangesetBlock key={c.id} c={c} />
          ))}
        </section>
      )}
      <section>
        <h5>模型调用</h5>
        {d.calls.length ? (
          <ul className="usage-adjustments">
            {d.calls.map((c) => (
              <li key={c.id}>
                <span>
                  {stamp(c.acceptedAt)} · {skillLabel(c.skill)} · {c.modelName}
                  {c.spec ? ` · ${c.spec}` : ""}
                </span>
                <span>
                  <span className={`ai-status ${STATE_TONE[c.state]}`}>{STATE_LABEL[c.state]}</span>{" "}
                  {c.costMilli != null ? yuan(c.costMilli) : c.estimatedMilli != null ? `约 ${yuan(c.estimatedMilli)}` : "成本未知"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ai-dim">账本里没有这一轮的调用</p>
        )}
        <Link className="row-sub" href={`/admin/llm/usage/ledger?origin=assistant&originRef=${r.id}&from=${day}&to=${utcDay()}`}>
          在用量明细里看
        </Link>
      </section>
      <section>
        <details>
          <summary className="row-sub">发起时的设置</summary>
          <pre className="task-prompt-full">{JSON.stringify(d.limits, null, 2)}</pre>
        </details>
      </section>
      <div className="graph-panel-actions ai-sheet-actions">
        <button
          type="button"
          className="graph-btn"
          onClick={async () => {
            await navigator.clipboard?.writeText(r.id);
            setCopied(true);
          }}
        >
          {copied ? "已复制" : "复制轮次 ID"}
        </button>
      </div>
    </div>
  );
}

function Messages({ messages }: { messages: AssistantAuditMessage[] }) {
  return (
    <ol className="asst-audit-msgs">
      {messages.map((m) => (
        <li key={m.id} className={`asst-audit-msg ${m.role}`}>
          <span className="row-sub">
            {m.role === "user" ? "创作者" : "小秘书"} · {stamp(m.createdAt)}
            {m.failed ? " · 没答完" : ""}
          </span>
          {m.text && <p className="asst-audit-text">{m.text}</p>}
          {m.tools.map((t) => (
            <details key={t.callId} className={`asst-audit-tool${t.isError ? " bad" : ""}`}>
              <summary>
                <span>{t.label}</span> <span className="mono ai-dim">{t.name}</span>
                {t.summary != null && <span className="row-sub"> · {t.summary}</span>}
              </summary>
              <span className="row-sub">参数</span>
              <pre className="task-prompt-full">{t.args}</pre>
              <span className="row-sub">{t.isError ? "出错(给模型的原文)" : "结果(给模型的原文)"}</span>
              <pre className="task-prompt-full">{t.result ?? "(没有结果:这一步没走完)"}</pre>
            </details>
          ))}
        </li>
      ))}
    </ol>
  );
}

function ChangesetBlock({ c }: { c: AssistantChangeset }) {
  return (
    <div className="asst-audit-changeset">
      <span>
        <span className={`ai-status ${CHANGESET_TONE[c.status]}`}>{CHANGESET_LABEL[c.status]}</span>
        <span className="row-sub">
          {" "}
          · {c.items.length} 项 · 建于 {stamp(c.createdAt)}
          {c.appliedAt ? ` · 应用于 ${stamp(c.appliedAt)}${c.auto ? "(直接应用)" : ""}` : ""}
          {c.undoneAt ? ` · 撤销于 ${stamp(c.undoneAt)}` : ""}
        </span>
      </span>
      <ul className="usage-adjustments">
        {c.items.map((i) => (
          <li key={i.id}>
            <span>
              {i.group.title} · {i.where} · {i.field}
            </span>
            {i.before != null && <span className="row-sub">原:{i.before}</span>}
            {i.after != null && <span>改:{i.after}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
