"use client";

import { useEffect, useState, type ReactNode } from "react";
import { slotLabel } from "@/lib/slot-label";
import { ListView, type ListViewColumn } from "@/components/list-view";
import { SideSheet } from "@/components/side-sheet";
import {
  useCreatorCredits,
  useCreatorImageModels,
  useCreatorTasks,
  type AssetTask,
  type ExportQueueItem,
  type TaskQueueItem,
} from "@actiwave/api/react";
import type { TaskSpend } from "@actiwave/api";
import Link from "next/link";
import { points } from "@/lib/usage-format";
import { TERMS } from "@/lib/terms";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { Tabs } from "@/components/tabs";

/**
 * 任务队列(统一视图):AI 生成任务(agent)与导出构建任务(builder)一个列表。
 * 状态归一四态(pending/running/done/failed),行点击按 kind 开对应详情;
 * 有进行中任务时 hook 自动轮询(3s)。
 */

const STATUS_LABEL: Record<TaskQueueItem["status"], string> = {
  pending: "排队中",
  running: "进行中",
  done: "已完成",
  failed: "失败",
};

const KIND_LABEL: Record<AssetTask["kind"], string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
  other: "其他",
};

function StatusBadge({
  status,
  reconcile,
}: {
  status: TaskQueueItem["status"];
  reconcile?: boolean;
}) {
  return (
    <span className={`task-status s-${status}`}>
      {reconcile ? "待核对" : STATUS_LABEL[status]}
    </span>
  );
}

/** 排队位置与预计时间(整改计划阶段 4):估算值,按最近完成任务的实际耗时推算 */
function queueText(task: AssetTask | null | undefined): string | null {
  const q = task?.queue;
  if (!q || (task.status !== "pending" && task.status !== "generating")) return null;
  const eta = q.etaSec === null ? null : q.etaSec < 60 ? "不到 1 分钟" : `约 ${Math.round(q.etaSec / 60)} 分钟`;
  if (task.status === "generating") return eta ? `预计还要${eta}` : null;
  const pos = q.ahead === 0 ? "下一个就轮到" : `前面还有 ${q.ahead} 个`;
  return eta ? `${pos} · ${eta}后完成` : pos;
}

/** 每秒刷新一次的当前时间(只在有电脑正在出的图时走,显示「已用 N 秒」) */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * 在创作者自己电脑上出的图(我的 Codex,ADR-092 第三期):排队等电脑、电脑在出(已用几秒)。
 * 平台的排队估算对它没有意义,用这一句代替
 */
function localText(task: AssetTask | null | undefined, now: number): string | null {
  const local = task?.local;
  if (!local || (local.state !== "queued" && local.state !== "running")) return null;
  const device = local.device ?? "你的电脑";
  if (local.state === "running") {
    const sec = local.startedAt ? Math.max(0, Math.round((now - Date.parse(local.startedAt)) / 1000)) : null;
    return `在你的电脑上生成中 · ${device}${sec !== null ? ` · 已用 ${sec} 秒` : ""}`;
  }
  if (!local.online) return `等你的电脑「${device}」上线`;
  return local.ahead > 0 ? `等你的电脑完成前面 ${local.ahead} 张` : "等你的电脑领取";
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  return d.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 一个生成任务的花费(ADR-085):预占中显示预估点数,完成显示实际扣点,未取回的显示已退回 */
function SpendCell({ spend }: { spend: TaskSpend | null | undefined }) {
  if (!spend) return <span className="ai-dim">—</span>;
  const switched = spend.switched ? " · 已切换模型，按实际模型计价" : "";
  if (spend.state === "running" || spend.state === "retrieving" || spend.state === "needs_reconciliation") {
    return (
      <span className="ai-cell-two">
        <span>约 {points(spend.heldMpt + spend.usedMpt)}</span>
        <span className="row-sub">
          {spend.state === "needs_reconciliation" ? "预占中 · 待核对" : "预占中"}
          {switched}
        </span>
      </span>
    );
  }
  if (spend.usedMpt > 0 || spend.state === "settled") {
    return (
      <span className="ai-cell-two">
        <span>{points(spend.usedMpt)}</span>
        <span className="row-sub">
          已扣 · 按实际用量{spend.refundedMpt > 0 ? ` · 另退回 ${points(spend.refundedMpt)}` : ""}
          {switched}
        </span>
      </span>
    );
  }
  if (spend.state === "undelivered") {
    return (
      <span className="ai-cell-two">
        <span>0 点</span>
        <span className="row-sub">
          {points(spend.refundedMpt)}已退回{spend.pool ? `「${spend.pool}」` : ""}
        </span>
      </span>
    );
  }
  return (
    <span className="ai-cell-two">
      <span>0 点</span>
      <span className="row-sub">未扣点</span>
    </span>
  );
}

/** 创作端 · 任务队列:生成 + 构建统一列表(跨项目),进行中自动刷新 */
export default function TasksPage() {
  const { data, isLoading, error, refetch } = useCreatorTasks();
  const { data: credits } = useCreatorCredits();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<
    "all" | "asset" | "export" | "attention"
  >("all");
  const items = data?.items;
  const visible = items?.filter(
    (t) =>
      filter === "all" ||
      filter === t.kind ||
      (filter === "attention" &&
        (t.status === "failed" || t.assetTask?.requiresReconciliation)),
  );
  const selected = items?.find((t) => t.id === selectedId) ?? null;
  const holding = items?.reduce((n, t) => n + (t.assetTask?.spend?.heldMpt ?? 0), 0) ?? 0;
  const activeCount =
    items?.filter((t) => t.status === "pending" || t.status === "running")
      .length ?? 0;
  // 我的 Codex(ADR-092):在线状态取自电脑上出的图;没有这类任务时不显示
  const localTasks = items?.filter((t) => t.assetTask?.local) ?? [];
  const localActive = localTasks.filter((t) => t.status === "pending" || t.status === "running").length;
  const localOnline = localTasks.some((t) => t.assetTask?.local?.online);
  const now = useNow(localTasks.some((t) => t.assetTask?.local?.state === "running"));

  const columns: ListViewColumn<TaskQueueItem>[] = [
    {
      key: "status",
      header: "状态",
      render: (t) => (
        <>
          <StatusBadge
            status={t.assetTask?.local?.state === "queued" ? "pending" : t.status}
            reconcile={t.assetTask?.requiresReconciliation}
          />
          {t.assetTask?.local
            ? localText(t.assetTask, now) && <span className="task-queue">{localText(t.assetTask, now)}</span>
            : queueText(t.assetTask) && <span className="task-queue">{queueText(t.assetTask)}</span>}
        </>
      ),
    },
    {
      key: "kind",
      header: "类型",
      render: (t) =>
        t.kind === "export"
          ? "构建 · Mac 应用"
          : `生成 · ${KIND_LABEL[t.assetTask?.kind ?? "other"]}`,
    },
    { key: "project", header: "项目", render: (t) => t.projectTitle },
    {
      key: "title",
      header: "任务 · 摘要",
      render: (t) => (
        <>
          {t.title}
          <em className="task-slot"> · {t.summary}</em>
        </>
      ),
    },
    {
      key: "pool",
      header: "额度池",
      render: (t) =>
        t.assetTask?.local ? (
          <span className="ai-chip self">自带</span>
        ) : t.kind === "asset" && t.assetTask?.spend?.pool ? (
          t.assetTask.spend.pool
        ) : (
          <span className="ai-dim">—</span>
        ),
    },
    {
      key: "spend",
      header: "点数",
      align: "right",
      render: (t) =>
        t.assetTask?.local ? (
          <span className="ai-cell-two">
            <span>{points(0)}</span>
            <span className="row-sub">不扣点数</span>
          </span>
        ) : t.kind === "asset" ? (
          <SpendCell spend={t.assetTask?.spend} />
        ) : (
          <span className="ai-dim">—</span>
        ),
    },
    {
      key: "createdAt",
      header: "创建时间",
      render: (t) => (
        <span title={new Date(t.createdAt).toLocaleString("zh-CN")}>
          {formatTime(t.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <>
      <ListView
        title={
          <>
            任务队列
            {activeCount > 0 && (
              <span className="task-active-count">
                {activeCount} 个进行中 · 自动刷新
              </span>
            )}
          </>
        }
        toolbar={
          <>
            <Tabs
              className="card-size-switch"
              label="任务类型"
              size="sm"
              value={filter}
              onChange={setFilter}
              items={[
                { value: "all", label: "全部" },
                { value: "asset", label: "AI 生成" },
                { value: "export", label: "应用导出" },
                { value: "attention", label: "需处理" },
              ]}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void refetch()}
            >
              刷新
            </button>
          </>
        }
        banner={
          <div className="task-spend-bar">
            <div>
              <small>可用于生成</small>
              <strong>{credits ? points(credits.generateMpt) : "—"}</strong>
            </div>
            <span className="task-spend-sep" aria-hidden />
            <div>
              <small>正在预占</small>
              <strong>{points(holding)}</strong>
            </div>
            <span className="task-spend-sep" aria-hidden />
            {localTasks.length > 0 && (
              <>
                <div>
                  <small>我的 Codex</small>
                  <strong className={localOnline ? "task-local on" : "task-local"}>
                    {localOnline ? "在线" : "离线"}
                    {localActive > 0 ? ` · ${localActive} 个任务进行中` : ""}
                  </strong>
                </div>
                <span className="task-spend-sep" aria-hidden />
              </>
            )}
            <p className="task-spend-note">
              预占的点数在任务完成后按实际用量结算；渠道失败不扣点，渠道已出结果但平台未能取回的退回原额度池。
            </p>
            <Link href="/create/quota">我的额度 →</Link>
          </div>
        }
        columns={columns}
        rows={visible}
        getRowKey={(t) => t.id}
        loading={isLoading}
        error={error instanceof Error ? error.message : null}
        emptyText={
          filter === "all"
            ? "还没有任务。可以从人物/场景生成素材，或发布后导出应用。"
            : "当前筛选下没有任务。"
        }
        onRowClick={(t) => setSelectedId(t.id)}
        footer={
          <span className="hint">
            当前显示 {visible?.length ?? 0} / {items?.length ?? 0} 条 ·
            仅查询最近 50 条生成与导出记录
          </span>
        }
      />

      <SideSheet
        open={selected !== null}
        title="任务详情"
        onClose={() => setSelectedId(null)}
      >
        {selected?.kind === "asset" && selected.assetTask && (
          <TaskDetail key={selected.id} task={selected.assetTask} />
        )}
        {selected?.kind === "export" && selected.exportJob && (
          <ExportDetail job={selected.exportJob} />
        )}
      </SideSheet>
    </>
  );
}

/** 导出构建任务详情(ADR-034):元信息 + 产物下载 + 失败原因 */
function ExportDetail({ job }: { job: ExportQueueItem }) {
  const mb =
    job.totalBytes != null ? `${(job.totalBytes / 1048576).toFixed(1)}MB` : "—";
  const rows: [string, ReactNode][] = [
    ["项目", job.projectTitle],
    ["目标", "Mac 应用（.app.zip）"],
    ["版本", `v${job.version}`],
    ["状态", <StatusBadge key="s" status={job.status} />],
    ["资产数", `${job.fileCount ?? 0} 个`],
    ["下载体积", mb],
    ["创建时间", new Date(job.createdAt).toLocaleString("zh-CN")],
    ["更新时间", new Date(job.updatedAt).toLocaleString("zh-CN")],
  ];
  return (
    <div className="task-detail">
      <section>
        <h5>产物</h5>
        {job.status === "done" && job.downloadUrl ? (
          <p>
            <a href={job.downloadUrl} download>
              下载 .app.zip({mb})
            </a>
            <span className="hint" style={{ display: "block", marginTop: 6 }}>
              ad-hoc 签名：首次打开需右键 → 打开（或终端 xattr -cr 清除隔离）
            </span>
          </p>
        ) : job.status === "failed" ? (
          <p className="form-error">{job.error ?? "构建失败（未记录原因）"}</p>
        ) : (
          <p className="hint">
            {job.status === "pending"
              ? "排队等待构建机领取…"
              : "构建机正在 flutter build…"}
          </p>
        )}
      </section>
      <section>
        <h5>任务信息</h5>
        <dl className="task-meta">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function TaskDetail({ task }: { task: AssetTask }) {
  const qc = useQueryClient();
  const now = useNow(task.local?.state === "running");
  // 「改用平台模型重试」按平台默认的出图模型估价(ADR-092 第三期)
  const platformModel = useCreatorImageModels().data?.items.find((m) => m.isDefault);
  const [adopting, setAdopting] = useState(false);
  // 已采纳来自服务端显式状态,本地置 true 只做点击后的即时反馈
  const [adopted, setAdopted] = useState(task.adopted);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  /** 定妆照候选(ADR-056):挑其中一张写入人物的定妆照 */
  const adoptAnchor = async (variant: string) => {
    setAdopting(true);
    setActionError(null);
    try {
      await api.creatorAdoptAsset(task.projectId, task.id, { variant });
      setAdopted(true);
      await qc.invalidateQueries({ queryKey: ["creator"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "采纳失败");
    } finally {
      setAdopting(false);
    }
  };

  const adopt = async () => {
    setAdopting(true);
    setActionError(null);
    try {
      await api.creatorAdoptAsset(task.projectId, task.id);
      setAdopted(true);
      // 采纳转正后 url 换正式地址,刷新列表
      await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "采纳失败");
    } finally {
      setAdopting(false);
    }
  };

  /** 重试只补失败槽位:已成功的产物不重生成(按槽位失败语义,server /retry + agent 按 items[].ext 跳过) */
  const retry = async (route?: "platform") => {
    setRetrying(true);
    setActionError(null);
    try {
      await api.creatorRetryAsset(task.projectId, task.id, route);
      await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "重试失败");
    } finally {
      setRetrying(false);
    }
  };

  const failedSlots = task.items?.filter((it) => it.error) ?? [];
  const okSlots = task.items?.filter((it) => !it.error && it.url) ?? [];

  /** 部分采纳:放弃失败槽位,成功的几张直接挂卡(失败槽位的费用核对不受影响) */
  const adoptPartial = async () => {
    setAdopting(true);
    setActionError(null);
    try {
      await api.creatorAdoptPartial(task.projectId, task.id);
      setAdopted(true);
      await qc.invalidateQueries({ queryKey: ["creator", "tasks"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "采纳失败");
    } finally {
      setAdopting(false);
    }
  };

  const rows: [string, ReactNode][] = [
    ["项目", task.projectTitle],
    [
      "卡片 · 槽位",
      task.entityName
        ? `${task.entityName}${task.slot ? ` · ${slotLabel(task.slot)}` : ""}`
        : "自由生成（未挂卡片）",
    ],
    ["类型", KIND_LABEL[task.kind]],
    ["skill", task.skill ?? "—"],
    ["模型", task.local ? `我的 Codex（本机）${task.local.device ? ` · ${task.local.device}` : ""}` : task.model ?? "—"],
    [
      "尺寸",
      task.width && task.height ? `${task.width} × ${task.height}` : "—",
    ],
    ["创建时间", new Date(task.createdAt).toLocaleString("zh-CN")],
    ["更新时间", new Date(task.updatedAt).toLocaleString("zh-CN")],
  ];
  return (
    <div className="task-detail">
      <section>
        <h5>输入</h5>
        {task.items && task.items.length > 1 ? (
          <dl className="task-prompts">
            {task.items.map((it) => (
              <div key={it.slot}>
                <dt>{slotLabel(it.slot)}</dt>
                <dd>{it.prompt}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="task-prompt-full">{task.prompt ?? "—"}</p>
        )}
      </section>
      <section>
        <h5>输出</h5>
        {task.status === "ready" && task.items && task.items.length > 0 ? (
          <>
            {/* 图组:每槽位一张,槽位中文名标注 */}
            <div className="task-items">
              {task.items.map((it) => (
                <figure key={it.slot} className="task-item">
                  <a
                    href={it.url ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="task-output"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
                    {it.url && (
                      <img src={it.url} alt={it.prompt.slice(0, 30)} />
                    )}
                  </a>
                  <figcaption>{slotLabel(it.slot)}</figcaption>
                  {task.target === "anchor" && task.entityName && (
                    <button
                      type="button"
                      className="task-adopt-btn"
                      disabled={adopting}
                      title="设为这个人物的定妆照；之后也可以改选另一张"
                      onClick={() => void adoptAnchor(it.slot)}
                    >
                      设为定妆照
                    </button>
                  )}
                </figure>
              ))}
            </div>
            {task.entityName && task.target !== "anchor" && (
              <button
                type="button"
                className="task-adopt-btn"
                disabled={adopting || adopted}
                onClick={adopt}
              >
                {adopted
                  ? "已整组采纳挂卡 ✓"
                  : adopting
                    ? "采纳中…"
                    : task.items.length > 1
                      ? `整组采纳（${task.items.length} 张）挂到「${task.entityName}」`
                      : `采纳并挂到「${task.entityName}」${task.slot ? ` · ${slotLabel(task.slot)}` : ""}`}
              </button>
            )}
          </>
        ) : task.status === "ready" && task.url ? (
          <>
            {task.kind === "video" ? (
              <video
                className="task-output task-output-video"
                src={task.url}
                controls
                muted
                playsInline
                preload="metadata"
              />
            ) : (
              <a
                href={task.url}
                target="_blank"
                rel="noreferrer"
                className="task-output"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
                <img src={task.url} alt={task.prompt ?? "生成产物"} />
              </a>
            )}
            {task.entityName ? (
              <button
                type="button"
                className="task-adopt-btn"
                disabled={adopting || adopted}
                onClick={adopt}
              >
                {adopted
                  ? "已采纳挂卡 ✓"
                  : adopting
                    ? "采纳中…"
                    : `采纳并挂到「${task.entityName}」${task.slot ? ` · ${slotLabel(task.slot)}` : ""}`}
              </button>
            ) : task.kind === "video" && adopted ? null : (
              // 没有实体可挂:图存进素材库的 AI 目录,别处也能选;视频出好就自动用上(ADR-094),只有早先没用上的那几段还有按钮
              <button
                type="button"
                className="task-adopt-btn"
                disabled={adopting || adopted}
                onClick={adopt}
              >
                {task.kind === "video"
                  ? adopting ? "正在换上…" : "这一拍改播这一段"
                  : adopted ? "已存进素材库 ✓" : adopting ? "正在保存…" : "存进素材库（AI 目录）"}
              </button>
            )}
          </>
        ) : task.status === "failed" ? (
          <>
            <p className="form-error">{task.error ?? "生成失败（未记录原因）"}</p>
            {failedSlots.length > 0 && (
              <ul className="task-slot-errors">
                {failedSlots.map((it) => (
                  <li key={it.slot}>
                    {slotLabel(it.slot)}:{it.error}
                  </li>
                ))}
              </ul>
            )}
            {okSlots.length > 0 && task.entityName && (
              <>
                <div className="task-items">
                  {okSlots.map((it) => (
                    <figure key={it.slot} className="task-item">
                      <a href={it.url ?? undefined} target="_blank" rel="noreferrer" className="task-output">
                        {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
                        <img src={it.url!} alt={it.prompt.slice(0, 30)} />
                      </a>
                      <figcaption>{slotLabel(it.slot)}</figcaption>
                    </figure>
                  ))}
                </div>
                <button
                  type="button"
                  className="task-adopt-btn"
                  disabled={adopting || adopted}
                  onClick={adoptPartial}
                >
                  {adopted
                    ? "已采纳成功的图 ✓"
                    : adopting
                      ? "采纳中…"
                      : `只采纳成功的 ${okSlots.length} 张，挂到「${task.entityName}」（放弃失败的 ${failedSlots.length} 张）`}
                </button>
              </>
            )}
            <button
              type="button"
              className="task-adopt-btn"
              disabled={retrying || task.requiresReconciliation}
              onClick={() => void retry()}
            >
              {task.requiresReconciliation
                ? "待核对渠道结果和费用"
                : retrying
                  ? "重新入队中…"
                  : task.local
                    ? "重试（还用我的 Codex）"
                  : failedSlots.length > 0
                    ? `重试（只补失败的 ${failedSlots.length} 张，已成功的不重生成）`
                    : "重试"}
            </button>
            {task.local && (
              <button type="button" className="task-adopt-btn" disabled={retrying} onClick={() => void retry("platform")}>
                改用平台模型重试{platformModel ? ` · ${platformModel.label} · ${points(platformModel.perImageMpt)}` : ""}
              </button>
            )}
            {task.local && <p className="hint">「我的 Codex」没出成的图不会自动改用平台模型；改用平台模型时按平台价格扣点。</p>}
          </>
        ) : (
          <p className="hint">
            {task.error
              ? `恢复处理中：${task.error}`
              : task.local
                ? localText(task, now) ?? "我的 Codex 处理中…"
              : task.status === "pending"
                ? `排队中，等待 worker 领取…${queueText(task) ? `（${queueText(task)}）` : ""}`
                : `agent 生成中…${queueText(task) ? `（${queueText(task)}）` : ""}`}
          </p>
        )}
        {task.target === "anchor" && adopted && <p className="hint">已设为「{task.entityName}」的定妆照，可以随时改选另一张。</p>}
        {actionError && <p className="form-error">{actionError}</p>}
        {(task.status === "ready" || task.status === "failed") && task.kind !== "audio" && (
          <p className="hint task-term">
            {task.kind === "video" ? TERMS.video : task.kind === "image" && task.beatId ? TERMS.frame : task.items && task.items.length > 1 ? `${TERMS.adopt} ${TERMS.slot}` : TERMS.adopt}
          </p>
        )}
      </section>
      <section>
        <h5>任务信息</h5>
        <dl className="task-meta">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
