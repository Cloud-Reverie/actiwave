/**
 * 接入我的 Codex(ADR-092):电脑作废和任务收尾的公共件。套餐保存(llm 模块)、创作者断开、连接器接口都用它,
 * 只依赖传进来的事务,不经过 Nest 注入,免得模块互相引用。
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { cAiPlanFeatures, cAiUserPlans, cCodexLinkDevices, cCodexLinkJobs } from "@actiwave/db";
import type { JobTransaction } from "@actiwave/db/jobs";
import type { db as Db } from "../../infra/db/client";

type Tx = JobTransaction;
type Runner = Pick<Tx, "select"> | Pick<typeof Db, "select">;

/** 有新任务排队:载荷是用户 id,连接器的长轮询按它醒 */
export const JOBS_CHANNEL = "codex_link_jobs";
/** 任务结束(完成、失败、取消、超时):载荷是任务 id,等结果的一方按它醒 */
export const DONE_CHANNEL = "codex_link_done";
export const FEATURE_KEY = "codex.local";

export type RevokeReason = "user" | "feature_off" | "replaced";

/** 用户所在套餐开没开「自带模型」 */
export async function hasCodexFeature(runner: Runner, userId: string): Promise<boolean> {
  const [row] = await runner.select({ one: sql<number>`1` }).from(cAiUserPlans)
    .innerJoin(cAiPlanFeatures, and(eq(cAiPlanFeatures.planId, cAiUserPlans.planId), eq(cAiPlanFeatures.feature, FEATURE_KEY)))
    .where(eq(cAiUserPlans.userId, userId)).limit(1);
  return !!row;
}

/** 收尾一批用户还没结束的任务(排队中和跑着的),发结束通知 */
export async function cancelOpenJobs(tx: Tx, userIds: string[], message: string, code = "cancelled"): Promise<number> {
  if (!userIds.length) return 0;
  const rows = await tx.update(cCodexLinkJobs)
    .set({ status: "cancelled", error: message, errorCode: code, finishedAt: new Date(), leaseUntil: null })
    .where(and(inArray(cCodexLinkJobs.userId, userIds), inArray(cCodexLinkJobs.status, ["queued", "running"])))
    .returning({ id: cCodexLinkJobs.id });
  for (const r of rows) await tx.execute(sql`select pg_notify(${DONE_CHANNEL}, ${r.id})`);
  return rows.length;
}

const REVOKE_MESSAGE: Record<RevokeReason, string> = {
  user: "电脑已断开",
  feature_off: "所在套餐已停用「自带模型」",
  replaced: "已经连接了另一台电脑",
};

/** 作废这些用户现在连着的电脑,取消他们没结束的任务;返回作废的台数 */
export async function revokeDevicesOf(tx: Tx, userIds: string[], reason: RevokeReason): Promise<number> {
  if (!userIds.length) return 0;
  const revoked = await tx.update(cCodexLinkDevices).set({ revokedAt: new Date(), revokeReason: reason })
    .where(and(inArray(cCodexLinkDevices.userId, userIds), isNull(cCodexLinkDevices.revokedAt)))
    .returning({ userId: cCodexLinkDevices.userId });
  // 换一台电脑时排队的任务留给新电脑;其余情况一起取消
  if (reason !== "replaced") await cancelOpenJobs(tx, userIds, REVOKE_MESSAGE[reason]);
  return revoked.length;
}

/** 套餐关掉「自带模型」时:这个套餐里现在连着的电脑台数(预览用)和作废它们(保存用) */
export async function connectedInPlan(runner: Runner, planId: string): Promise<number> {
  const [row] = await runner.select({ n: sql<number>`count(*)::int` }).from(cCodexLinkDevices)
    .innerJoin(cAiUserPlans, eq(cAiUserPlans.userId, cCodexLinkDevices.userId))
    .where(and(eq(cAiUserPlans.planId, planId), isNull(cCodexLinkDevices.revokedAt)));
  return row?.n ?? 0;
}
export async function revokeDevicesInPlan(tx: Tx, planId: string): Promise<number> {
  const users = await tx.select({ userId: cAiUserPlans.userId }).from(cAiUserPlans).where(eq(cAiUserPlans.planId, planId));
  return revokeDevicesOf(tx, users.map((u) => u.userId), "feature_off");
}
