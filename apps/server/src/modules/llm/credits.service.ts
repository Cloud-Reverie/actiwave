/**
 * 点数、额度池与套餐(ADR-085):创作端「我的额度」,后台「套餐与额度池」(套餐、额度池与挑池顺序、赠送与补偿、新用户配置)、
 * 用户详情的套餐与额度、模型页的售价设置、用量与对账的平台保险丝。
 *
 * 会动余额的改动(套餐加减点、换套餐、赠送与收回、补偿)都先锁平台开关(lockControl),和受理、结算串行;
 * 每次改动在 c_ai_config_changes 记一条(谁、什么时候、改前改后、原因),动到的余额在 c_ai_credit_moves 记「调整」指向它。
 * 后台改动只管之后受理的调用:已受理的照冻结的价格和折扣结算。
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  cAiConfigChanges, cAiControl, cAiPlanFeatures, cAiCreditMoves, cAiFuseTrips, cAiModels, cAiPickOrders, cAiPlanPools, cAiPlans, cAiPools, cAiPoolTypes,
  cAiUserPlans, roles, userRoles, users, type CAiControlRow, type CAiPlanRow, type CAiPoolRow, type CAiPoolTypeRow,
} from "@actiwave/db";
import type { JobTransaction } from "@actiwave/db/jobs";
import {
  activeAt, compensationPool, compensationType, fullCostMilli, lockControl, moveCredits, pickOrder, poolBalances, readControl, usablePools,
  userPlan, type Initiator, type PoolPeriod,
} from "@actiwave/db/credits";
import { fuseSnapshot } from "@actiwave/db/budget";
import { refreshSalePrices } from "@actiwave/db/ai";
import { formatPoints } from "@actiwave/db/price";
import { skillOf } from "@actiwave/db/skills";
import { FEATURE_CATALOG, featureLabel } from "@actiwave/db/features";
import type {
  CompensationInput, ConfigChange, CreditPool, FuseInput, FuseState, GiftInput, GiftList, GiftPreview, GiftRow, MyCredits, NewUserConfig,
  NewUserInput, PlanDetail, PlanInput, PlanPreview, PlanPreviewRow, PlanSave, Plans, PlanSummary, PoolTypeInput, PoolTypes,
  PriceSettings, UserCredits, UserPlanInput, UserPlanPreview, UserPlanPreviewInput,
} from "@actiwave/api";
import { db } from "../../infra/db/client";
import { connectedInPlan, revokeDevicesInPlan } from "../codex-link/devices";

type Tx = JobTransaction;
const DAY_MS = 86_400_000;
const userName = sql<string | null>`coalesce(nullif(${users.nickname}, ''), ${users.username})`;
const PERIOD_UNIT: Record<PoolPeriod, string> = { daily: "日", weekly: "周", monthly: "月" };
const PERIOD_NAME: Record<PoolPeriod, string> = { daily: "按天", weekly: "按周", monthly: "按月" };
/** 折扣文案:1000 → 不打折,800 → 8 折,850 → 8.5 折 */
const discountText = (p: number) => p >= 1000 ? "不打折" : p <= 0 ? "免费" : `${(p / 100).toFixed(2).replace(/\.?0+$/, "")} 折`;
const iso = (d: Date | null | undefined) => d ? d.toISOString() : null;
const dayStart = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

/** 唯一约束冲突 */
function uniqueViolation(error: unknown): boolean {
  for (let e = error as { code?: string; cause?: unknown } | undefined, i = 0; e && i < 3; i++) {
    if (e.code === "23505") return true;
    e = e.cause as typeof e;
  }
  return false;
}

/** 在挑池顺序里的位置:常驻补偿池固定最后;归档的、不在列表里的为 null */
function rankIn(order: string[], type: Pick<CAiPoolTypeRow, "id" | "kind" | "archivedAt">): number | null {
  if (type.kind === "compensation") return order.length;
  if (type.archivedAt) return null;
  const i = order.indexOf(type.id);
  return i >= 0 ? i : null;
}

interface PlanPoolEntry { poolTypeId: string; pointsMpt: number; period: PoolPeriod; discountPermille: number }
interface PlanDiff {
  rows: PlanPreviewRow[];
  /** 要记的调整:池子、用户、点数(正加负减) */
  moves: Array<{ poolId: string; userId: string; amountMpt: number }>;
  /** 本期已发的池子要改成的折扣 */
  discounts: Array<{ poolTypeId: string; discountPermille: number }>;
  other: string[];
  members: number;
}

/** 功能权限的变化(预览和保存共用) */
interface FeatureChange { key: string; label: string; change: "on" | "off"; connected: number; offEffect: string }

@Injectable()
export class CreditsService {
  // ---------- 公共 ----------

  private async changes(where: SQL, limit = 50): Promise<ConfigChange[]> {
    const rows = await db.select({ c: cAiConfigChanges, actorName: userName }).from(cAiConfigChanges)
      .leftJoin(users, eq(users.id, cAiConfigChanges.actorId)).where(where).orderBy(desc(cAiConfigChanges.createdAt)).limit(limit);
    return rows.map(({ c, actorName }) => ({
      id: c.id, actor: c.actorId ? { id: c.actorId, name: actorName ?? "（已删除的用户）" } : null, target: c.target, targetId: c.targetId,
      summary: c.summary, reason: c.reason, affectedUsers: c.affectedUsers, affectedMpt: c.affectedMpt, createdAt: c.createdAt.toISOString(),
    }));
  }

  private async record(tx: Tx, change: { actorId: string | null; target: string; targetId?: string | null; summary: string; before?: unknown; after?: unknown;
    reason?: string; affectedUsers?: number; affectedMpt?: number }): Promise<string> {
    const [row] = await tx.insert(cAiConfigChanges).values({ actorId: change.actorId, target: change.target, targetId: change.targetId ?? null,
      summary: change.summary, before: change.before ?? null, after: change.after ?? null, reason: change.reason ?? "",
      affectedUsers: change.affectedUsers ?? 0, affectedMpt: change.affectedMpt ?? 0 }).returning({ id: cAiConfigChanges.id });
    return row!.id;
  }

  private creditPool(pool: CAiPoolRow, type: CAiPoolTypeRow, balanceMpt: number, manual: string[], assistant: string[]): CreditPool {
    return {
      id: pool.id, poolTypeId: pool.poolTypeId, name: type.name, kind: type.kind, source: pool.source, balanceMpt, grantedMpt: pool.grantedMpt,
      discountPermille: pool.discountPermille, period: pool.period, startsAt: pool.startsAt.toISOString(), expiresAt: iso(pool.expiresAt),
      reason: pool.source === "plan" ? null : pool.reason, skills: type.kind === "compensation" ? null : type.skills, models: type.models,
      manualRank: rankIn(manual, type), assistantRank: rankIn(assistant, type),
    };
  }

  /** 用户现在的额度(先补发当期套餐池;有套餐的人确保有常驻补偿池) */
  private async credits(tx: Tx, userId: string): Promise<MyCredits> {
    const plan = await userPlan(tx, userId);
    if (plan) await compensationPool(tx, userId);
    const options = await usablePools(tx, userId, null);
    const [manual, assistant] = [await pickOrder(tx, "manual"), await pickOrder(tx, "assistant")];
    const pools = options.map((o) => this.creditPool(o.pool, o.type, o.balanceMpt, manual, assistant))
      .sort((a, b) => (a.manualRank ?? a.assistantRank ?? 9_999) - (b.manualRank ?? b.assistantRank ?? 9_999)
        || (a.assistantRank ?? 9_999) - (b.assistantRank ?? 9_999));
    const sum = (ok: (p: CreditPool) => boolean) => pools.filter(ok).reduce((n, p) => n + Math.max(0, p.balanceMpt), 0);
    const resets = options.filter((o) => o.pool.source === "plan" && o.pool.expiresAt).map((o) => o.pool.expiresAt!.getTime());
    return {
      plan: plan ? { id: plan.plan.id, name: plan.plan.name, discountPermille: plan.plan.discountPermille } : null,
      pools,
      generateMpt: sum((p) => p.manualRank !== null),
      assistantMpt: sum((p) => p.assistantRank !== null),
      nextResetAt: resets.length ? new Date(Math.min(...resets)).toISOString() : null,
    };
  }

  // ---------- 创作端 ----------

  myCredits(userId: string): Promise<MyCredits> {
    return db.transaction((tx) => this.credits(tx, userId));
  }

  /** 用户的套餐每期发多少、哪一方能用(Wiki 的「每天发多少点」);没有套餐时为 null */
  async myPlan(userId: string): Promise<{ name: string; pools: { name: string; pointsMpt: number; period: PoolPeriod; generate: boolean; assistant: boolean }[] } | null> {
    const [plan, manual, assistant] = await Promise.all([userPlan(db, userId), pickOrder(db, "manual"), pickOrder(db, "assistant")]);
    if (!plan) return null;
    return {
      name: plan.plan.name,
      pools: plan.pools.map((p) => ({
        name: p.type.name, pointsMpt: p.pointsMpt, period: p.period, generate: rankIn(manual, p.type) !== null, assistant: rankIn(assistant, p.type) !== null,
      })),
    };
  }

  // ---------- 套餐 ----------

  private async planOr404(tx: Pick<Tx, "select">, id: string): Promise<CAiPlanRow> {
    const [plan] = await tx.select().from(cAiPlans).where(eq(cAiPlans.id, id));
    if (!plan) throw new NotFoundException("套餐不存在");
    return plan;
  }

  /** 每个套餐的额度池、人数、今天的用量、本期已发份数 */
  private async summaries(where?: SQL): Promise<{ items: PlanSummary[]; control: CAiControlRow }> {
    const now = new Date();
    const [plans, pools, members, control, today, issued, features] = await Promise.all([
      db.select().from(cAiPlans).where(where).orderBy(sql`${cAiPlans.archivedAt} is not null`, asc(cAiPlans.sort), asc(cAiPlans.createdAt)),
      db.select({ pp: cAiPlanPools, name: cAiPoolTypes.name }).from(cAiPlanPools).innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPlanPools.poolTypeId))
        .orderBy(asc(cAiPlanPools.position)),
      db.select({ planId: cAiUserPlans.planId, n: sql<number>`count(*)::int` }).from(cAiUserPlans).groupBy(cAiUserPlans.planId),
      readControl(db),
      db.execute<{ plan_id: string; pool_type_id: string; mpt: string; cost: string }>(sql`
        select p.plan_id, l.pool_type_id,
          coalesce(sum(case when l.status = 'settled' then l.charged_mpt when l.status in ('held', 'needs_reconciliation') then l.held_mpt else 0 end), 0)::text as mpt,
          coalesce(sum(case when l.status in ('settled', 'undelivered') then l.cost_milli when l.status in ('held', 'needs_reconciliation') then l.estimated_milli else 0 end), 0)::text as cost
        from c_ai_ledger l join c_ai_pools p on p.id = l.pool_id
        where l.accepted_at >= ${dayStart(now).toISOString()} and p.source = 'plan' and p.plan_id is not null
        group by 1, 2`),
      db.select({ planId: cAiPools.planId, poolTypeId: cAiPools.poolTypeId, n: sql<number>`count(*)::int` }).from(cAiPools)
        .where(and(eq(cAiPools.source, "plan"), activeAt(now))).groupBy(cAiPools.planId, cAiPools.poolTypeId),
      db.select().from(cAiPlanFeatures),
    ]);
    const items = plans.map((plan) => ({
      id: plan.id, name: plan.name, note: plan.note, discountPermille: plan.discountPermille, archivedAt: iso(plan.archivedAt),
      members: members.find((m) => m.planId === plan.id)?.n ?? 0,
      isNewUserDefault: control.newUserPlanId === plan.id,
      pools: pools.filter((p) => p.pp.planId === plan.id).map(({ pp, name }) => {
        const t = [...today].find((r) => r.plan_id === plan.id && r.pool_type_id === pp.poolTypeId);
        return { poolTypeId: pp.poolTypeId, name, pointsMpt: pp.pointsMpt, period: pp.period, discountPermille: pp.discountPermille,
          todayMpt: Number(t?.mpt ?? 0), todayCostMilli: Number(t?.cost ?? 0),
          issued: issued.find((r) => r.planId === plan.id && r.poolTypeId === pp.poolTypeId)?.n ?? 0 };
      }),
      // 只报清单里还有的功能(功能从代码里删掉后,库里留下的行不再显示)
      features: FEATURE_CATALOG.map((f) => f.key).filter((k) => features.some((r) => r.planId === plan.id && r.feature === k)),
    }));
    return { items, control };
  }

  async plans(): Promise<Plans> {
    const { items, control } = await this.summaries();
    return { items, usdRatePermille: control.usdRatePermille, saleCoefficientPermille: control.saleCoefficientPermille, featureCatalog: [...FEATURE_CATALOG] };
  }

  async plan(id: string, q: { q?: string; page: number; pageSize: number }): Promise<PlanDetail> {
    await this.planOr404(db, id);
    const { items, control } = await this.summaries(eq(cAiPlans.id, id));
    const summary = items[0]!;
    const { page, pageSize } = q;
    const conds: SQL[] = [eq(cAiUserPlans.planId, id)];
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      conds.push(or(sql`${users.username} ilike ${like}`, sql`${users.nickname} ilike ${like}`)!);
    }
    const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(cAiUserPlans).innerJoin(users, eq(users.id, cAiUserPlans.userId)).where(and(...conds));
    const rows = await db.select({ id: users.id, username: users.username, nickname: users.nickname, joinedAt: cAiUserPlans.startedAt })
      .from(cAiUserPlans).innerJoin(users, eq(users.id, cAiUserPlans.userId)).where(and(...conds))
      .orderBy(desc(cAiUserPlans.startedAt), asc(users.username)).limit(pageSize).offset((page - 1) * pageSize);
    const ids = rows.map((r) => r.id);
    const usage = ids.length ? await db.execute<{ payer_id: string; pool_type_id: string | null; mpt: string; cost: string }>(sql`
      select payer_id, pool_type_id,
        coalesce(sum(case when status = 'settled' then charged_mpt when status in ('held', 'needs_reconciliation') then held_mpt else 0 end), 0)::text as mpt,
        coalesce(sum(case when status in ('settled', 'undelivered') then cost_milli when status in ('held', 'needs_reconciliation') then estimated_milli else 0 end), 0)::text as cost
      from c_ai_ledger where accepted_at >= ${dayStart(new Date()).toISOString()} and payer_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
      group by 1, 2`) : [];
    const typeNames = new Map((await db.select({ id: cAiPoolTypes.id, name: cAiPoolTypes.name }).from(cAiPoolTypes)).map((t) => [t.id, t.name]));
    return {
      ...summary,
      memberPage: {
        items: rows.map((r) => {
          const mine = [...usage].filter((u) => u.payer_id === r.id);
          return {
            user: { id: r.id, username: r.username, nickname: r.nickname }, joinedAt: r.joinedAt.toISOString(),
            today: mine.filter((u) => u.pool_type_id).map((u) => ({ poolTypeId: u.pool_type_id!, name: typeNames.get(u.pool_type_id!) ?? "", usedMpt: Number(u.mpt) })),
            todayCostMilli: mine.reduce((n, u) => n + Number(u.cost), 0),
          };
        }),
        total: count?.n ?? 0, page, pageSize,
      },
      changes: await this.changes(and(eq(cAiConfigChanges.target, "plan"), eq(cAiConfigChanges.targetId, id))!),
      usdRatePermille: control.usdRatePermille,
      saleCoefficientPermille: control.saleCoefficientPermille,
      featureCatalog: [...FEATURE_CATALOG],
    };
  }

  /** 功能权限怎么变:关掉的带上这个套餐里现在连着的电脑台数 */
  private async featureDiff(tx: Tx, planId: string, next: string[]): Promise<FeatureChange[]> {
    const old = (await tx.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, planId))).map((r) => r.feature);
    const out: FeatureChange[] = [];
    for (const f of FEATURE_CATALOG) {
      const was = old.includes(f.key), now = next.includes(f.key);
      if (was === now) continue;
      out.push({ key: f.key, label: f.label, change: now ? "on" : "off", offEffect: f.offEffect,
        connected: !now && f.key === "codex.local" ? await connectedInPlan(tx, planId) : 0 });
    }
    return out;
  }

  /** 套餐里的额度池:存在、没归档、不是常驻补偿池、不重复 */
  private async checkPlanPools(tx: Pick<Tx, "select">, pools: PlanPoolEntry[], keep: string[] = []): Promise<Map<string, CAiPoolTypeRow>> {
    const ids = pools.map((p) => p.poolTypeId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("同一个额度池在套餐里只能出现一次");
    const types = ids.length ? await tx.select().from(cAiPoolTypes).where(inArray(cAiPoolTypes.id, ids)) : [];
    const byId = new Map(types.map((t) => [t.id, t]));
    for (const id of ids) {
      const t = byId.get(id);
      if (!t) throw new BadRequestException("额度池不存在");
      if (t.kind === "compensation") throw new BadRequestException("常驻补偿池每人都有一个,不能放进套餐");
      // 已归档的额度池不能新加进套餐(原来就在的可以留着)
      if (t.archivedAt && !keep.includes(id)) throw new BadRequestException(`「${t.name}」已归档,不能加进套餐`);
    }
    return byId;
  }

  async createPlan(input: PlanSave, actorId: string): Promise<{ id: string }> {
    const pools = input.pools.map((p) => ({ ...p }));
    try {
      return await db.transaction(async (tx) => {
        const types = await this.checkPlanPools(tx, pools);
        const [max] = await tx.select({ n: sql<number | null>`max(${cAiPlans.sort})` }).from(cAiPlans);
        const [plan] = await tx.insert(cAiPlans).values({ name: input.name.trim(), note: input.note?.trim() ?? "", discountPermille: input.discountPermille,
          sort: Number(max?.n ?? 0) + 10 }).returning();
        if (pools.length) await tx.insert(cAiPlanPools).values(pools.map((p, position) => ({ planId: plan!.id, ...p, position })));
        const features = [...new Set(input.features ?? [])];
        if (features.length) await tx.insert(cAiPlanFeatures).values(features.map((feature) => ({ planId: plan!.id, feature })));
        await this.record(tx, { actorId, target: "plan", targetId: plan!.id, reason: input.reason,
          summary: `新建套餐「${plan!.name}」：${pools.map((p) => `${types.get(p.poolTypeId)!.name} ${formatPoints(p.pointsMpt)}/${PERIOD_UNIT[p.period]}`).join("、") || "不含额度池"}`
            + (features.length ? `；开启功能：${features.map(featureLabel).join("、")}` : ""),
          after: { ...input, reason: undefined } });
        return { id: plan!.id };
      });
    } catch (e) {
      if (uniqueViolation(e)) throw new ConflictException(`已经有叫「${input.name.trim()}」的套餐了`);
      throw e;
    }
  }

  /**
   * 套餐改动的影响(预览和保存共用一个算法):每个额度池怎么变、本期已发的每人加减多少(减最低到 0)、额度用满时每期的成本。
   * 加点数 = 本期已发的池子每人补上差额;减点数 = 每人减掉差额,最低减到 0;加池子 = 本期就发(下次用到时发);
   * 去掉池子 = 本期已发的留到到期;改周期 = 本期已发的照旧到期;改折扣 = 本期已发的池子从下一次调用起按新折扣。
   */
  private async planDiff(tx: Tx, plan: CAiPlanRow, input: PlanInput, control: CAiControlRow): Promise<PlanDiff> {
    const now = new Date();
    const next = input.pools.map((p) => ({ ...p }));
    const old = await tx.select().from(cAiPlanPools).where(eq(cAiPlanPools.planId, plan.id)).orderBy(asc(cAiPlanPools.position));
    const types = await this.checkPlanPools(tx, next, old.map((p) => p.poolTypeId));
    for (const t of await tx.select().from(cAiPoolTypes).where(inArray(cAiPoolTypes.id, old.map((p) => p.poolTypeId).concat(["00000000-0000-0000-0000-000000000000"])))) types.set(t.id, t);
    const [m] = await tx.select({ n: sql<number>`count(*)::int` }).from(cAiUserPlans).where(eq(cAiUserPlans.planId, plan.id));
    const members = m?.n ?? 0;
    const issued = await tx.select().from(cAiPools).where(and(eq(cAiPools.source, "plan"), eq(cAiPools.planId, plan.id), activeAt(now)));
    const balances = await poolBalances(tx, issued);
    const planDiscount = input.discountPermille;
    const out: PlanDiff = { rows: [], moves: [], discounts: [], other: [], members };
    const ids = [...new Set([...old.map((p) => p.poolTypeId), ...next.map((p) => p.poolTypeId)])];
    for (const typeId of ids) {
      const before = old.find((p) => p.poolTypeId === typeId) ?? null;
      const after = next.find((p) => p.poolTypeId === typeId) ?? null;
      const mine = issued.filter((p) => p.poolTypeId === typeId);
      const change: PlanPreviewRow["change"] = !before ? "add" : !after ? "remove"
        : after.pointsMpt > before.pointsMpt ? "increase" : after.pointsMpt < before.pointsMpt ? "decrease"
        : after.period !== before.period ? "period" : after.discountPermille !== before.discountPermille ? "discount" : "none";
      let perUserMpt = 0, totalMpt = 0;
      if (change === "add") { perUserMpt = after!.pointsMpt; totalMpt = members * after!.pointsMpt; }
      if (before && after && after.pointsMpt !== before.pointsMpt) {
        perUserMpt = after.pointsMpt - before.pointsMpt;
        for (const pool of mine) {
          const amount = perUserMpt > 0 ? perUserMpt : -Math.min(-perUserMpt, Math.max(0, balances.get(pool.id) ?? 0));
          if (amount) out.moves.push({ poolId: pool.id, userId: pool.userId, amountMpt: amount });
          totalMpt += amount;
        }
      }
      if (before && after && after.discountPermille !== before.discountPermille) out.discounts.push({ poolTypeId: typeId, discountPermille: after.discountPermille });
      const cost = (e: PlanPoolEntry | null, planP: number) => e ? members * fullCostMilli(e.pointsMpt, [e.discountPermille, planP], control) : 0;
      out.rows.push({
        poolTypeId: typeId, name: types.get(typeId)?.name ?? "", change,
        before: before ? { pointsMpt: before.pointsMpt, period: before.period, discountPermille: before.discountPermille } : null,
        after: after ? { pointsMpt: after.pointsMpt, period: after.period, discountPermille: after.discountPermille } : null,
        issued: mine.length, perUserMpt, totalMpt,
        costBeforeMilli: cost(before, plan.discountPermille), costAfterMilli: cost(after, planDiscount),
      });
    }
    if (input.name.trim() !== plan.name) out.other.push(`名称：${plan.name} → ${input.name.trim()}`);
    if ((input.note ?? "").trim() !== plan.note) out.other.push("备注已修改");
    if (planDiscount !== plan.discountPermille) out.other.push(`套餐折扣：${discountText(plan.discountPermille)} → ${discountText(planDiscount)}（下一次调用起生效）`);
    const order = (list: Array<{ poolTypeId: string }>) => list.map((p) => p.poolTypeId).join(",");
    if (order(old.filter((p) => next.some((n) => n.poolTypeId === p.poolTypeId))) !== order(next.filter((n) => old.some((p) => p.poolTypeId === n.poolTypeId)))) {
      out.other.push("额度池的显示顺序已调整");
    }
    return out;
  }

  async previewPlan(id: string, input: PlanInput): Promise<PlanPreview> {
    return db.transaction(async (tx) => {
      const plan = await this.planOr404(tx, id);
      const diff = await this.planDiff(tx, plan, input, await readControl(tx));
      const features = await this.featureDiff(tx, id, input.features ?? []);
      return { members: diff.members, rows: diff.rows, totalMpt: diff.rows.reduce((n, r) => n + r.totalMpt, 0), other: diff.other, features };
    });
  }

  /** 保存套餐:所有改动同时生效,记一条改动;动到余额的每个池子记一笔「调整」 */
  async savePlan(id: string, input: PlanSave, actorId: string): Promise<{ ok: true }> {
    try {
      await db.transaction(async (tx) => {
        const control = await lockControl(tx);
        const plan = await this.planOr404(tx, id);
        const diff = await this.planDiff(tx, plan, input, control);
        const changed = diff.rows.filter((r) => r.change !== "none");
        const describe = (r: PlanPreviewRow) => {
          const a = r.after, b = r.before;
          if (r.change === "add") return `加「${r.name}」${formatPoints(a!.pointsMpt)}/${PERIOD_UNIT[a!.period]}`;
          if (r.change === "remove") return `去掉「${r.name}」`;
          const parts: string[] = [];
          if (a!.pointsMpt !== b!.pointsMpt) parts.push(`${formatPoints(b!.pointsMpt)} → ${formatPoints(a!.pointsMpt)}`);
          if (a!.period !== b!.period) parts.push(`${PERIOD_NAME[b!.period]} → ${PERIOD_NAME[a!.period]}`);
          if (a!.discountPermille !== b!.discountPermille) parts.push(`${discountText(b!.discountPermille)} → ${discountText(a!.discountPermille)}`);
          return `「${r.name}」${parts.join("，")}`;
        };
        const features = await this.featureDiff(tx, id, input.features ?? []);
        const featureText = features.map((f) => `${f.change === "on" ? "开启" : "关闭"}功能「${f.label}」${f.connected ? `（断开 ${f.connected} 台电脑）` : ""}`);
        const summary = [...changed.map(describe), ...diff.other, ...featureText].join("；") || "没有改动";
        const affectedMpt = diff.moves.reduce((n, mv) => n + mv.amountMpt, 0);
        const changeId = await this.record(tx, { actorId, target: "plan", targetId: id, reason: input.reason, summary: `修改套餐「${plan.name}」：${summary}`,
          before: { name: plan.name, note: plan.note, discountPermille: plan.discountPermille, pools: diff.rows.map((r) => r.before && { poolTypeId: r.poolTypeId, ...r.before }).filter(Boolean),
            features: features.filter((f) => f.change === "off").map((f) => f.key) },
          after: { name: input.name.trim(), note: input.note ?? "", discountPermille: input.discountPermille, pools: input.pools, features: input.features ?? [] },
          affectedUsers: new Set(diff.moves.map((mv) => mv.userId)).size, affectedMpt });
        await tx.update(cAiPlans).set({ name: input.name.trim(), note: (input.note ?? "").trim(), discountPermille: input.discountPermille, updatedAt: new Date() })
          .where(eq(cAiPlans.id, id));
        await tx.delete(cAiPlanPools).where(eq(cAiPlanPools.planId, id));
        if (input.pools.length) await tx.insert(cAiPlanPools).values(input.pools.map((p, position) => ({ planId: id, ...p, position })));
        for (const f of features) {
          if (f.change === "on") await tx.insert(cAiPlanFeatures).values({ planId: id, feature: f.key }).onConflictDoNothing();
          else await tx.delete(cAiPlanFeatures).where(and(eq(cAiPlanFeatures.planId, id), eq(cAiPlanFeatures.feature, f.key)));
          // 关掉「自带模型」:这个套餐里连着的电脑马上断开,排队的任务取消(作品里选过的地方显示已停用,不自动换模型)
          if (f.change === "off" && f.key === "codex.local") await revokeDevicesInPlan(tx, id);
        }
        for (const mv of diff.moves) {
          await moveCredits(tx, { poolId: mv.poolId, kind: "adjust", amountMpt: mv.amountMpt, changeId,
            note: mv.amountMpt > 0 ? `套餐「${plan.name}」加点` : `套餐「${plan.name}」减点` });
        }
        const now = new Date();
        for (const d of diff.discounts) {
          await tx.update(cAiPools).set({ discountPermille: d.discountPermille })
            .where(and(eq(cAiPools.source, "plan"), eq(cAiPools.planId, id), eq(cAiPools.poolTypeId, d.poolTypeId), activeAt(now)));
        }
      });
    } catch (e) {
      if (uniqueViolation(e)) throw new ConflictException(`已经有叫「${input.name.trim()}」的套餐了`);
      throw e;
    }
    return { ok: true };
  }

  async archivePlan(id: string, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      const control = await lockControl(tx);
      const plan = await this.planOr404(tx, id);
      if (plan.archivedAt) return;
      if (control.newUserPlanId === id) throw new BadRequestException("这是新用户默认套餐,先在「新用户配置」里另选一个再归档");
      const [m] = await tx.select({ n: sql<number>`count(*)::int` }).from(cAiUserPlans).where(eq(cAiUserPlans.planId, id));
      if (m && m.n > 0) throw new BadRequestException(`还有 ${m.n} 人在这个套餐里,先给他们换套餐再归档`);
      await tx.update(cAiPlans).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(cAiPlans.id, id));
      await this.record(tx, { actorId, target: "plan", targetId: id, summary: `归档套餐「${plan.name}」` });
    });
    return { ok: true };
  }

  async restorePlan(id: string, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      const plan = await this.planOr404(tx, id);
      if (!plan.archivedAt) return;
      await tx.update(cAiPlans).set({ archivedAt: null, updatedAt: new Date() }).where(eq(cAiPlans.id, id));
      await this.record(tx, { actorId, target: "plan", targetId: id, summary: `恢复套餐「${plan.name}」` });
    });
    return { ok: true };
  }

  // ---------- 额度池(类型)与挑池顺序 ----------

  async poolTypes(): Promise<PoolTypes> {
    const now = new Date();
    const [types, plans, active, manual, assistant] = await Promise.all([
      db.select().from(cAiPoolTypes).orderBy(sql`${cAiPoolTypes.archivedAt} is not null`, asc(cAiPoolTypes.sort), asc(cAiPoolTypes.createdAt)),
      db.select({ poolTypeId: cAiPlanPools.poolTypeId, id: cAiPlans.id, name: cAiPlans.name, pointsMpt: cAiPlanPools.pointsMpt, period: cAiPlanPools.period,
        discountPermille: cAiPlanPools.discountPermille }).from(cAiPlanPools).innerJoin(cAiPlans, eq(cAiPlans.id, cAiPlanPools.planId))
        .where(isNull(cAiPlans.archivedAt)).orderBy(asc(cAiPlans.sort)),
      db.select({ poolTypeId: cAiPools.poolTypeId, n: sql<number>`count(*)::int`,
        standalone: sql<number>`(count(*) filter (where ${cAiPools.source} in ('gift', 'purchase', 'event')))::int` })
        .from(cAiPools).where(activeAt(now)).groupBy(cAiPools.poolTypeId),
      pickOrder(db, "manual"),
      pickOrder(db, "assistant"),
    ]);
    return {
      items: types.map((t) => {
        const a = active.find((r) => r.poolTypeId === t.id);
        return { id: t.id, name: t.name, kind: t.kind, skills: t.skills, models: t.models, archivedAt: iso(t.archivedAt),
          plans: plans.filter((p) => p.poolTypeId === t.id).map(({ poolTypeId: _t, ...p }) => p),
          activePools: a?.n ?? 0, standalonePools: a?.standalone ?? 0 };
      }),
      pickOrders: { manual, assistant },
    };
  }

  private async poolTypeOr404(tx: Pick<Tx, "select">, id: string): Promise<CAiPoolTypeRow> {
    const [t] = await tx.select().from(cAiPoolTypes).where(eq(cAiPoolTypes.id, id));
    if (!t) throw new NotFoundException("额度池不存在");
    return t;
  }

  /** 能用的技能要在技能清单里;限定的模型要存在 */
  private async checkPoolTypeInput(tx: Pick<Tx, "select">, input: PoolTypeInput) {
    const unknown = input.skills.filter((s) => !skillOf(s));
    if (unknown.length) throw new BadRequestException(`未知技能:${unknown.join("、")}`);
    if (input.models) {
      const found = await tx.select({ key: cAiModels.key }).from(cAiModels).where(inArray(cAiModels.key, input.models));
      const missing = input.models.filter((k) => !found.some((f) => f.key === k));
      if (missing.length) throw new BadRequestException(`模型不存在:${missing.join("、")}`);
    }
    return { name: input.name.trim(), skills: [...new Set(input.skills)], models: input.models ? [...new Set(input.models)] : null };
  }

  /** 加到两张挑池顺序的最后(常驻补偿池之前) */
  private async appendToPickOrders(tx: Tx, poolTypeId: string) {
    for (const initiator of ["manual", "assistant"] as const) {
      const [max] = await tx.select({ n: sql<number | null>`max(${cAiPickOrders.position})` }).from(cAiPickOrders).where(eq(cAiPickOrders.initiator, initiator));
      await tx.insert(cAiPickOrders).values({ initiator, poolTypeId, position: Number(max?.n ?? -1) + 1 }).onConflictDoNothing();
    }
  }

  async createPoolType(input: PoolTypeInput, actorId: string): Promise<{ id: string }> {
    try {
      return await db.transaction(async (tx) => {
        await lockControl(tx);
        const v = await this.checkPoolTypeInput(tx, input);
        const [max] = await tx.select({ n: sql<number | null>`max(${cAiPoolTypes.sort})` }).from(cAiPoolTypes).where(eq(cAiPoolTypes.kind, "normal"));
        const [row] = await tx.insert(cAiPoolTypes).values({ ...v, sort: Number(max?.n ?? 0) + 10 }).returning();
        await this.appendToPickOrders(tx, row!.id);
        await this.record(tx, { actorId, target: "pool_type", targetId: row!.id, summary: `新建额度池「${v.name}」，加进两张挑池顺序`, after: v });
        return { id: row!.id };
      });
    } catch (e) {
      if (uniqueViolation(e)) throw new ConflictException(`已经有叫「${input.name.trim()}」的额度池了`);
      throw e;
    }
  }

  async updatePoolType(id: string, input: PoolTypeInput, actorId: string): Promise<{ ok: true }> {
    try {
      await db.transaction(async (tx) => {
        await lockControl(tx);
        const t = await this.poolTypeOr404(tx, id);
        if (t.kind === "compensation") throw new BadRequestException("常驻补偿池能用于全部技能,不能修改");
        const v = await this.checkPoolTypeInput(tx, input);
        await tx.update(cAiPoolTypes).set({ ...v, updatedAt: new Date() }).where(eq(cAiPoolTypes.id, id));
        const parts: string[] = [];
        if (v.name !== t.name) parts.push(`名称：${t.name} → ${v.name}`);
        const added = v.skills.filter((s) => !t.skills.includes(s)), removed = t.skills.filter((s) => !v.skills.includes(s));
        if (added.length) parts.push(`加技能：${added.map((s) => skillOf(s)?.label ?? s).join("、")}`);
        if (removed.length) parts.push(`去掉技能：${removed.map((s) => skillOf(s)?.label ?? s).join("、")}`);
        if (JSON.stringify(v.models) !== JSON.stringify(t.models)) parts.push(v.models ? `限定模型：${v.models.join("、")}` : "不再限定模型");
        await this.record(tx, { actorId, target: "pool_type", targetId: id, summary: `修改额度池「${t.name}」：${parts.join("；") || "没有改动"}`,
          before: { name: t.name, skills: t.skills, models: t.models }, after: v });
      });
    } catch (e) {
      if (uniqueViolation(e)) throw new ConflictException(`已经有叫「${input.name.trim()}」的额度池了`);
      throw e;
    }
    return { ok: true };
  }

  /** 归档:没有套餐包含、也没有未到期的池子才行;从两张挑池顺序里拿掉 */
  async archivePoolType(id: string, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      await lockControl(tx);
      const t = await this.poolTypeOr404(tx, id);
      if (t.kind === "compensation") throw new BadRequestException("常驻补偿池不能归档");
      if (t.archivedAt) return;
      const inPlans = await tx.select({ name: cAiPlans.name }).from(cAiPlanPools).innerJoin(cAiPlans, eq(cAiPlans.id, cAiPlanPools.planId))
        .where(and(eq(cAiPlanPools.poolTypeId, id), isNull(cAiPlans.archivedAt)));
      if (inPlans.length) throw new BadRequestException(`套餐「${inPlans.map((p) => p.name).join("」「")}」包含它,先从套餐里去掉再归档`);
      const [live] = await tx.select({ n: sql<number>`count(*)::int` }).from(cAiPools).where(and(eq(cAiPools.poolTypeId, id), activeAt(new Date())));
      if (live && live.n > 0) throw new BadRequestException(`还有 ${live.n} 个没到期的「${t.name}」,等它们到期或收回后再归档`);
      await tx.update(cAiPoolTypes).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(cAiPoolTypes.id, id));
      await tx.delete(cAiPickOrders).where(eq(cAiPickOrders.poolTypeId, id));
      await this.record(tx, { actorId, target: "pool_type", targetId: id, summary: `归档额度池「${t.name}」，从挑池顺序里拿掉` });
    });
    return { ok: true };
  }

  async restorePoolType(id: string, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      await lockControl(tx);
      const t = await this.poolTypeOr404(tx, id);
      if (!t.archivedAt) return;
      await tx.update(cAiPoolTypes).set({ archivedAt: null, updatedAt: new Date() }).where(eq(cAiPoolTypes.id, id));
      await this.appendToPickOrders(tx, id);
      await this.record(tx, { actorId, target: "pool_type", targetId: id, summary: `恢复额度池「${t.name}」，加回两张挑池顺序` });
    });
    return { ok: true };
  }

  async setPickOrder(initiator: Initiator, poolTypeIds: string[], actorId: string): Promise<{ ok: true }> {
    if (new Set(poolTypeIds).size !== poolTypeIds.length) throw new BadRequestException("挑池顺序里有重复的额度池");
    await db.transaction(async (tx) => {
      await lockControl(tx);
      const types = poolTypeIds.length ? await tx.select().from(cAiPoolTypes).where(inArray(cAiPoolTypes.id, poolTypeIds)) : [];
      for (const id of poolTypeIds) {
        const t = types.find((x) => x.id === id);
        if (!t) throw new BadRequestException("额度池不存在");
        if (t.kind === "compensation") throw new BadRequestException("常驻补偿池固定排在最后,不用放进列表");
        if (t.archivedAt) throw new BadRequestException(`「${t.name}」已归档`);
      }
      const before = await pickOrder(tx, initiator);
      await tx.delete(cAiPickOrders).where(eq(cAiPickOrders.initiator, initiator));
      if (poolTypeIds.length) await tx.insert(cAiPickOrders).values(poolTypeIds.map((poolTypeId, position) => ({ initiator, poolTypeId, position })));
      const all = new Map((await tx.select({ id: cAiPoolTypes.id, name: cAiPoolTypes.name }).from(cAiPoolTypes)).map((t) => [t.id, t.name]));
      const names = (ids: string[]) => [...ids.map((i) => all.get(i) ?? i), "常驻补偿池"].join(" → ");
      await this.record(tx, { actorId, target: "pick_order", targetId: initiator,
        summary: `改${initiator === "manual" ? "手动发起" : "小秘书发起"}的挑池顺序：${names(poolTypeIds)}`, before: { order: before }, after: { order: poolTypeIds } });
    });
    return { ok: true };
  }

  // ---------- 赠送与补偿 ----------

  /** 赠送的对象:用户名(不分大小写)或某个套餐的所有人 */
  private async giftTargets(tx: Pick<Tx, "select">, target: GiftInput["target"]) {
    if (target.kind === "plan") {
      await this.planOr404(tx, target.planId);
      const rows = await tx.select({ id: users.id, username: users.username, nickname: users.nickname }).from(cAiUserPlans)
        .innerJoin(users, eq(users.id, cAiUserPlans.userId)).where(eq(cAiUserPlans.planId, target.planId)).orderBy(asc(users.username));
      return { users: rows, unknown: [] as string[] };
    }
    const wanted = [...new Set(target.usernames.map((u) => u.trim().replace(/^@/, "")).filter(Boolean))];
    const rows = await tx.select({ id: users.id, username: users.username, nickname: users.nickname }).from(users)
      .where(inArray(sql`lower(${users.username})`, wanted.map((u) => u.toLowerCase())));
    const found = new Set(rows.map((r) => r.username.toLowerCase()));
    return { users: rows, unknown: wanted.filter((u) => !found.has(u.toLowerCase())) };
  }

  private async giftType(tx: Pick<Tx, "select">, id: string) {
    const t = await this.poolTypeOr404(tx, id);
    if (t.kind === "compensation") throw new BadRequestException("往常驻补偿池加点请在用户详情里「补偿」");
    if (t.archivedAt) throw new BadRequestException(`「${t.name}」已归档`);
    return t;
  }

  async previewGift(input: Omit<GiftInput, "reason">): Promise<GiftPreview> {
    await this.giftType(db, input.poolTypeId);
    const { users: list, unknown } = await this.giftTargets(db, input.target);
    const control = await readControl(db);
    const totalMpt = list.length * input.pointsMpt;
    return { users: list, unknown, totalMpt, maxCostMilli: fullCostMilli(totalMpt, [input.discountPermille], control),
      expiresAt: input.expiresDays ? new Date(Date.now() + input.expiresDays * DAY_MS).toISOString() : null };
  }

  /** 发赠送池:每人名下多一个独立池,立刻能用 */
  async sendGift(input: GiftInput, actorId: string): Promise<{ changeId: string; users: number }> {
    return db.transaction(async (tx) => {
      await lockControl(tx);
      const type = await this.giftType(tx, input.poolTypeId);
      const { users: list, unknown } = await this.giftTargets(tx, input.target);
      if (unknown.length) throw new BadRequestException(`这些用户名不存在:${unknown.join("、")}`);
      if (!list.length) throw new BadRequestException("没有要发的人");
      const now = new Date();
      const expiresAt = input.expiresDays ? new Date(now.getTime() + input.expiresDays * DAY_MS) : null;
      const changeId = await this.record(tx, { actorId, target: "gift", targetId: type.id, reason: input.reason,
        summary: `赠送「${type.name}」每人 ${formatPoints(input.pointsMpt)}，${list.length} 人${expiresAt ? `，${input.expiresDays} 天有效` : "，不设有效期"}，${discountText(input.discountPermille)}`,
        after: { ...input, reason: undefined }, affectedUsers: list.length, affectedMpt: list.length * input.pointsMpt });
      await tx.insert(cAiPools).values(list.map((u) => ({ userId: u.id, poolTypeId: type.id, source: "gift" as const, grantedMpt: input.pointsMpt,
        discountPermille: input.discountPermille, startsAt: now, expiresAt, reason: input.reason, changeId })));
      return { changeId, users: list.length };
    });
  }

  /** 收回一次赠送:没花的作废,已经花掉的不追 */
  async revokeGift(changeId: string, reason: string, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      await lockControl(tx);
      const [change] = await tx.select().from(cAiConfigChanges).where(and(eq(cAiConfigChanges.id, changeId), eq(cAiConfigChanges.target, "gift")));
      if (!change) throw new NotFoundException("这次赠送不存在");
      const pools = await tx.select().from(cAiPools).where(and(eq(cAiPools.changeId, changeId), isNull(cAiPools.revokedAt)));
      if (!pools.length) throw new BadRequestException("这次赠送已经收回过了");
      const balances = await poolBalances(tx, pools);
      const left = pools.map((p) => ({ pool: p, amount: Math.max(0, balances.get(p.id) ?? 0) }));
      const total = left.reduce((n, l) => n + l.amount, 0);
      const revokeId = await this.record(tx, { actorId, target: "gift_revoke", targetId: changeId, reason,
        summary: `收回赠送（${change.summary}）的剩余点数，共 ${formatPoints(total)}`, affectedUsers: left.filter((l) => l.amount > 0).length, affectedMpt: -total });
      for (const l of left) if (l.amount > 0) await moveCredits(tx, { poolId: l.pool.id, kind: "adjust", amountMpt: -l.amount, changeId: revokeId, note: "收回赠送的剩余点数" });
      await tx.update(cAiPools).set({ revokedAt: new Date() }).where(inArray(cAiPools.id, pools.map((p) => p.id)));
    });
    return { ok: true };
  }

  /** 每一次独立池发放:赠送、平台补偿,以及未交付退还进常驻补偿池的 */
  async gifts(): Promise<GiftList> {
    const changes = await db.select({ c: cAiConfigChanges, actorName: userName }).from(cAiConfigChanges)
      .leftJoin(users, eq(users.id, cAiConfigChanges.actorId))
      .where(inArray(cAiConfigChanges.target, ["gift", "compensation"])).orderBy(desc(cAiConfigChanges.createdAt)).limit(200);
    const ids = changes.map((r) => r.c.id);
    const giftPools = ids.length ? await db.select({ pool: cAiPools, typeName: cAiPoolTypes.name, username: users.username }).from(cAiPools)
      .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId)).innerJoin(users, eq(users.id, cAiPools.userId))
      .where(inArray(cAiPools.changeId, ids)) : [];
    const balances = await poolBalances(db, giftPools.map((g) => g.pool));
    const compMoves = ids.length ? await db.select({ m: cAiCreditMoves, typeId: cAiPools.poolTypeId, typeName: cAiPoolTypes.name, username: users.username })
      .from(cAiCreditMoves).innerJoin(cAiPools, eq(cAiPools.id, cAiCreditMoves.poolId)).innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
      .innerJoin(users, eq(users.id, cAiPools.userId)).where(and(inArray(cAiCreditMoves.changeId, ids), eq(cAiPools.source, "compensation"))) : [];
    const rows: GiftRow[] = [];
    for (const { c, actorName } of changes) {
      const actor = c.actorId ? { id: c.actorId, name: actorName ?? "（已删除的用户）" } : null;
      if (c.target === "gift") {
        const pools = giftPools.filter((g) => g.pool.changeId === c.id);
        if (!pools.length) continue;
        const first = pools[0]!.pool;
        const total = pools.reduce((n, g) => n + g.pool.grantedMpt, 0);
        const remaining = pools.reduce((n, g) => n + (g.pool.revokedAt ? 0 : Math.max(0, balances.get(g.pool.id) ?? 0)), 0);
        const revoked = pools.every((g) => g.pool.revokedAt);
        // 已用 = 发出的 - 剩下的 - 收回的(收回记成调整)
        const used = pools.reduce((n, g) => n + g.pool.grantedMpt, 0) - remaining
          - (revoked ? pools.reduce((n, g) => n + Math.max(0, balances.get(g.pool.id) ?? 0), 0) : 0);
        rows.push({ changeId: c.id, poolType: { id: first.poolTypeId, name: pools[0]!.typeName }, kind: "gift", users: pools.length,
          perUserMpt: first.grantedMpt, totalMpt: total, usedMpt: Math.max(0, used), remainingMpt: remaining, expiresAt: iso(first.expiresAt),
          discountPermille: first.discountPermille, actor, reason: c.reason, userName: pools.length === 1 ? pools[0]!.username : null,
          revokedAt: revoked ? iso(pools[0]!.pool.revokedAt) : null, createdAt: c.createdAt.toISOString() });
      } else {
        const moves = compMoves.filter((m) => m.m.changeId === c.id);
        if (!moves.length) continue;
        const total = moves.reduce((n, m) => n + m.m.amountMpt, 0);
        rows.push({ changeId: c.id, poolType: { id: moves[0]!.typeId, name: moves[0]!.typeName }, kind: "compensation", users: moves.length,
          perUserMpt: moves[0]!.m.amountMpt, totalMpt: total, usedMpt: 0, remainingMpt: total, expiresAt: null, discountPermille: 1000, actor,
          reason: c.reason, userName: moves.length === 1 ? moves[0]!.username : null, revokedAt: null, createdAt: c.createdAt.toISOString() });
      }
    }
    // 未交付退还:原额度池已过期,整笔退进常驻补偿池(没有后台改动,按变动列)
    const refunds = await db.select({ m: cAiCreditMoves, typeId: cAiPools.poolTypeId, typeName: cAiPoolTypes.name, username: users.username })
      .from(cAiCreditMoves).innerJoin(cAiPools, eq(cAiPools.id, cAiCreditMoves.poolId)).innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
      .innerJoin(users, eq(users.id, cAiPools.userId))
      .where(and(eq(cAiCreditMoves.kind, "refund"), eq(cAiPools.source, "compensation"))).orderBy(desc(cAiCreditMoves.createdAt)).limit(100);
    for (const r of refunds) {
      rows.push({ changeId: r.m.id, poolType: { id: r.typeId, name: r.typeName }, kind: "refund", users: 1, perUserMpt: r.m.amountMpt, totalMpt: r.m.amountMpt,
        usedMpt: 0, remainingMpt: r.m.amountMpt, expiresAt: null, discountPermille: 1000, actor: null, reason: r.m.note ?? "未交付退还",
        userName: r.username, revokedAt: null, createdAt: r.m.createdAt.toISOString() });
    }
    return { items: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  }

  // ---------- 用户的套餐与额度 ----------

  private async userOr404(id: string) {
    const [u] = await db.select({ id: users.id, username: users.username, nickname: users.nickname }).from(users).where(eq(users.id, id));
    if (!u) throw new NotFoundException("用户不存在");
    const creator = await db.select({ key: roles.key }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, id), eq(roles.key, "creator")));
    return { ...u, creator: creator.length > 0 };
  }

  async userCredits(id: string): Promise<UserCredits> {
    const user = await this.userOr404(id);
    const credits = await db.transaction((tx) => this.credits(tx, id));
    const [up] = await db.select({ startedAt: cAiUserPlans.startedAt }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, id));
    const mine = db.select({ id: cAiPools.changeId }).from(cAiPools).where(and(eq(cAiPools.userId, id), isNotNull(cAiPools.changeId)));
    const moved = db.select({ id: cAiCreditMoves.changeId }).from(cAiCreditMoves).innerJoin(cAiPools, eq(cAiPools.id, cAiCreditMoves.poolId))
      .where(and(eq(cAiPools.userId, id), isNotNull(cAiCreditMoves.changeId)));
    return {
      ...credits, user, planStartedAt: iso(up?.startedAt),
      changes: await this.changes(or(and(inArray(cAiConfigChanges.target, ["user_plan", "compensation"]), eq(cAiConfigChanges.targetId, id)),
        inArray(cAiConfigChanges.id, mine), inArray(cAiConfigChanges.id, moved))!),
    };
  }

  async compensate(userId: string, input: CompensationInput, actorId: string): Promise<{ ok: true }> {
    await this.userOr404(userId);
    await db.transaction(async (tx) => {
      await lockControl(tx);
      const pool = await compensationPool(tx, userId);
      const changeId = await this.record(tx, { actorId, target: "compensation", targetId: userId, reason: input.reason,
        summary: `往常驻补偿池加 ${formatPoints(input.pointsMpt)}`, affectedUsers: 1, affectedMpt: input.pointsMpt });
      await moveCredits(tx, { poolId: pool.id, kind: "adjust", amountMpt: input.pointsMpt, changeId, note: "平台补偿" });
    });
    return { ok: true };
  }

  /**
   * 换套餐的影响(预览和执行共用):两个套餐都有的池子按新套餐的点数补发或扣减差额(扣减最低到 0)、折扣改成新的;
   * 新套餐没有的池子立刻作废(剩余点数清掉);新套餐多出的池子本期就发;常驻补偿池不变。已经在这个套餐里的人不动。
   */
  private async userPlanDiff(tx: Tx, userIds: string[], planId: string) {
    const now = new Date();
    const plan = await this.planOr404(tx, planId);
    if (plan.archivedAt) throw new BadRequestException("这个套餐已归档,不能换进去");
    const target = await tx.select({ pp: cAiPlanPools, name: cAiPoolTypes.name }).from(cAiPlanPools)
      .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPlanPools.poolTypeId)).where(eq(cAiPlanPools.planId, planId)).orderBy(asc(cAiPlanPools.position));
    const found = await tx.select({ id: users.id }).from(users).where(inArray(users.id, userIds));
    if (found.length !== new Set(userIds).size) throw new BadRequestException("有用户不存在");
    const current = await tx.select().from(cAiUserPlans).where(inArray(cAiUserPlans.userId, userIds));
    const movers = [...new Set(userIds)].filter((u) => current.find((c) => c.userId === u)?.planId !== planId);
    const issued = movers.length ? await tx.select({ pool: cAiPools, name: cAiPoolTypes.name }).from(cAiPools)
      .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
      .where(and(inArray(cAiPools.userId, movers), eq(cAiPools.source, "plan"), activeAt(now))) : [];
    const balances = await poolBalances(tx, issued.map((i) => i.pool));
    // 这期实际发了多少:发放点数 + 后台调整(套餐加减点)
    const adjusted = issued.length ? await tx.select({ poolId: cAiCreditMoves.poolId, sum: sql<string>`sum(${cAiCreditMoves.amountMpt})::text` }).from(cAiCreditMoves)
      .where(and(inArray(cAiCreditMoves.poolId, issued.map((i) => i.pool.id)), eq(cAiCreditMoves.kind, "adjust"))).groupBy(cAiCreditMoves.poolId) : [];
    const grantOf = (p: CAiPoolRow) => p.grantedMpt + Number(adjusted.find((a) => a.poolId === p.id)?.sum ?? 0);
    type Row = UserPlanPreview["rows"][number];
    const rows = new Map<string, Row>();
    const row = (id: string, name: string, change: Row["change"], note: string) => {
      if (!rows.has(id)) rows.set(id, { poolTypeId: id, name, change, beforeMpt: 0, afterMpt: 0, deltaMpt: 0, note });
      return rows.get(id)!;
    };
    const ops: Array<{ userId: string; poolId: string; amount: number; revoke: boolean; discountPermille?: number }> = [];
    for (const userId of movers) {
      const mine = issued.filter((i) => i.pool.userId === userId);
      for (const t of target) {
        const have = mine.filter((i) => i.pool.poolTypeId === t.pp.poolTypeId);
        if (!have.length) {
          const r = row(t.pp.poolTypeId, t.name, "added", `按新套餐本期就发 ${formatPoints(t.pp.pointsMpt)}`);
          r.afterMpt! += t.pp.pointsMpt; r.deltaMpt += t.pp.pointsMpt;
          continue;
        }
        for (const h of have) {
          const balance = balances.get(h.pool.id) ?? 0;
          const delta = t.pp.pointsMpt - grantOf(h.pool);
          const amount = delta >= 0 ? delta : -Math.min(-delta, Math.max(0, balance));
          const r = row(t.pp.poolTypeId, t.name, "both", "按新套餐的点数补发或扣减差额，最低减到 0");
          r.beforeMpt! += balance; r.afterMpt! += balance + amount; r.deltaMpt += amount;
          ops.push({ userId, poolId: h.pool.id, amount, revoke: false, discountPermille: t.pp.discountPermille });
        }
      }
      for (const h of mine.filter((i) => !target.some((t) => t.pp.poolTypeId === i.pool.poolTypeId))) {
        const balance = balances.get(h.pool.id) ?? 0;
        const r = row(h.pool.poolTypeId, h.name, "removed", "新套餐没有，立刻作废");
        r.beforeMpt! += balance; r.deltaMpt -= Math.max(0, balance);
        ops.push({ userId, poolId: h.pool.id, amount: -Math.max(0, balance), revoke: true });
      }
    }
    const comp = await compensationType(tx);
    row(comp.id, comp.name, "kept", "不变");
    return { plan, movers, current, ops, preview: { users: movers.length, unchanged: new Set(userIds).size - movers.length, rows: [...rows.values()] } };
  }

  async previewUserPlan(input: UserPlanPreviewInput): Promise<UserPlanPreview> {
    return db.transaction(async (tx) => (await this.userPlanDiff(tx, input.userIds, input.planId)).preview);
  }

  async setUserPlan(input: UserPlanInput, actorId: string): Promise<{ changed: number }> {
    return db.transaction(async (tx) => {
      await lockControl(tx);
      const { plan, movers, current, ops } = await this.userPlanDiff(tx, input.userIds, input.planId);
      const oldPlans = new Map((await tx.select({ id: cAiPlans.id, name: cAiPlans.name }).from(cAiPlans)).map((p) => [p.id, p.name]));
      for (const userId of movers) {
        const mine = ops.filter((o) => o.userId === userId);
        const was = current.find((c) => c.userId === userId)?.planId ?? null;
        const changeId = await this.record(tx, { actorId, target: "user_plan", targetId: userId, reason: input.reason,
          summary: `换套餐：${was ? `「${oldPlans.get(was) ?? "已删除的套餐"}」` : "没有套餐"} → 「${plan.name}」`,
          before: { planId: was }, after: { planId: plan.id }, affectedUsers: 1, affectedMpt: mine.reduce((n, o) => n + o.amount, 0) });
        await tx.insert(cAiUserPlans).values({ userId, planId: plan.id, startedAt: new Date(), note: input.reason })
          .onConflictDoUpdate({ target: cAiUserPlans.userId, set: { planId: plan.id, startedAt: new Date(), note: input.reason } });
        for (const o of mine) {
          if (o.amount) await moveCredits(tx, { poolId: o.poolId, kind: "adjust", amountMpt: o.amount, changeId,
            note: o.revoke ? "换套餐，原额度池作废" : `换到套餐「${plan.name}」` });
          await tx.update(cAiPools).set(o.revoke ? { revokedAt: new Date() } : { planId: plan.id, discountPermille: o.discountPermille })
            .where(eq(cAiPools.id, o.poolId));
        }
        await compensationPool(tx, userId);
      }
      return { changed: movers.length };
    });
  }

  // ---------- 新用户配置 ----------

  async newUser(): Promise<NewUserConfig> {
    const control = await readControl(db);
    const since = new Date(Date.now() - 30 * DAY_MS);
    const creatorIds = db.select({ id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(roles.key, "creator"));
    const [[creators], [all], [recent]] = await Promise.all([
      db.select({ n: sql<number>`count(distinct ${userRoles.userId})::int` }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(roles.key, "creator")),
      db.select({ n: sql<number>`count(*)::int` }).from(users),
      db.select({ n: sql<number>`count(*)::int` }).from(cAiUserPlans).where(and(gte(cAiUserPlans.startedAt, since), inArray(cAiUserPlans.userId, creatorIds))),
    ]);
    return { planId: control.newUserPlanId, recentCreators: recent?.n ?? 0, creators: creators?.n ?? 0, others: (all?.n ?? 0) - (creators?.n ?? 0),
      changes: await this.changes(eq(cAiConfigChanges.target, "new_user")) };
  }

  async setNewUser(input: NewUserInput, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      const control = await lockControl(tx);
      const plan = await this.planOr404(tx, input.planId);
      if (plan.archivedAt) throw new BadRequestException("这个套餐已归档");
      if (control.newUserPlanId === plan.id) return;
      const [old] = control.newUserPlanId ? await tx.select({ name: cAiPlans.name }).from(cAiPlans).where(eq(cAiPlans.id, control.newUserPlanId)) : [];
      await tx.update(cAiControl).set({ newUserPlanId: plan.id, updatedAt: new Date() }).where(eq(cAiControl.id, "global"));
      await this.record(tx, { actorId, target: "new_user", targetId: plan.id, reason: input.reason ?? "",
        summary: `新用户默认套餐：${old ? `「${old.name}」` : "未设置"} → 「${plan.name}」（只影响之后开通的创作者）`,
        before: { planId: control.newUserPlanId }, after: { planId: plan.id } });
    });
    return { ok: true };
  }

  // ---------- 售价设置 ----------

  async priceSettings(): Promise<PriceSettings> {
    const c = await readControl(db);
    return { saleCoefficientPermille: c.saleCoefficientPermille, usdRatePermille: c.usdRatePermille };
  }

  /** 改平台默认售价系数或美元汇率:按系数定价的模型随之出新版售价;已受理的调用按冻结的那一版 */
  async setPriceSettings(input: PriceSettings, actorId: string): Promise<{ ok: true; repriced: number }> {
    return db.transaction(async (tx) => {
      const c = await lockControl(tx);
      if (c.saleCoefficientPermille === input.saleCoefficientPermille && c.usdRatePermille === input.usdRatePermille) return { ok: true as const, repriced: 0 };
      await tx.update(cAiControl).set({ ...input, updatedAt: new Date() }).where(eq(cAiControl.id, "global"));
      const repriced = await refreshSalePrices(tx, { actorId });
      const x = (p: number) => (p / 1000).toFixed(3).replace(/\.?0+$/, "");
      await this.record(tx, { actorId, target: "price", summary: `售价设置：默认售价系数 ×${x(c.saleCoefficientPermille)} → ×${x(input.saleCoefficientPermille)}，美元汇率 ${x(c.usdRatePermille)} → ${x(input.usdRatePermille)}；${repriced} 个模型出了新版售价`,
        before: { saleCoefficientPermille: c.saleCoefficientPermille, usdRatePermille: c.usdRatePermille }, after: input });
      return { ok: true as const, repriced };
    });
  }

  // ---------- 平台保险丝 ----------

  async fuse(): Promise<FuseState> {
    const snap = await db.transaction((tx) => fuseSnapshot(tx));
    const [live] = await db.execute<{ running: number; retrieving: number; pending: number }>(sql`
      select (count(*) filter (where l.status = 'held' and coalesce(e.status::text, '') <> 'materializing'))::int as running,
        (count(*) filter (where l.status = 'held' and e.status = 'materializing'))::int as retrieving,
        (count(*) filter (where l.status = 'needs_reconciliation'))::int as pending
      from c_ai_ledger l left join c_generation_executions e on e.id = l.call_id
      where l.status in ('held', 'needs_reconciliation')`);
    const trips = await db.select().from(cAiFuseTrips).where(gte(cAiFuseTrips.day, new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10)))
      .orderBy(desc(cAiFuseTrips.day), asc(cAiFuseTrips.fuse));
    return {
      ...snap,
      inflightCounts: { running: live?.running ?? 0, retrieving: live?.retrieving ?? 0, pending: live?.pending ?? 0 },
      trips: trips.map((t) => ({ day: t.day, fuse: t.fuse, limitMilli: t.limitMilli, count: t.count, firstAt: t.firstAt.toISOString(), lastAt: t.lastAt.toISOString() })),
      changes: await this.changes(eq(cAiConfigChanges.target, "fuse")),
    };
  }

  async setFuse(input: FuseInput, actorId: string): Promise<{ ok: true }> {
    await db.transaction(async (tx) => {
      const c = await lockControl(tx);
      const before = { mode: c.mode, manualDailyLimitMilli: c.manualDailyLimitMilli, assistantDailyLimitMilli: c.assistantDailyLimitMilli,
        inflightLimitMilli: c.inflightLimitMilli, alertNearLimit: c.alertNearLimit };
      const yuan = (m: number) => `¥${(m / 1000).toFixed(2)}`;
      const parts: string[] = [];
      if (input.mode !== c.mode) parts.push(`模式：${c.mode === "enforce" ? "强制" : "影子"} → ${input.mode === "enforce" ? "强制" : "影子"}`);
      if (input.manualDailyLimitMilli !== c.manualDailyLimitMilli) parts.push(`手动发起每日上限 ${yuan(c.manualDailyLimitMilli)} → ${yuan(input.manualDailyLimitMilli)}`);
      if (input.assistantDailyLimitMilli !== c.assistantDailyLimitMilli) parts.push(`小秘书发起每日上限 ${yuan(c.assistantDailyLimitMilli)} → ${yuan(input.assistantDailyLimitMilli)}`);
      if (input.inflightLimitMilli !== c.inflightLimitMilli) parts.push(`在途上限 ${yuan(c.inflightLimitMilli)} → ${yuan(input.inflightLimitMilli)}`);
      if (input.alertNearLimit !== c.alertNearLimit) parts.push(input.alertNearLimit ? "打开 80% 提醒" : "关闭 80% 提醒");
      if (!parts.length) return;
      await tx.update(cAiControl).set({ ...input, updatedAt: new Date() }).where(eq(cAiControl.id, "global"));
      await this.record(tx, { actorId, target: "fuse", summary: `平台保险丝：${parts.join("；")}`, before, after: input });
    });
    return { ok: true };
  }
}
