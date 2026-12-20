"use client";

/** 调用详情(明细的侧边面板):调用、模型与渠道、计价、核对记录;在创作者电脑上跑的(ADR-092)多一行执行设备,计价按「自带」 */
import { skillLabel, type LedgerDetail } from "@actiwave/api";
import { useAdminLedgerDetail } from "@actiwave/api/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import {
  ORIGIN_LABEL,
  STATE_LABEL,
  STATE_TONE,
  money,
  yuan,
} from "@/lib/usage-format";
import { effortLabel, osLabel } from "@/lib/codex-link";

const full = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", { hour12: false });

function duration(from: string, to: string): string {
  const s = Math.max(
    0,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000),
  );
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  return m < 60
    ? `${m} 分 ${s % 60} 秒`
    : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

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

export function LedgerDetailSheet({
  id,
  onClose,
}: {
  id: string | null;
  onClose: () => void;
}) {
  const { data, isLoading, error } = useAdminLedgerDetail(id);
  return (
    <SideSheet
      open={id !== null}
      title="调用详情"
      onClose={onClose}
      width={540}
      guardChanges={false}
    >
      {isLoading || !data ? (
        error ? (
          <p className="form-error">
            {error instanceof Error ? error.message : "读取失败"}
          </p>
        ) : (
          <Loading />
        )
      ) : (
        <Detail d={data} />
      )}
    </SideSheet>
  );
}

/** 执行设备:「林夏的 MacBook Pro · macOS · 连接器 0.1.0 · Codex 0.179.0」 */
function deviceText(local: NonNullable<LedgerDetail["local"]>): string {
  if (!local.device) return "—";
  return [
    local.device,
    local.os ? osLabel(local.os) : null,
    local.link ? `连接器 ${local.link}` : null,
    local.codex ? `Codex ${local.codex}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Detail({ d }: { d: LedgerDetail }) {
  const [copied, setCopied] = useState(false);
  const ident = d.callId ?? d.id;
  const local = d.local;
  return (
    <div className="task-detail usage-detail">
      <p className="usage-detail-state">
        <span className={`ai-status ${STATE_TONE[d.state]}`}>
          {STATE_LABEL[d.state]}
        </span>
        {d.reason && <span className="row-sub">{d.reason}</span>}
      </p>
      <section>
        <h5>调用</h5>
        <Meta
          rows={[
            [
              "调用 ID",
              <span key="id" className="mono">
                {d.callId ?? "（迁移的旧流水，没有调用记录）"}
              </span>,
            ],
            ["创作者", d.payer?.name ?? "平台"],
            ...(d.initiator && d.initiator.id !== d.payer?.id
              ? [["发起人", d.initiator.name] as [string, ReactNode]]
              : []),
            ["作品", d.project?.title ?? "—"],
            [
              "技能",
              <span key="skill">
                {skillLabel(d.skill)}{" "}
                <span className="mono ai-dim">{d.skill}</span>
              </span>,
            ],
            [
              "发起方",
              `${ORIGIN_LABEL[d.origin]}${d.originRef ? ` · ${d.originRef}` : ""}`,
            ],
            [
              "受理 → 完成",
              d.settledAt
                ? `${full(d.acceptedAt)} → ${full(d.settledAt)}（${duration(d.acceptedAt, d.settledAt)}）`
                : `${full(d.acceptedAt)} → 未完成`,
            ],
          ]}
        />
      </section>
      <section>
        <h5>模型与渠道</h5>
        <Meta
          rows={[
            [
              "模型",
              `${d.modelName}${d.triedModels.length ? `（已切换：${d.triedModels.join("、")} 未受理）` : ""}`,
            ],
            [
              "渠道",
              <span key="ch">
                {d.channel?.name ?? "—"} ·{" "}
                <span className="mono">{d.upstream || "—"}</span>
              </span>,
            ],
            ...(local
              ? ([
                  [
                    "Codex 模型",
                    local.model
                      ? `${local.model} · ${effortLabel(local.effort)}`
                      : "—",
                  ],
                  ["执行设备", deviceText(local)],
                  ...(local.ms != null
                    ? [
                        [
                          "Codex 用时",
                          `${Math.max(1, Math.round(local.ms / 1000))} 秒`,
                        ] as [string, ReactNode],
                      ]
                    : []),
                ] as [string, ReactNode][])
              : ([
                  [
                    "渠道任务 ID",
                    d.vendorTaskId ? (
                      <span key="task" className="mono">
                        {d.vendorTaskId}
                      </span>
                    ) : (
                      "—"
                    ),
                  ],
                ] as [string, ReactNode][])),
            ["规格", d.spec ?? "—"],
            ...(d.error ? [["调用结果", d.error] as [string, ReactNode]] : []),
          ]}
        />
      </section>
      <section>
        <h5>计价</h5>
        {local ? (
          <Meta
            rows={[
              ["点数", "0 点（自带模型，不扣额度池）"],
              ["成本", "¥0（由创作者的 ChatGPT 套餐承担）"],
              ["平台保险丝", "不计入"],
            ]}
          />
        ) : (
          <Meta
            rows={[
              [
                "成本",
                d.costMilli != null
                  ? `${yuan(d.costMilli)}${d.currency && d.costMicro != null && d.currency !== "CNY" ? `（${money(d.costMicro, d.currency)}）` : ""}`
                  : "未知",
              ],
              ["计算方式", d.costBasis ?? "—"],
              [
                "预估",
                d.estimatedMilli != null ? yuan(d.estimatedMilli) : "未知",
              ],
              [
                "成本价版本",
                d.costVersion ? (
                  <span key="v" className="mono">
                    {d.costVersion.slice(0, 12)}
                  </span>
                ) : (
                  "—"
                ),
              ],
              [
                "额度模式",
                `${d.mode === "enforce" ? "强制" : "影子"}${d.wouldReject ? " · 受理时已超额（影子模式只记录）" : ""}`,
              ],
            ]}
          />
        )}
      </section>
      {d.adjustments.length > 0 && (
        <section>
          <h5>核对记录</h5>
          <ul className="usage-adjustments">
            {d.adjustments.map((a) => (
              <li key={a.id}>
                <span>
                  {full(a.createdAt)} · {a.actor?.name ?? "—"}
                </span>
                <span>
                  {
                    STATE_LABEL[
                      a.previousStatus === "held" ? "running" : a.previousStatus
                    ]
                  }{" "}
                  {a.previousMilli != null ? yuan(a.previousMilli) : ""} →{" "}
                  {STATE_LABEL[a.outcome === "held" ? "running" : a.outcome]}{" "}
                  {yuan(a.costMilli)}
                </span>
                <span className="row-sub">{a.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="graph-panel-actions ai-sheet-actions">
        <button
          type="button"
          className="graph-btn"
          onClick={async () => {
            await navigator.clipboard?.writeText(ident);
            setCopied(true);
          }}
        >
          {copied ? "已复制" : "复制调用 ID"}
        </button>
        {d.status === "needs_reconciliation" && (
          <Link className="graph-btn primary" href="/admin/llm/usage/pending">
            去核对
          </Link>
        )}
      </div>
    </div>
  );
}
