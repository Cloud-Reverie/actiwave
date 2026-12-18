/** ADR-042/W3:同库预占门面。所有金额写入先锁 global,不能在此事务中使用全局连接池。 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JobTransaction, GenerationExecution } from './jobs';
import { cAiChannels, cAiModels, cBudgetControl, cBudgetWindows, cBudgetReservations, cBudgetAdjustments, cGenerationExecutions,
  cLlmBudgets, cLlmUsage, cProjects, roles, userRoles,
  type CAiChannelRow, type CAiModelRow, type GenerationContext } from './schema';
import { costToCnyMilli, entryOf, priceAmount, PriceError, videoUsage, type PriceTable, type PriceUsage, type VideoBillingInput } from './price';
import { channelCooling, firstUsable, loadSkillPlan, modelUnavailable, namedModelProblem, type SkillModel } from './ai';
import { skillLabel, skillOf } from './skills';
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

/**
 * 按冻结的成本价目算钱(ADR-082):价目按渠道币种的微元记,预算按人民币毫元记,这里折过去。
 * 价目算不了(缺档、缺单位)时转成 BudgetError,调用方按受理失败或待核对处理。
 */
function costMilli(context: GenerationContext, usage: PriceUsage | (() => PriceUsage)): number {
  try {
    return money(costToCnyMilli(priceAmount(context.cost, typeof usage === 'function' ? usage() : usage), context.currency));
  } catch (err) {
    if (err instanceof PriceError) throw new BudgetError(err.message, err.status);
    throw err;
  }
}

/** 配音的计价用量(ADR-058):有每千字符价按字符,否则按次 */
function speechUsage(context: GenerationContext, characters: number): PriceUsage {
  return entryOf(context.cost, 'kchar') ? { chars: characters } : { calls: 1 };
}

export { estimateVideoTokens, videoUsage, type VideoBillingInput } from './price';

export function quoteCost(context: GenerationContext, kind: 'chat' | GenerationKind, input?: { inputBytes: number; maxTokens?: number; characters?: number; video?: VideoBillingInput }) {
  if (kind === 'image') return costMilli(context, { images: 1 });
  if (kind === 'audio') return costMilli(context, speechUsage(context, input?.characters ?? 0));
  if (kind === 'video') return costMilli(context, () => videoUsage(context.cost, { ...input?.video, completionTokens: undefined }));
  if (!input || !input.maxTokens || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1) throw new BudgetError('聊天调用缺少输出上限,无法预估费用');
  // 输入按字节数估 token(一个 token 至少一个字节,宁多勿少)
  return costMilli(context, { inputTokens: input.inputBytes, outputTokens: input.maxTokens });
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
    return costMilli(context, speechUsage(context, typeof billed === 'number' ? billed : textChars(input)));
  }
  if (kind === 'video') {
    // 实际提交的规格(降级后)优先,渠道回报的 token 用量优先于估算
    const applied = (input.appliedRequest ?? {}) as { durationSec?: number; resolution?: string; usage?: { completionTokens?: number } };
    const asked = requestedVideo(input);
    return costMilli(context, () => videoUsage(context.cost, { durationSec: applied.durationSec ?? asked.durationSec,
      resolution: applied.resolution ?? asked.resolution, completionTokens: applied.usage?.completionTokens }));
  }
  return quoteCost(context, kind);
}

/** 价目表里的单价全是 0(免费模型:渠道没回报用量也能记 0) */
const allFree = (table: PriceTable) => table.every((e) => (e.price ?? 0) === 0 && Object.values(e.tiers ?? {}).every((v) => v === 0));

export function chatActual(context: GenerationContext, usage?: { promptTokens: number; completionTokens: number }): number | null {
  if (!usage) return allFree(context.cost) ? 0 : null;
  return costMilli(context, { inputTokens: money(usage.promptTokens), outputTokens: money(usage.completionTokens) });
}
const textChars = (input: Record<string, unknown>) => [...(typeof input.text === 'string' ? input.text : '')].length;

/** 把模型和渠道冻结成调用上下文(server 受理和 agent 补冻结共用) */
export function freezeModel(model: CAiModelRow, channel: CAiChannelRow): GenerationContext {
  return { protocol: channel.protocol, baseUrl: channel.baseUrl, upstream: model.upstream, modelKey: model.key, channelId: channel.id,
    currency: channel.currency, cost: model.cost, costVersion: model.costVersion };
}

const KIND_NAME: Record<GenerationKind, string> = { image: '图片', audio: '语音', video: '视频' };

/**
 * 受理时定模型并冻结价格(ADR-082、ADR-083)。
 * modelKey 是创作者点名的模型(这一拍单独选的、作品默认、图片节点选的):要在技能的模型顺序里,并且是默认模型或开放给创作者;
 * 已下线、渠道冷却时不受理,也不换成别的,请创作者自己换。
 * 不点名时按技能的调用顺序(默认排第一)挑第一个能用的:没下线、渠道没在冷却。
 * (参数支不支持只在调用时换模型才看,受理时选中的模型按能力表降级,和以前一样。)
 */
export async function resolveGenerationContext(tx: JobTransaction, skill: string, kind: GenerationKind, modelKey?: string) {
  const plan = await loadSkillPlan(tx, skill, kind);
  let picked: SkillModel | null;
  if (modelKey) {
    const [row] = await tx.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(and(eq(cAiModels.key, modelKey), eq(cAiModels.modality, kind)));
    if (!row) throw new BudgetError(`所选${KIND_NAME[kind]}模型不存在,请换一个模型`, 400);
    const unavailable = modelUnavailable(row.model, row.channel);
    if (unavailable) throw new BudgetError(unavailable, channelCooling(row.channel) ? 503 : 400);
    const pickWith = skillOf(skill)?.pickWith;
    const problem = namedModelProblem(row.model, pickWith ? [plan, await loadSkillPlan(tx, pickWith, kind)] : [plan]);
    if (problem) throw new BudgetError(problem, 400);
    picked = row;
  } else {
    if (!plan.order.length) throw new BudgetError(`技能「${skillLabel(skill)}」还没有配置${KIND_NAME[kind]}模型,请管理员在后台「技能」里配置`, 503);
    picked = firstUsable(plan.order);
    if (!picked) throw new BudgetError(`技能「${skillLabel(skill)}」暂时没有可用的${KIND_NAME[kind]}模型,请稍后再试`, 503);
  }
  // 受理事务里锁住选中的模型和渠道,改价、下线等它提交
  await tx.select({ key: cAiModels.key }).from(cAiModels).innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
    .where(eq(cAiModels.key, picked.model.key)).for('share');
  return { channelId: picked.channel.id, modelKey: picked.model.key, context: freezeModel(picked.model, picked.channel) };
}

/**
 * 渠道确定没收下请求时换下一个模型(ADR-083):只换跟着技能默认走的调用(创作者点名的不换),
 * 按调用顺序挑排在后面、没试过、能用、支持这次参数的模型,按它重新报价、重新检查额度并改预占,执行记录改成新模型。
 * 没有能换的、或者新报价超出额度,返回 null,调用方照原来的失败处理。在调用方的事务里,执行记录已经锁住。
 */
export async function switchGenerationModel(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind,
  supports?: (m: SkillModel) => boolean): Promise<GenerationExecution | null> {
  if (typeof run.input.modelKey === 'string' && run.input.modelKey) return null;
  if (run.vendorTaskId || run.result) return null;
  const tried = new Set([...triedModels(run.input), ...(run.modelKey ? [run.modelKey] : [])]);
  const plan = await loadSkillPlan(tx, String(run.input.skill), kind);
  const next = firstUsable(plan.order, { supports, skip: tried });
  if (!next) return null;
  const context = freezeModel(next.model, next.channel);
  let quote: number;
  try { quote = quoteCost(context, kind, { inputBytes: 0, characters: textChars(run.input), video: requestedVideo(run.input) }); }
  catch (err) { if (err instanceof BudgetError) return null; throw err; }
  const reason = `渠道没收下请求,从「${run.context?.upstream ?? run.modelKey}」换到「${next.model.name}」`;
  if (!await requote(tx, run.id, quote, context, reason)) return null;
  const [updated] = await tx.update(cGenerationExecutions).set({ channelId: next.channel.id, modelKey: next.model.key, context,
    input: { ...run.input, triedModels: [...tried] }, updatedAt: new Date() }).where(eq(cGenerationExecutions.id, run.id)).returning();
  return updated ?? null;
}

/** 这次调用已经试过、渠道没收下的模型 */
export function triedModels(input: Record<string, unknown>): string[] {
  return Array.isArray(input.triedModels) ? input.triedModels.filter((k): k is string => typeof k === 'string') : [];
}

/** 换模型后按新报价改预占:额度检查和受理一样(扣掉这笔原来的预占再算),强制模式下超了不改、返回 false */
async function requote(tx: JobTransaction, operationId: string, quote: number, pricing: GenerationContext, reason: string): Promise<boolean> {
  const control = await lockBudget(tx);
  const [r] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, operationId));
  if (!r || r.status !== 'held') return false;
  const windows = await currentWindows(tx, r.userId ?? null, r.acceptedAt);
  const rejection = await limitRejection(tx, control, windows, r.userId ?? null, quote - (r.heldMilli ?? 0));
  if (rejection && control.mode === 'enforce') return false;
  await tx.update(cBudgetReservations).set({ heldMilli: quote, pricing, wouldReject: r.wouldReject || !!rejection, reason, updatedAt: new Date() })
    .where(eq(cBudgetReservations.operationId, operationId));
  for (const w of windows) await refreshWindow(tx, w);
  return true;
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
/** 再加 extra 毫元会不会超出平台、个人或在途上限;超了返回给创作者看的错误 */
async function limitRejection(tx: JobTransaction, control: typeof cBudgetControl.$inferSelect, windows: Array<typeof cBudgetWindows.$inferSelect>,
  userId: string | null, extra: number): Promise<BudgetError | undefined> {
  const rules = await applicable(tx, userId);
  let rejection: BudgetError | undefined;
  for (const rule of rules) {
    const w = windows.find(w => w.scope === (rule.scope === 'platform' ? 'platform' : 'user') && w.scopeKey === (rule.scope === 'platform' ? '' : userId) && w.period === rule.period)!;
    if (w.unknownCount || w.spentMilli + w.heldMilli + extra > rule.limitMilli) rejection ??= new BudgetError(`${rule.scope === 'platform' ? '平台' : '个人'}${PERIOD_LABEL[rule.period]}额度不足(含在途预占),${PERIOD_RESET[rule.period]}重置;请核对用量或调整限额`, rule.scope === 'platform' ? 503 : 403);
  }
  const inflight = windows.at(-1)!;
  if (inflight.unknownCount || inflight.heldMilli + extra > control.inflightLimitMilli) rejection ??= new BudgetError('平台在途金额已达上限或存在未知费用,请先核对');
  return rejection;
}
export async function reserve(tx: JobTransaction, input: { operationId: string; userId?: string | null; projectId?: string | null;
  kind: 'chat' | GenerationKind; quote: number | null; pricing: GenerationContext | null; acceptedAt?: Date; legacy?: boolean; reason?: string }) {
  const control = await lockBudget(tx);
  const [existing] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, input.operationId));
  if (existing) return existing;
  if (!input.legacy) money(input.quote);
  const at = input.acceptedAt ?? new Date();
  const windows = await currentWindows(tx, input.userId ?? null, at);
  const rejection = await limitRejection(tx, control, windows, input.userId ?? null, input.quote ?? 0);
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
  let frozen = run.context ? { context: run.context, channelId: run.channelId, modelKey: run.modelKey } : null;
  if (!frozen && !legacy) frozen = await resolveGenerationContext(tx, String(run.input.skill), kind,
    typeof run.input.modelKey === 'string' && run.input.modelKey ? run.input.modelKey : undefined);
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
  await tx.insert(cLlmUsage).values({ operationId, userId: r.userId, projectId: r.projectId, skill: String(op!.input.skill ?? ''), model: r.pricing?.upstream ?? op!.context?.upstream ?? 'unknown',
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
