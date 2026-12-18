/**
 * 点数与额度池的测试夹具(ADR-085):平台开关复位、让用户加入套餐、查某种额度池的余额。
 * 迁移 0053 写好了内测期的默认配置(创作池、秘书池、秘书池·免费、常驻补偿池,套餐「内测创作者」「免费」)。
 */
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { cAiControl, cAiCreditMoves, cAiPlans, cAiPools, cAiPoolTypes, cAiUserPlans, type CAiControlRow } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";

/** 平台开关复位成默认值(影子模式、手动 50 元、小秘书 200 元、在途 50 元),再叠加 patch */
export async function resetControl(db: ActiwaveDb, patch: Partial<Pick<CAiControlRow, "mode" | "manualDailyLimitMilli" | "assistantDailyLimitMilli" | "inflightLimitMilli">> = {}) {
  await db.update(cAiControl).set({ mode: "shadow", manualDailyLimitMilli: 50_000, assistantDailyLimitMilli: 200_000, inflightLimitMilli: 50_000,
    saleCoefficientPermille: 1000, usdRatePermille: 7000, ...patch }).where(eq(cAiControl.id, "global"));
}

export async function planId(db: ActiwaveDb, name: string): Promise<string> {
  const [p] = await db.select({ id: cAiPlans.id }).from(cAiPlans).where(eq(cAiPlans.name, name));
  if (!p) throw new Error(`没有套餐「${name}」`);
  return p.id;
}

export async function poolTypeId(db: ActiwaveDb, name: string): Promise<string> {
  const [t] = await db.select({ id: cAiPoolTypes.id }).from(cAiPoolTypes).where(eq(cAiPoolTypes.name, name));
  if (!t) throw new Error(`没有额度池「${name}」`);
  return t.id;
}

/** 让用户加入某个套餐(已经有就换过去,不动已经发的池子) */
export async function joinPlan(db: ActiwaveDb, userId: string, plan: string) {
  const id = await planId(db, plan);
  await db.insert(cAiUserPlans).values({ userId, planId: id }).onConflictDoUpdate({ target: cAiUserPlans.userId, set: { planId: id } });
}

/** 用户名下某种额度池现在还能用的余额合计(没发过返回 null) */
export async function poolBalance(db: ActiwaveDb, userId: string, typeName: string, at = new Date()): Promise<number | null> {
  const rows = await db.select({ granted: cAiPools.grantedMpt, moved: sql<string>`coalesce((select sum(${cAiCreditMoves.amountMpt}) from ${cAiCreditMoves} where ${cAiCreditMoves.poolId} = ${cAiPools.id}), 0)::text` })
    .from(cAiPools).innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
    .where(and(eq(cAiPools.userId, userId), eq(cAiPoolTypes.name, typeName), isNull(cAiPools.revokedAt),
      sql`${cAiPools.startsAt} <= ${at.toISOString()}`, or(isNull(cAiPools.expiresAt), gt(cAiPools.expiresAt, at))));
  if (!rows.length) return null;
  return rows.reduce((n, r) => n + r.granted + Number(r.moved), 0);
}
