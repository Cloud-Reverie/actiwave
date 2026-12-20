/**
 * 后台渠道页的「创作者本机」(ADR-092 第五期):连着几台电脑、哪些套餐开了「自带模型」、
 * 最近 24 小时交给电脑的任务和失败原因,以及渠道设置能调的范围。
 * 不经过 Nest 注入(llm 模块的渠道服务直接调),只读库。
 */
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { cAiPlanFeatures, cAiPlans, cAiUserPlans, cCodexLinkDevices, cCodexLinkJobs, type AiChannelOptions } from "@actiwave/db";
import { CODEX_DEFAULT_OPTIONS, CODEX_ONLINE_MS, codexJobFailure, type CodexFailureCode } from "@actiwave/db/codex-link";
import type { CreatorLocalChannel } from "@actiwave/api";
import type { db as Db } from "../../infra/db/client";
import { FEATURE_KEY } from "./devices";
import { LINK_VERSION, MIN_LINK_VERSION } from "./version";

/** 失败原因在后台的叫法(给运营看,不是给创作者看的那句) */
const FAILURE_LABEL: Record<CodexFailureCode, string> = {
  offline: "电脑没连上",
  lost: "电脑中途断开",
  timeout: "超时",
  quota: "ChatGPT 用量已达上限",
  codex: "Codex 出错",
  rejected: "未通过检查",
  unsupported: "Codex 不支持",
  cancelled: "已取消",
  disabled: "平台停用",
};

export async function creatorLocalChannel(conn: Pick<typeof Db, "select">, options: AiChannelOptions): Promise<CreatorLocalChannel> {
  const since = new Date(Date.now() - 24 * 3600_000);
  const onlineSince = new Date(Date.now() - CODEX_ONLINE_MS);
  const [devices, plans, jobs, failures] = await Promise.all([
    conn.select({
      linked: sql<number>`count(*)::int`,
      online: sql<number>`(count(*) filter (where ${cCodexLinkDevices.lastSeenAt} > ${onlineSince.toISOString()}::timestamptz))::int`,
    }).from(cCodexLinkDevices).where(isNull(cCodexLinkDevices.revokedAt)),
    conn.select({ id: cAiPlans.id, name: cAiPlans.name, users: sql<number>`count(${cAiUserPlans.userId})::int` })
      .from(cAiPlanFeatures)
      .innerJoin(cAiPlans, eq(cAiPlans.id, cAiPlanFeatures.planId))
      .leftJoin(cAiUserPlans, eq(cAiUserPlans.planId, cAiPlans.id))
      .where(and(eq(cAiPlanFeatures.feature, FEATURE_KEY), isNull(cAiPlans.archivedAt)))
      .groupBy(cAiPlans.id, cAiPlans.name, cAiPlans.sort)
      .orderBy(asc(cAiPlans.sort), asc(cAiPlans.name)),
    // 取消的(创作者自己停下、电脑断开时收尾)不算任务也不算失败
    conn.select({
      total: sql<number>`(count(*) filter (where ${cCodexLinkJobs.status} <> 'cancelled'))::int`,
      failed: sql<number>`(count(*) filter (where ${cCodexLinkJobs.status} in ('failed', 'expired')))::int`,
    }).from(cCodexLinkJobs).where(gt(cCodexLinkJobs.createdAt, since)),
    conn.select({
      status: cCodexLinkJobs.status, errorCode: cCodexLinkJobs.errorCode,
      claimed: sql<boolean>`${cCodexLinkJobs.claimedAt} is not null`, n: sql<number>`count(*)::int`,
    }).from(cCodexLinkJobs)
      .where(and(gt(cCodexLinkJobs.createdAt, since), sql`${cCodexLinkJobs.status} in ('failed', 'expired')`))
      .groupBy(cCodexLinkJobs.status, cCodexLinkJobs.errorCode, sql`${cCodexLinkJobs.claimedAt} is not null`),
  ]);
  const reasons = new Map<CodexFailureCode, number>();
  for (const f of failures) {
    const { code } = codexJobFailure({ status: f.status, errorCode: f.errorCode, claimedAt: f.claimed ? since : null, error: null });
    reasons.set(code, (reasons.get(code) ?? 0) + Number(f.n));
  }
  return {
    options: { ...CODEX_DEFAULT_OPTIONS, ...options },
    devices: { linked: Number(devices[0]?.linked ?? 0), online: Number(devices[0]?.online ?? 0) },
    plans: plans.map((p) => ({ id: p.id, name: p.name, users: Number(p.users) })),
    day: {
      jobs: Number(jobs[0]?.total ?? 0),
      failed: Number(jobs[0]?.failed ?? 0),
      reasons: [...reasons].sort((a, b) => b[1] - a[1]).map(([code, n]) => ({ code, label: FAILURE_LABEL[code], n })),
    },
    link: { version: LINK_VERSION, minVersion: MIN_LINK_VERSION },
  };
}
