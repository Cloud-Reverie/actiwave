/**
 * 点数、额度池与套餐(ADR-085),server 和 agent 共用:平台开关、套餐发的额度池(懒生成)、常驻补偿池、余额、
 * 按发起方的挑池顺序挑池子,以及预占、结算、释放、退还时点数的变动。
 *
 * 余额不存死数:额度池余额 = 发放点数 + c_ai_credit_moves 的合计。所有会动余额的写入都在调用方的事务里、
 * 先锁 c_ai_control(lockControl)之后做,和受理、结算串行,不会和正在进行的预占打架。
 * 点数一律是千分之一点(mpt),折扣是千分比。
 */
import { and, asc, eq, gt, inArray, isNull, lte, max, or, sql } from 'drizzle-orm';
import type { JobTransaction } from './jobs';
import {
  cAiConfigChanges, cAiControl, cAiCreditMoves, cAiPickOrders, cAiPlanPools, cAiPlans, cAiPools, cAiPoolTypes, cAiUserPlans,
  type CAiControlRow, type CAiPlanPoolRow, type CAiPlanRow, type CAiPoolRow, type CAiPoolTypeRow,
} from './schema';
import { discounted, formatPoints, mptToCnyMilli } from './price';
import { skillLabel } from './skills';
import type { AI_CALL_ORIGIN_VALUES, AI_CREDIT_MOVE_KIND_VALUES, AI_INITIATOR_VALUES, AI_POOL_PERIOD_VALUES } from './enums';

export type Initiator = typeof AI_INITIATOR_VALUES[number];
export type PoolPeriod = typeof AI_POOL_PERIOD_VALUES[number];
export type CreditMoveKind = typeof AI_CREDIT_MOVE_KIND_VALUES[number];
type CallOrigin = typeof AI_CALL_ORIGIN_VALUES[number];

/** 调用来源 → 挑池顺序的发起方:手动和批量算手动发起;平台自己发起的不扣创作者(null) */
export function initiatorOf(origin: CallOrigin): Initiator | null {
  return origin === 'platform' ? null : origin === 'assistant' ? 'assistant' : 'manual';
}

export const INITIATOR_LABEL: Record<Initiator, string> = { manual: '手动发起', assistant: '小秘书发起' };
export const PERIOD_LABEL: Record<PoolPeriod, string> = { daily: '日', weekly: '周', monthly: '月' };

// ---------- 时间段 ----------

/** 一期的起止(UTC 零点换期):按天当天,按周从周一,按月从 1 号;end 不含 */
export function periodWindow(period: PoolPeriod, at = new Date()): { start: Date; end: Date } {
  const y = at.getUTCFullYear(), m = at.getUTCMonth(), d = at.getUTCDate();
  const start = new Date(Date.UTC(y, m, period === 'monthly' ? 1 : period === 'weekly' ? d - (at.getUTCDay() + 6) % 7 : d));
  const end = new Date(start);
  if (period === 'monthly') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + (period === 'weekly' ? 7 : 1));
  return { start, end };
}

/** 当天(UTC)的起止,保险丝按它累计 */
export const utcDayWindow = (at = new Date()) => periodWindow('daily', at);

// ---------- 平台开关 ----------

/** 锁住平台开关行(所有金额决策先锁它,跨 server / agent 串行);没有就按默认值建 */
export async function lockControl(tx: JobTransaction): Promise<CAiControlRow> {
  await tx.insert(cAiControl).values({ id: 'global' }).onConflictDoNothing();
  return (await tx.select().from(cAiControl).where(eq(cAiControl.id, 'global')).for('update'))[0]!;
}

/** 只读平台开关(不加锁) */
export async function readControl(db: Pick<JobTransaction, 'select' | 'insert'>): Promise<CAiControlRow> {
  const [row] = await db.select().from(cAiControl).where(eq(cAiControl.id, 'global'));
  if (row) return row;
  await db.insert(cAiControl).values({ id: 'global' }).onConflictDoNothing();
  return (await db.select().from(cAiControl).where(eq(cAiControl.id, 'global')))[0]!;
}

// ---------- 套餐 ----------

export interface UserPlan { plan: CAiPlanRow; pools: Array<CAiPlanPoolRow & { type: CAiPoolTypeRow }>; startedAt: Date }

/** 用户当前的套餐和它包含的额度池(按位置);没有套餐返回 null */
export async function userPlan(tx: Pick<JobTransaction, 'select'>, userId: string): Promise<UserPlan | null> {
  const [row] = await tx.select({ plan: cAiPlans, startedAt: cAiUserPlans.startedAt }).from(cAiUserPlans)
    .innerJoin(cAiPlans, eq(cAiPlans.id, cAiUserPlans.planId)).where(eq(cAiUserPlans.userId, userId));
  if (!row) return null;
  const pools = await tx.select({ pp: cAiPlanPools, type: cAiPoolTypes }).from(cAiPlanPools)
    .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPlanPools.poolTypeId))
    .where(eq(cAiPlanPools.planId, row.plan.id)).orderBy(asc(cAiPlanPools.position));
  return { plan: row.plan, startedAt: row.startedAt, pools: pools.map((p) => ({ ...p.pp, type: p.type })) };
}

/**
 * 开通创作者时加入「新用户默认套餐」(ADR-085):已经有套餐的不动;没设默认套餐、默认套餐已归档时不加。
 * 记一条后台改动(target = user_plan)。返回加入的套餐。在调用方授予角色的事务里调。
 */
export async function joinNewUserPlan(tx: JobTransaction, userId: string, opts: { actorId?: string | null; how: string }): Promise<CAiPlanRow | null> {
  const [has] = await tx.select({ userId: cAiUserPlans.userId }).from(cAiUserPlans).where(eq(cAiUserPlans.userId, userId));
  if (has) return null;
  const control = await readControl(tx);
  if (!control.newUserPlanId) return null;
  const [plan] = await tx.select().from(cAiPlans).where(eq(cAiPlans.id, control.newUserPlanId));
  if (!plan || plan.archivedAt) return null;
  const inserted = await tx.insert(cAiUserPlans).values({ userId, planId: plan.id, note: opts.how }).onConflictDoNothing().returning();
  if (!inserted.length) return null;
  await tx.insert(cAiConfigChanges).values({ actorId: opts.actorId ?? null, target: 'user_plan', targetId: userId,
    summary: `${opts.how}，加入新用户默认套餐「${plan.name}」`, after: { planId: plan.id }, affectedUsers: 1 });
  return plan;
}

/**
 * 额度用满时的成本(人民币毫元):点数按各层折扣还原成标价,按汇率折人民币,再除以售价系数。
 * 有一层折扣是 0(免费)时点数扣不动,返回 0。
 */
export function fullCostMilli(mpt: number, discounts: number[], control: Pick<CAiControlRow, 'usdRatePermille' | 'saleCoefficientPermille'>): number {
  let list = mpt;
  for (const d of discounts) {
    if (d <= 0) return 0;
    list = (list * 1000) / d;
  }
  return Math.round((mptToCnyMilli(list, control.usdRatePermille) * 1000) / control.saleCoefficientPermille);
}

/** 现在还能用的额度池:已生效、没到期、没作废 */
export const activeAt = (now: Date) => and(sql`${cAiPools.startsAt} <= ${now.toISOString()}`, isNull(cAiPools.revokedAt),
  or(isNull(cAiPools.expiresAt), gt(cAiPools.expiresAt, now)));

/**
 * 套餐按期发的额度池懒生成:当期第一次用到(受理、看余额)时才建,不跑定时任务。
 * 某个额度池类型已经有还没到期的套餐池(包括改周期之前发的)就不再发,等它到期再按现在的配置发下一期。
 * 归档的额度池类型不发。重复调用、并发调用都只建一份(唯一索引 + 不冲突就插)。
 */
export async function ensurePlanPools(tx: JobTransaction, userId: string, now = new Date()): Promise<void> {
  const plan = await userPlan(tx, userId);
  if (!plan || plan.plan.archivedAt) return;
  const wanted = plan.pools.filter((p) => !p.type.archivedAt && p.type.kind === 'normal');
  if (!wanted.length) return;
  const live = await tx.select({ poolTypeId: cAiPools.poolTypeId }).from(cAiPools)
    .where(and(eq(cAiPools.userId, userId), eq(cAiPools.source, 'plan'), activeAt(now)));
  const have = new Set(live.map((r) => r.poolTypeId));
  const missing = wanted.filter((p) => !have.has(p.poolTypeId));
  if (!missing.length) return;
  const ended = new Map((await tx.select({ poolTypeId: cAiPools.poolTypeId, at: max(cAiPools.expiresAt) }).from(cAiPools)
    .where(and(eq(cAiPools.userId, userId), eq(cAiPools.source, 'plan'), isNull(cAiPools.revokedAt), lte(cAiPools.expiresAt, now)))
    .groupBy(cAiPools.poolTypeId)).map((r) => [r.poolTypeId, r.at]));
  const rows = missing.map((p) => {
    const w = periodWindow(p.period, now);
    // 改过周期时,上一份可能就在这一期里到期(周一把按天改成按周):从它到期那一刻接着算,不和它的开始时间撞上唯一索引
    const last = ended.get(p.poolTypeId);
    return { userId, poolTypeId: p.poolTypeId, source: 'plan' as const, planId: plan.plan.id, period: p.period,
      grantedMpt: p.pointsMpt, discountPermille: p.discountPermille, startsAt: last && last > w.start ? last : w.start, expiresAt: w.end };
  });
  await tx.insert(cAiPools).values(rows).onConflictDoNothing();
}

/** 系统的「常驻补偿池」类型(迁移时建好;测试库没有时补建) */
export async function compensationType(tx: Pick<JobTransaction, 'select' | 'insert'>): Promise<CAiPoolTypeRow> {
  const [row] = await tx.select().from(cAiPoolTypes).where(eq(cAiPoolTypes.kind, 'compensation'));
  if (row) return row;
  await tx.insert(cAiPoolTypes).values({ name: '常驻补偿池', kind: 'compensation', sort: 1000 }).onConflictDoNothing();
  return (await tx.select().from(cAiPoolTypes).where(eq(cAiPoolTypes.kind, 'compensation')))[0]!;
}

/** 用户的常驻补偿池(每人一个,不过期;没有就建) */
export async function compensationPool(tx: JobTransaction, userId: string): Promise<CAiPoolRow> {
  const type = await compensationType(tx);
  await tx.insert(cAiPools).values({ userId, poolTypeId: type.id, source: 'compensation', grantedMpt: 0, reason: '常驻补偿池' })
    .onConflictDoNothing();
  return (await tx.select().from(cAiPools).where(and(eq(cAiPools.userId, userId), eq(cAiPools.source, 'compensation'))))[0]!;
}

// ---------- 余额 ----------

/** 额度池余额 = 发放点数 + 全部变动 */
export async function poolBalances(tx: Pick<JobTransaction, 'select'>, pools: Array<Pick<CAiPoolRow, 'id' | 'grantedMpt'>>): Promise<Map<string, number>> {
  const out = new Map(pools.map((p) => [p.id, p.grantedMpt]));
  if (!pools.length) return out;
  const sums = await tx.select({ poolId: cAiCreditMoves.poolId, sum: sql<string>`coalesce(sum(${cAiCreditMoves.amountMpt}), 0)::text` })
    .from(cAiCreditMoves).where(inArray(cAiCreditMoves.poolId, pools.map((p) => p.id))).groupBy(cAiCreditMoves.poolId);
  for (const s of sums) out.set(s.poolId, (out.get(s.poolId) ?? 0) + Number(s.sum));
  return out;
}

/** 挑池顺序:发起方 → 额度池类型 id(按位置);常驻补偿池不在里面,固定排最后 */
export async function pickOrder(tx: Pick<JobTransaction, 'select'>, initiator: Initiator): Promise<string[]> {
  const rows = await tx.select({ id: cAiPickOrders.poolTypeId }).from(cAiPickOrders)
    .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPickOrders.poolTypeId))
    .where(and(eq(cAiPickOrders.initiator, initiator), isNull(cAiPoolTypes.archivedAt)))
    .orderBy(asc(cAiPickOrders.position));
  return rows.map((r) => r.id);
}

/** 一个能用的额度池:池子、类型、余额、在挑池顺序里的位置(常驻补偿池排最后) */
export interface PoolOption { pool: CAiPoolRow; type: CAiPoolTypeRow; balanceMpt: number; rank: number }

/** 额度池类型能不能用于这个技能、这个模型(常驻补偿池能用于全部) */
export function poolTypeAllows(type: Pick<CAiPoolTypeRow, 'kind' | 'skills' | 'models'>, skill: string, modelKey?: string | null): boolean {
  if (type.kind === 'compensation') return true;
  if (!type.skills.includes(skill)) return false;
  return !type.models || !modelKey || type.models.includes(modelKey);
}

/**
 * 用户现在能用的额度池(先补发当期的套餐池),按挑池顺序排:在发起方的列表里的按列表位置,常驻补偿池最后;
 * 同一类有好几个(比如两个赠送池)先到期的在前,还分不出折后更便宜的在前。initiator 为空 = 列出全部(「我的额度」用)。
 */
export async function usablePools(tx: JobTransaction, userId: string, initiator: Initiator | null, now = new Date()): Promise<PoolOption[]> {
  await ensurePlanPools(tx, userId, now);
  const rows = await tx.select({ pool: cAiPools, type: cAiPoolTypes }).from(cAiPools)
    .innerJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiPools.poolTypeId))
    .where(and(eq(cAiPools.userId, userId), activeAt(now)));
  const order = initiator ? await pickOrder(tx, initiator) : null;
  const rankOf = (type: CAiPoolTypeRow) => type.kind === 'compensation' ? 10_000
    : order ? order.indexOf(type.id) : type.archivedAt ? 9_000 : type.sort;
  const balances = await poolBalances(tx, rows.map((r) => r.pool));
  return rows
    .map((r) => ({ pool: r.pool, type: r.type, balanceMpt: balances.get(r.pool.id) ?? 0, rank: rankOf(r.type) }))
    .filter((o) => o.rank >= 0 && (!order || o.type.kind === 'compensation' || !o.type.archivedAt))
    .sort((a, b) => a.rank - b.rank
      || (a.pool.expiresAt?.getTime() ?? Infinity) - (b.pool.expiresAt?.getTime() ?? Infinity)
      || a.pool.discountPermille - b.pool.discountPermille
      || a.pool.createdAt.getTime() - b.pool.createdAt.getTime());
}

// ---------- 挑池子 ----------

export interface PickInput {
  userId: string;
  initiator: Initiator;
  skill: string;
  modelKey?: string | null;
  /** 这次的标价点数(按售价、预估用量,没打折) */
  listMpt: number;
  modelDiscountPermille: number;
  /** 创作者指定的额度池(按类型选,同类有好几个时按挑池规则取);不在这次发起方的列表里、不能用于这个技能时改为自动挑 */
  poolTypeId?: string | null;
  /** 批量预检时,同一批前面的条目已经算在各个池子上的点数 */
  pending?: ReadonlyMap<string, number>;
  now?: Date;
}
export interface PoolPick { option: PoolOption; planDiscountPermille: number; chargeMpt: number }
export interface PickOutcome {
  picked: PoolPick | null;
  /** 没挑到时给创作者看的原因 */
  problem?: string;
  /** 余额不够时差多少点(按余额最多的那个池子算) */
  shortMpt?: number;
  /** 能用于这次的额度池(不管余额),给选择器和预检用 */
  eligible: PoolOption[];
  planDiscountPermille: number;
  /** 指定的额度池不能用,改为自动挑 */
  namedIgnored?: boolean;
}

/** 这次在某个额度池里要扣多少点(三个折扣乘完取整) */
export const chargeIn = (option: PoolOption, input: Pick<PickInput, 'listMpt' | 'modelDiscountPermille'>, planDiscountPermille: number) =>
  discounted(input.listMpt, input.modelDiscountPermille, option.pool.discountPermille, planDiscountPermille);

/**
 * 按发起方的挑池顺序挑一个额度池(ADR-085):在列表里、能用于这个技能和模型、余额够这次折后的点数,按顺序第一个。
 * 一笔只扣一个池子,不拆;余额是负数的池子不能再发起。创作者指定了池子就只看它(不能用时改为自动挑)。
 */
export async function pickPool(tx: JobTransaction, input: PickInput): Promise<PickOutcome> {
  const now = input.now ?? new Date();
  const plan = await userPlan(tx, input.userId);
  const planDiscountPermille = plan?.plan.discountPermille ?? 1000;
  const all = await usablePools(tx, input.userId, input.initiator, now);
  const eligible = all.filter((o) => poolTypeAllows(o.type, input.skill, input.modelKey));
  const left = (o: PoolOption) => o.balanceMpt - (input.pending?.get(o.pool.id) ?? 0);
  const fits = (o: PoolOption) => left(o) >= 0 && left(o) >= chargeIn(o, input, planDiscountPermille);
  let namedIgnored = false;
  if (input.poolTypeId) {
    const same = eligible.filter((o) => o.pool.poolTypeId === input.poolTypeId);
    const named = same.find(fits);
    if (named) return { picked: { option: named, planDiscountPermille, chargeMpt: chargeIn(named, input, planDiscountPermille) }, eligible, planDiscountPermille };
    if (same.length) {
      const best = [...same].sort((a, b) => left(b) - left(a))[0]!;
      const need = chargeIn(best, input, planDiscountPermille);
      return { picked: null, eligible, planDiscountPermille, shortMpt: Math.max(0, need - left(best)),
        problem: `所选的${best.type.name}余额不足：本次需要 ${formatPoints(need)}，余额 ${formatPoints(Math.max(0, left(best)))}；可以改为自动选择额度池` };
    }
    namedIgnored = true;
  }
  const hit = eligible.find(fits);
  if (hit) return { picked: { option: hit, planDiscountPermille, chargeMpt: chargeIn(hit, input, planDiscountPermille) }, eligible, planDiscountPermille, namedIgnored };
  if (!eligible.length) {
    return { picked: null, eligible, planDiscountPermille, namedIgnored, shortMpt: chargeIn0(input, planDiscountPermille),
      problem: plan ? `「${skillLabel(input.skill)}」没有可用的额度池，请联系管理员` : '你还没有可用的额度，请先开通创作者或联系管理员' };
  }
  const best = [...eligible].sort((a, b) => left(b) - left(a))[0]!;
  const need = chargeIn(best, input, planDiscountPermille);
  const reset = best.pool.source === 'plan' && best.pool.expiresAt ? '；套餐额度在下一期开始时重新发放' : '';
  return { picked: null, eligible, planDiscountPermille, namedIgnored, shortMpt: Math.max(0, need - left(best)),
    problem: `点数不足：本次需要 ${formatPoints(need)}，可用额度池中余额最多的是${best.type.name}（${formatPoints(Math.max(0, left(best)))}），单笔不拆分扣除${reset}` };
}
const chargeIn0 = (input: Pick<PickInput, 'listMpt' | 'modelDiscountPermille'>, plan: number) => discounted(input.listMpt, input.modelDiscountPermille, plan);

// ---------- 点数变动 ----------

/** 记一笔点数变动(amount 正负都可以) */
export async function moveCredits(tx: JobTransaction, move: { poolId: string; kind: CreditMoveKind; amountMpt: number; callId?: string | null; changeId?: string | null; note?: string | null }) {
  if (!Number.isSafeInteger(move.amountMpt)) throw new Error('点数变动必须是整数');
  if (move.amountMpt === 0 && move.kind !== 'hold') return;
  await tx.insert(cAiCreditMoves).values({ poolId: move.poolId, kind: move.kind, amountMpt: move.amountMpt,
    callId: move.callId ?? null, changeId: move.changeId ?? null, note: move.note ?? null });
}

/** 额度池现在还能不能收退还(没到期、没作废) */
export function poolOpen(pool: Pick<CAiPoolRow, 'expiresAt' | 'revokedAt'>, now = new Date()): boolean {
  return !pool.revokedAt && (!pool.expiresAt || pool.expiresAt > now);
}

/**
 * 退还预占的点数(未交付,ADR-084/085):退回原池子;原池子已经过期或因换套餐作废,整笔退进这位用户的常驻补偿池。
 * 返回退进了哪个池子。
 */
export async function refundHold(tx: JobTransaction, poolId: string, amountMpt: number, callId: string, now = new Date()): Promise<CAiPoolRow | null> {
  if (amountMpt <= 0) return null;
  const [pool] = await tx.select().from(cAiPools).where(eq(cAiPools.id, poolId));
  if (!pool) return null;
  if (poolOpen(pool, now)) {
    await moveCredits(tx, { poolId, kind: 'refund', amountMpt, callId, note: '渠道收了费、平台没取回产物，点数退回' });
    return pool;
  }
  const comp = await compensationPool(tx, pool.userId);
  await moveCredits(tx, { poolId: comp.id, kind: 'refund', amountMpt, callId, note: '原额度池已过期，退还进常驻补偿池' });
  return comp;
}
