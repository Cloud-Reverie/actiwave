/** ADR-042/W3:同库预占门面。所有金额写入先锁 global,不能在此事务中使用全局连接池。 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JobTransaction, GenerationExecution } from './jobs';
import { cBudgetControl, cBudgetWindows, cBudgetReservations, cBudgetAdjustments, cGenerationExecutions,
  cLlmBudgets, cLlmUsage, cLlmModels, cLlmProviders, cLlmRoutes, cProjects, roles, userRoles,
  type GenerationContext, type VideoPricing } from './schema';
import { LLM_BUDGET_PERIOD_VALUES } from './enums';

export type BudgetPeriod = typeof LLM_BUDGET_PERIOD_VALUES[number];
export class BudgetError extends Error { constructor(message: string, public readonly status = 503) { super(message); } }
/** 周期文案(错误信息直出给创作者,不能露 daily/weekly 枚举;窗口按 UTC,重置时刻折算北京时间) */
const PERIOD_LABEL: Record<BudgetPeriod, string> = { daily: '今日', weekly: '本周', monthly: '本月' };
const PERIOD_RESET: Record<BudgetPeriod, string> = { daily: '每日 08:00(北京时间)', weekly: '每周一 08:00(北京时间)', monthly: '每月 1 日 08:00(北京时间)' };
export function windowStart(period: BudgetPeriod, now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth(), d = now.getUTCDate();
  return new Date(Date.UTC(y, m, period === 'monthly' ? 1 : period === 'weekly' ? d - (now.getUTCDay() + 6) % 7 : d));
}
function windowEnd(period: BudgetPeriod, start: Date) {
  const end = new Date(start); if (period === 'monthly') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + (period === 'weekly' ? 7 : 1)); return end;
}
const EPOCH = new Date(0);
export async function lockBudget(tx: JobTransaction) {
  await tx.insert(cBudgetControl).values({ id: 'global' }).onConflictDoNothing();
  return (await tx.select().from(cBudgetControl).where(eq(cBudgetControl.id, 'global')).for('update'))[0]!;
}
function money(value: number | null | undefined): number {
  if (value == null || !Number.isSafeInteger(value) || value < 0) throw new BudgetError('模型缺少有效价格,请管理员配置后再生成');
  return value;
}
export type GenerationKind = 'image' | 'video' | 'audio';

/** 语音按字符计价(ADR-058):pricePromptMilli 记「每千字符」;没配时退回按次价 */
function speechCost(context: GenerationContext, characters: number): number {
  if (context.pricePromptMilli != null) return money(Math.ceil((money(characters) * money(context.pricePromptMilli)) / 1000));
  return money(context.pricePerCallMilli);
}

/** 视频计价输入:受理时按请求估,结算时按实际提交(appliedRequest)与渠道回报用量 */
export interface VideoBillingInput { durationSec?: number; resolution?: string; completionTokens?: number }

/** 各分辨率档的画面面积(像素),按 Seedance 官方算例反推:同一档不同比例的面积基本相同 */
const RESOLUTION_AREA: Record<string, number> = { '480p': 854 * 480, '720p': 1280 * 720, '768p': 1366 * 768, '1080p': 1920 * 1080, '2k': 2560 * 1440, '4k': 3840 * 2160 };
/** Seedance 类 token 估算:时长 × 宽 × 高 × 24 帧 ÷ 1024(火山方舟公布的算法) */
export function estimateVideoTokens(durationSec: number, resolution: string): number {
  const area = RESOLUTION_AREA[resolution.toLowerCase()];
  if (!area) throw new BudgetError(`无法估算分辨率 ${resolution} 的 token 用量,请管理员改成按秒计价`);
  return Math.ceil((durationSec * area * 24) / 1024);
}

function rateOf(pricing: VideoPricing, resolution: string | undefined): number {
  const entries = Object.entries(pricing.rates ?? {});
  if (!entries.length) throw new BudgetError('模型缺少有效价格,请管理员配置后再生成');
  // 没指定分辨率(旧请求):按最贵一档预占,宁多勿少
  if (!resolution) return Math.max(...entries.map(([, v]) => money(v)));
  const hit = entries.find(([k]) => k.toLowerCase() === resolution.toLowerCase());
  if (!hit) throw new BudgetError(`模型没有配置 ${resolution} 的价格,请管理员补上后再生成`);
  return money(hit[1]);
}

/** 按分辨率计价(ADR-078);没给分辨率时 token 估算按最大一档的面积 */
export function videoCost(pricing: VideoPricing, input: VideoBillingInput): number {
  const duration = input.durationSec;
  if (duration == null || !Number.isFinite(duration) || duration <= 0) throw new BudgetError('视频缺少时长,无法计费');
  const rate = rateOf(pricing, input.resolution);
  if (pricing.unit === 'second') return money(Math.ceil(rate * duration));
  if (pricing.unit !== 'mtoken') throw new BudgetError('模型计价方式无效,请管理员检查');
  let tokens = input.completionTokens;
  if (tokens == null || !Number.isFinite(tokens) || tokens <= 0) {
    const res = input.resolution ?? Object.keys(pricing.rates).sort((a, b) => (RESOLUTION_AREA[b.toLowerCase()] ?? 0) - (RESOLUTION_AREA[a.toLowerCase()] ?? 0))[0]!;
    tokens = estimateVideoTokens(duration, res);
  }
  return money(Math.ceil((tokens * rate) / 1_000_000));
}

export function quoteCost(context: GenerationContext, kind: 'chat' | GenerationKind, input?: { inputBytes: number; maxTokens?: number; characters?: number; video?: VideoBillingInput }) {
  if (kind === 'image') return money(context.pricePerImageMilli);
  if (kind === 'audio') return speechCost(context, input?.characters ?? 0);
  if (kind === 'video' && context.videoPricing) return videoCost(context.videoPricing, { ...input?.video, completionTokens: undefined });
  if (kind === 'video') return context.priceVideo6Milli != null || context.priceVideo10Milli != null
    ? Math.max(money(context.priceVideo6Milli), money(context.priceVideo10Milli)) : money(context.pricePerCallMilli);
  const prompt = money(context.pricePromptMilli), completion = money(context.priceCompletionMilli);
  if (!input || !input.maxTokens || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1) throw new BudgetError('聊天调用缺少输出上限,无法预估费用');
  return money(Math.ceil((input.inputBytes * prompt + input.maxTokens * completion) / 1000));
}

/** 受理时的视频计价输入:请求里的时长与分辨率 */
function requestedVideo(input: Record<string, unknown>): VideoBillingInput {
  return { durationSec: typeof input.durationSec === 'number' ? input.durationSec : undefined,
    resolution: typeof input.resolution === 'string' && input.resolution ? input.resolution : undefined };
}

export function generationActual(context: GenerationContext, kind: GenerationKind, input: Record<string, unknown>): number {
  if (kind === 'audio') {
    // 渠道回报的计费字符数(usage_characters)优先;没有时按受理时的文本长度
    const billed = (input.appliedRequest as { characters?: number } | undefined)?.characters;
    return speechCost(context, typeof billed === 'number' ? billed : textChars(input));
  }
  if (kind === 'video' && context.videoPricing) {
    // 实际提交的规格(降级后)优先,渠道回报的 token 用量优先于估算
    const applied = (input.appliedRequest ?? {}) as { durationSec?: number; resolution?: string; usage?: { completionTokens?: number } };
    const asked = requestedVideo(input);
    return videoCost(context.videoPricing, { durationSec: applied.durationSec ?? asked.durationSec,
      resolution: applied.resolution ?? asked.resolution, completionTokens: applied.usage?.completionTokens });
  }
  if (kind === 'image' || context.priceVideo6Milli == null && context.priceVideo10Milli == null) return quoteCost(context, kind);
  const duration = (input.appliedRequest as { durationSec?: number } | undefined)?.durationSec;
  if (duration !== 6 && duration !== 10) throw new BudgetError('旧视频缺少实际计费规格,费用需核对');
  return money(duration === 6 ? context.priceVideo6Milli : context.priceVideo10Milli);
}
export function chatActual(context: GenerationContext, usage?: { promptTokens: number; completionTokens: number }): number | null {
  if (!usage) return context.pricePromptMilli === 0 && context.priceCompletionMilli === 0 ? 0 : null;
  return money(Math.ceil((money(usage.promptTokens) * money(context.pricePromptMilli) + money(usage.completionTokens) * money(context.priceCompletionMilli)) / 1000));
}
const textChars = (input: Record<string, unknown>) => [...(typeof input.text === 'string' ? input.text : '')].length;

/**
 * 受理时冻结的模型与价格。modelId 是创作者在生成区选的模型(ADR-078,只认同模态、启用中的模型与渠道);
 * 不传时按 skill 路由。
 */
export async function resolveGenerationContext(tx: JobTransaction, skill: string, kind: GenerationKind, modelId?: string) {
  const usable = and(eq(cLlmModels.modality, kind), eq(cLlmModels.enabled, true), eq(cLlmProviders.enabled, true));
  const [row] = modelId
    ? await tx.select({ model: cLlmModels, provider: cLlmProviders }).from(cLlmModels)
      .innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
      .where(and(eq(cLlmModels.id, modelId), usable)).for('share')
    : await tx.select({ model: cLlmModels, provider: cLlmProviders }).from(cLlmRoutes)
      .innerJoin(cLlmModels, eq(cLlmModels.id, cLlmRoutes.modelId)).innerJoin(cLlmProviders, eq(cLlmProviders.id, cLlmModels.providerId))
      .where(and(eq(cLlmRoutes.skill, skill), usable)).for('share');
  const kindName = kind === 'image' ? '图片' : kind === 'audio' ? '语音' : '视频';
  if (!row) throw new BudgetError(modelId ? `所选${kindName}模型已停用或不存在,请换一个模型` : `skill "${skill}" 未配置可用的${kindName}模型路由`, modelId ? 400 : 503);
  const videoPricing = kind === 'video' ? row.model.videoPricing ?? null : null;
  const context: GenerationContext = { providerType: row.provider.type, baseUrl: row.provider.baseUrl, model: row.model.model,
    pricePerImageMilli: row.model.pricePerImageMilli, pricePerCallMilli: row.model.pricePerCallMilli,
    priceVideo6Milli: row.model.priceVideo6Milli, priceVideo10Milli: row.model.priceVideo10Milli,
    ...(kind === 'audio' ? { pricePromptMilli: row.model.pricePromptMilli } : {}),
    ...(videoPricing ? { videoPricing } : {}),
    priceVersion: `${row.model.id}:${row.model.pricePerImageMilli}:${row.model.pricePerCallMilli}:${row.model.priceVideo6Milli}:${row.model.priceVideo10Milli}${kind === 'audio' ? `:${row.model.pricePromptMilli}` : ''}${videoPricing ? `:${JSON.stringify(videoPricing)}` : ''}` };
  return { providerId: row.provider.id, modelId: row.model.id, context };
}

/** 窗口是可核对投影:旧无身份流水 + 受理时归属的调用账本。不把未知金额合并成零。 */
async function refreshWindow(tx: JobTransaction, w: typeof cBudgetWindows.$inferSelect) {
  const inflight = w.scopeKey === '@inflight';
  const end = inflight ? new Date('9999-01-01') : windowEnd(w.period, w.start);
  const userUsage = w.scope === 'user' ? sql`and u.user_id::text = ${w.scopeKey}` : sql``;
  const userReservation = w.scope === 'user' ? sql`and r.user_id::text = ${w.scopeKey}` : sql``;
  const [sum] = await tx.execute<{ spent: string; held: string; unknown: number }>(sql`
    SELECT
      (SELECT coalesce(sum(u.cost_milli),0) FROM c_llm_usage u WHERE u.operation_id IS NULL
        AND u.created_at >= ${w.start.toISOString()} AND u.created_at < ${end.toISOString()} ${userUsage}) +
      (SELECT coalesce(sum(r.actual_milli),0) FROM c_budget_reservations r WHERE r.status = 'settled'
        AND r.accepted_at >= ${w.start.toISOString()} AND r.accepted_at < ${end.toISOString()} ${userReservation}) AS spent,
      (SELECT coalesce(sum(r.held_milli),0) FROM c_budget_reservations r WHERE r.status IN ('held','needs_reconciliation')
        AND r.accepted_at >= ${w.start.toISOString()} AND r.accepted_at < ${end.toISOString()} ${userReservation}) AS held,
      (SELECT count(*)::int FROM c_budget_reservations r WHERE r.status IN ('held','needs_reconciliation') AND r.held_milli IS NULL
        AND r.accepted_at >= ${w.start.toISOString()} AND r.accepted_at < ${end.toISOString()} ${userReservation}) AS unknown
  `);
  const [updated] = await tx.update(cBudgetWindows).set({ spentMilli: inflight ? 0 : Number(sum!.spent), heldMilli: Number(sum!.held), unknownCount: sum!.unknown })
    .where(eq(cBudgetWindows.id, w.id)).returning();
  return updated!;
}
async function getWindow(tx: JobTransaction, scope: 'platform' | 'user', scopeKey: string, period: BudgetPeriod, start: Date) {
  await tx.insert(cBudgetWindows).values({ scope, scopeKey, period, start }).onConflictDoNothing();
  const [w] = await tx.select().from(cBudgetWindows).where(and(eq(cBudgetWindows.scope, scope), eq(cBudgetWindows.scopeKey, scopeKey), eq(cBudgetWindows.period, period), eq(cBudgetWindows.start, start))).for('update');
  return refreshWindow(tx, w!);
}
async function currentWindows(tx: JobTransaction, userId: string | null, at: Date) {
  const windows = [];
  for (const period of LLM_BUDGET_PERIOD_VALUES) {
    windows.push(await getWindow(tx, 'platform', '', period, windowStart(period, at)));
    if (userId) windows.push(await getWindow(tx, 'user', userId, period, windowStart(period, at)));
  }
  windows.push(await getWindow(tx, 'platform', '@inflight', 'daily', EPOCH));
  return windows;
}
async function applicable(tx: JobTransaction, userId: string | null) {
  const rows = await tx.select().from(cLlmBudgets).where(eq(cLlmBudgets.enabled, true)).orderBy(asc(cLlmBudgets.id)).for('share');
  const r = userId ? await tx.select({ key: roles.key }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, userId)) : [];
  const tier = r.some(i => i.key === 'creator') ? 'creator' : 'free';
  return rows.filter(row => row.scope === 'platform' || row.scope === 'user' && row.scopeKey === userId ||
    userId && row.scope === 'tier' && row.scopeKey === tier && !rows.some(u => u.scope === 'user' && u.scopeKey === userId && u.period === row.period));
}
export async function reserve(tx: JobTransaction, input: { operationId: string; userId?: string | null; projectId?: string | null;
  kind: 'chat' | GenerationKind; quote: number | null; pricing: GenerationContext | null; acceptedAt?: Date; legacy?: boolean; reason?: string }) {
  const control = await lockBudget(tx);
  const [existing] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, input.operationId));
  if (existing) return existing;
  if (!input.legacy) money(input.quote);
  const at = input.acceptedAt ?? new Date();
  const windows = await currentWindows(tx, input.userId ?? null, at);
  const rules = await applicable(tx, input.userId ?? null);
  let rejection: BudgetError | undefined;
  for (const rule of rules) {
    const w = windows.find(w => w.scope === (rule.scope === 'platform' ? 'platform' : 'user') && w.scopeKey === (rule.scope === 'platform' ? '' : input.userId) && w.period === rule.period)!;
    if (w.unknownCount || w.spentMilli + w.heldMilli + (input.quote ?? 0) > rule.limitMilli) rejection ??= new BudgetError(`${rule.scope === 'platform' ? '平台' : '个人'}${PERIOD_LABEL[rule.period]}额度不足(含在途预占),${PERIOD_RESET[rule.period]}重置;请核对用量或调整限额`, rule.scope === 'platform' ? 503 : 403);
  }
  const inflight = windows.at(-1)!;
  if (inflight.unknownCount || inflight.heldMilli + (input.quote ?? 0) > control.inflightLimitMilli) rejection ??= new BudgetError('平台在途金额已达上限或存在未知费用,请先核对');
  if (rejection && control.mode === 'enforce' && !input.legacy) throw rejection;
  const [row] = await tx.insert(cBudgetReservations).values({ operationId: input.operationId, userId: input.userId, projectId: input.projectId, kind: input.kind,
    heldMilli: input.quote, windowIds: windows.map(w => w.id), mode: control.mode, wouldReject: !!rejection, pricing: input.pricing,
    status: input.quote === null ? 'needs_reconciliation' : 'held', acceptedAt: at, reason: input.reason ?? (input.legacy ? '存量调用迁移,费用证据待核对' : rejection?.message) }).returning();
  for (const w of windows) await refreshWindow(tx, w);
  return row!;
}

/** 在受理事务里冻结价格和预占;旧任务的续查/转存只建立迁移记录,不受新额度拒绝。 */
export async function reserveGeneration(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind) {
  const [old] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, run.id));
  if (old) return run;
  const legacy = !!run.vendorTaskId || !!run.result || run.status === 'needs_reconciliation' || run.status === 'calling';
  let frozen = run.context ? { context: run.context, providerId: run.providerId, modelId: run.modelId } : null;
  if (!frozen && !legacy) frozen = await resolveGenerationContext(tx, String(run.input.skill), kind,
    typeof run.input.modelId === 'string' && run.input.modelId ? run.input.modelId : undefined);
  let quote: number | null = null;
  try { if (frozen) quote = quoteCost(frozen.context, kind, { inputBytes: 0, characters: textChars(run.input), video: requestedVideo(run.input) }); } catch (err) { if (!legacy) throw err; }
  const [project] = await tx.select({ id: cProjects.id, ownerId: cProjects.ownerId }).from(cProjects).where(eq(cProjects.id, run.projectId));
  await reserve(tx, { operationId: run.id, userId: project?.ownerId, projectId: project?.id, kind, quote, pricing: frozen?.context ?? null, legacy,
    acceptedAt: legacy ? run.createdAt : undefined });
  if (frozen && !run.context) {
    const [updated] = await tx.update(cGenerationExecutions).set(frozen).where(eq(cGenerationExecutions.id, run.id)).returning(); run = updated!;
  }
  if (run.result?.url && quote !== null && frozen) {
    try { await settle(tx, run.id, generationActual(frozen.context, kind, run.input)); }
    catch (error) { if (!(error instanceof BudgetError)) throw error; await markReservation(tx, run.id, 'needs_reconciliation', error.message); }
  }
  return run;
}
export async function settle(tx: JobTransaction, operationId: string, actualMilli: number, usage?: { promptTokens: number; completionTokens: number }) {
  money(actualMilli); await lockBudget(tx);
  const [r] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, operationId));
  if (!r) throw new BudgetError('调用没有预占记录,禁止旁路结算');
  if (r.status === 'settled') {
    const adjusted = await tx.select({ id: cBudgetAdjustments.id }).from(cBudgetAdjustments).where(eq(cBudgetAdjustments.operationId, operationId)).limit(1);
    if (r.actualMilli !== actualMilli && !adjusted.length) throw new BudgetError('同一调用的费用不一致,请通过对账调整', 409);
    return r;
  }
  if (r.status === 'released') throw new BudgetError('已释放的调用不能自动记费,请通过对账调整', 409);
  const [op] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, operationId));
  await tx.insert(cLlmUsage).values({ operationId, userId: r.userId, projectId: r.projectId, skill: String(op!.input.skill ?? ''), model: r.pricing?.model ?? op!.context?.model ?? 'unknown',
    promptTokens: usage?.promptTokens ?? 0, completionTokens: usage?.completionTokens ?? 0, costMilli: actualMilli }).onConflictDoNothing({ target: cLlmUsage.operationId });
  const [updated] = await tx.update(cBudgetReservations).set({ status: 'settled', actualMilli, updatedAt: new Date(), reason: actualMilli > (r.heldMilli ?? 0) ? '实际费用超过预估,已按实际入账' : null })
    .where(eq(cBudgetReservations.operationId, operationId)).returning();
  for (const id of r.windowIds) { const [w] = await tx.select().from(cBudgetWindows).where(eq(cBudgetWindows.id, id)); if (w) await refreshWindow(tx, w); }
  return updated!;
}
export async function markReservation(tx: JobTransaction, operationId: string, state: 'released' | 'needs_reconciliation', reason: string) {
  await lockBudget(tx);
  const [r] = await tx.update(cBudgetReservations).set({ status: state, reason, updatedAt: new Date() })
    .where(and(eq(cBudgetReservations.operationId, operationId), inArray(cBudgetReservations.status, ['held', 'needs_reconciliation']))).returning();
  if (r) for (const id of r.windowIds) { const [w] = await tx.select().from(cBudgetWindows).where(eq(cBudgetWindows.id, id)); if (w) await refreshWindow(tx, w); }
}
export async function reconcile(tx: JobTransaction, input: { operationId: string; actorId: string; actualMilli: number; reason: string; idempotencyKey: string }) {
  money(input.actualMilli); if (input.reason.trim().length < 3) throw new BudgetError('对账必须填写调整原因', 400);
  await lockBudget(tx);
  const [old] = await tx.select().from(cBudgetAdjustments).where(eq(cBudgetAdjustments.idempotencyKey, input.idempotencyKey));
  if (old) {
    if (old.operationId !== input.operationId || old.actualMilli !== input.actualMilli || old.reason !== input.reason || old.actorId !== input.actorId) throw new BudgetError('幂等键已用于其他调整', 409);
    return old;
  }
  const [r] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, input.operationId));
  if (!r) throw new BudgetError('调用预占不存在', 404);
  const [adjustment] = await tx.insert(cBudgetAdjustments).values({ ...input, previousMilli: r.actualMilli }).returning();
  // 对账只调整账本,不重放生成、不把未知产物伪装为成功。
  await tx.update(cBudgetReservations).set({ status: 'held' }).where(eq(cBudgetReservations.operationId, input.operationId));
  await settle(tx, input.operationId, input.actualMilli);
  await tx.update(cLlmUsage).set({ costMilli: input.actualMilli }).where(eq(cLlmUsage.operationId, input.operationId));
  await tx.update(cBudgetReservations).set({ reason: input.reason }).where(eq(cBudgetReservations.operationId, input.operationId));
  return adjustment!;
}
export async function budgetSnapshot(tx: JobTransaction, userId?: string) {
  const control = await lockBudget(tx);
  const windows = await currentWindows(tx, userId ?? null, new Date());
  const rules = userId ? await applicable(tx, userId) : await tx.select().from(cLlmBudgets).where(eq(cLlmBudgets.enabled, true));
  return { mode: control.mode, inflightLimitMilli: control.inflightLimitMilli, inflightHeldMilli: windows.at(-1)!.heldMilli,
    inflightUnknownCount: windows.at(-1)!.unknownCount,
    items: rules.map(r => {
      const w = windows.find(w => w.period === r.period && w.scope === (r.scope === 'platform' ? 'platform' : 'user') && w.scopeKey === (r.scope === 'platform' ? '' : userId));
      return { scope: r.scope, scopeKey: r.scopeKey, period: r.period, limitMilli: r.limitMilli, spentMilli: w?.spentMilli ?? null,
        heldMilli: w?.heldMilli ?? null, unknownCount: w?.unknownCount ?? null,
        availableMilli: w && !w.unknownCount ? Math.max(0, r.limitMilli - w.spentMilli - w.heldMilli) : null };
    }) };
}
