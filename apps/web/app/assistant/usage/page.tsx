"use client";

/**
 * 小秘书区 · 用量:秘书池余额、某个月的对话与代为发起的生成、单轮上限,和每一轮的明细。
 * 月份按北京时间划分(和账单的月份一致)。
 */
import type { AssistantUsageRow } from "@actiwave/api";
import { useAssistantStatus, useAssistantUsage, useCreatorCredits } from "@actiwave/api/react";
import Link from "next/link";
import { useState } from "react";
import { ListPager } from "@/components/list-view";
import { points, stamp } from "@/lib/usage-format";
import { Cover, Head, LoadError, NO_WORK, when, WorkFilter } from "../shared";

const PAGE_SIZE = 30;

/** 北京时间的「YYYY-MM」,往前数 back 个月 */
function beijingMonth(back = 0, now = new Date()): string {
  const d = new Date(now.getTime() + 8 * 3_600_000);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() - back;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}
const MONTHS = Array.from({ length: 6 }, (_, i) => beijingMonth(i));
const monthLabel = (m: string, i: number) => (i === 0 ? "本月" : i === 1 ? "上月" : `${Number(m.slice(0, 4))} 年 ${Number(m.slice(5))} 月`);

const RESULT: Record<string, string> = {
  completed: "已完成",
  ended: "已完成",
  ask_user: "等待回答",
  confirm: "等待确认",
  max_steps: "达到步数上限",
  cost_limit: "达到费用上限",
  repeat_error: "连续出错后停止",
  length: "回答过长被截断",
  context_full: "对话过长",
  action_done: "已执行",
  action_partial: "部分执行",
  declined: "已取消",
  cancelled: "已手动停止",
  failed: "出错",
  interrupted: "被打断",
};
function resultOf(r: AssistantUsageRow): string {
  if (r.status === "queued") return "排队中";
  if (r.status === "running") return "进行中";
  if (r.status === "waiting") return "等待确认";
  return (r.stopReason && RESULT[r.stopReason]) || RESULT[r.status] || r.status;
}
function duration(ms: number | null): string {
  if (ms === null) return "—";
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} 分 ${s % 60} 秒` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}
const ACTION: Record<string, string> = { l10n_translate: "补全译文", media_generate: "生成媒体", prompts_write: "写视频提示词" };

export default function AssistantUsage() {
  const [month, setMonth] = useState(MONTHS[0]!);
  const [projectId, setProjectId] = useState("");
  const [page, setPage] = useState(1);
  const usage = useAssistantUsage({ month, projectId: projectId || undefined, page, pageSize: PAGE_SIZE });
  const own = useAssistantStatus().data?.turnLimitMpt ?? null;
  const credits = useCreatorCredits();
  const pools = (credits.data?.pools ?? []).filter((p) => p.assistantRank !== null);
  const balance = pools.reduce((n, p) => n + p.balanceMpt, 0);
  const granted = pools.reduce((n, p) => n + p.grantedMpt, 0);
  const t = usage.data?.totals;
  const monthIdx = MONTHS.indexOf(month);
  const label = monthLabel(month, monthIdx);
  const rows = usage.data?.items ?? [];

  return (
    <div className="ah-page">
      <Head title="用量" sub="与小秘书对话的消耗从秘书池扣除；小秘书代为发起的出图、视频与配音从创作池扣除，与手动生成相同。">
        <Link className="btn btn-secondary" href="/create/quota">
          在「我的额度」中查看全部
        </Link>
      </Head>
      <div className="ah-kpis">
        <section className="ah-card">
          <h2>秘书池</h2>
          {pools.length ? (
            <>
              <div className="ah-num">
                {points(balance, false)}
                <small> / {points(granted)}</small>
              </div>
              <div className="ah-meter">
                <span style={{ width: `${granted > 0 ? Math.max(0, Math.min(100, (balance / granted) * 100)) : 0}%` }} />
              </div>
              <div className="ah-pool-foot">
                <span>本期发放 {points(granted)}</span>
                {credits.data?.nextResetAt && <span>{stamp(credits.data.nextResetAt)} 重置</span>}
              </div>
            </>
          ) : (
            <p className="ah-note ah-flat">{credits.isLoading ? "读取中…" : "当前没有可用于小秘书的额度。"}</p>
          )}
        </section>
        <section className="ah-card">
          <h2>{label}对话消耗</h2>
          <div className="ah-num">
            {points(t?.chatMpt, false)}
            <small> 点</small>
          </div>
          <p className="ah-note ah-flat">
            共 {t?.turns ?? 0} 轮{t && t.turns > 0 && `，平均每轮 ${points(Math.round(t.chatMpt / t.turns))}`}
          </p>
        </section>
        <section className="ah-card">
          <h2>{label}代为发起的生成</h2>
          <div className="ah-num">
            {points(t?.creationMpt, false)}
            <small> 点</small>
          </div>
          <p className="ah-note ah-flat">{t?.generationRuns ? `共 ${t.generationRuns} 次，从创作池扣除` : "从创作池扣除"}</p>
        </section>
        <section className="ah-card">
          <h2>单轮上限</h2>
          <p className="ah-limit">
            最多 <strong>{usage.data?.limits.maxSteps ?? "—"}</strong> 步
            {own !== null && (
              <>
                {" · "}自设 <strong>{own / 1000}</strong> 点
              </>
            )}
          </p>
          <p className="ah-note ah-flat">
            达到步数或{own !== null ? "自设的点数" : "费用上限"}时暂停，并询问是否继续。<Link href="/assistant/settings">在设置中修改</Link>
          </p>
        </section>
      </div>
      <div className="ah-toolbar">
        <h2 className="ah-section-title">每轮明细</h2>
        <WorkFilter
          value={projectId}
          onChange={(v) => {
            setProjectId(v);
            setPage(1);
          }}
        />
        <span className="ah-select">
          <select
            aria-label="月份"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setPage(1);
            }}
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={m}>
                {monthLabel(m, i)}
              </option>
            ))}
          </select>
        </span>
      </div>
      <LoadError error={usage.error} />
      <section className="ah-card ah-flush">
        {rows.length ? (
          <table className="ah-table ah-rows">
            <thead>
              <tr>
                <th>时间</th>
                <th>作品与对话</th>
                <th className="ah-num-col">步数</th>
                <th className="ah-num-col">用时</th>
                <th className="ah-num-col">对话</th>
                <th className="ah-num-col">生成</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="ah-nowrap ah-faint">{when(r.createdAt)}</td>
                  <td className="ah-grow">
                    <span className="ah-work-cell">
                      {r.project && <Cover project={r.project} size={22} />}
                      <span>
                        <span className="ah-thread-title">
                          <span>
                            {r.threadTitle || "新对话"}
                            {r.action && <span className="ah-faint"> · {ACTION[r.action] ?? r.action}</span>}
                          </span>
                        </span>
                        <span className="ah-thread-last">{r.project?.title ?? NO_WORK}</span>
                      </span>
                    </span>
                  </td>
                  <td className="ah-num-col">{r.steps}</td>
                  <td className="ah-num-col ah-keep ah-nowrap">
                    <span className="ah-m">用时 </span>
                    {duration(r.durationMs)}
                  </td>
                  <td className="ah-num-col ah-keep ah-nowrap">
                    <span className="ah-m">对话 </span>
                    {points(r.chatMpt)}
                  </td>
                  <td className="ah-num-col ah-keep ah-nowrap">
                    {r.creationMpt > 0 ? (
                      <>
                        <span className="ah-m">生成 </span>
                        {points(r.creationMpt)}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="ah-nowrap ah-faint">{resultOf(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="ah-empty">{usage.isLoading ? "读取中…" : `${label}暂无记录。`}</p>
        )}
      </section>
      {usage.data && <ListPager total={usage.data.total} page={page} pageSize={PAGE_SIZE} onPageChange={setPage} />}
    </div>
  );
}
