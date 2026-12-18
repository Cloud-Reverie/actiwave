/**
 * 预占、结算与额度(ADR-042/W3,ADR-084 起记在账本 c_ai_ledger)。所有金额写入先锁 global,不能在此事务中使用全局连接池。
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';
import type { JobTransaction, GenerationExecution } from './jobs';
import { cAiAdjustments, cAiChannels, cAiLedger, cAiModels, cAssets, cBudgetControl, cGenerationExecutions,
  cLlmBudgets, cProjects, roles, userRoles,
  type CAiChannelRow, type CAiModelRow, type GenerationContext, type LedgerUsage } from './schema';
import { cnyMilliToMicro, costToCnyMilli, entryOf, priceAmount, PriceError, videoUsage, type PriceTable, type PriceUsage, type VideoBillingInput } from './price';
import { channelCooling, firstUsable, loadSkillPlan, modelUnavailable, namedModelProblem, type SkillModel } from './ai';
import { skillLabel, skillOf } from './skills';
import { LLM_BUDGET_PERIOD_VALUES, type AI_CALL_ORIGIN_VALUES } from './enums';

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
export async function lockBudget(tx: JobTransaction) {
  await tx.insert(cBudgetControl).values({ id: 'global' }).onConflictDoNothing();
  return (await tx.select().from(cBudgetControl).where(eq(cBudgetControl.id, 'global')).for('update'))[0]!;
}
function money(value: number | null | undefined): number {
  if (value == null || !Number.isSafeInteger(value) || value < 0) throw new BudgetError('模型缺少有效价格,请管理员配置后再生成');
  return value;
}
export type GenerationKind = 'image' | 'video' | 'audio';

/** 一笔成本:人民币毫元(额度和统计用)、渠道币种微元(和渠道账单对)、计价用量 */
export interface Cost { milli: number; micro: number; usage: LedgerUsage }

/**
 * 按冻结的成本价目算钱(ADR-082):价目按渠道币种的微元记,预算按人民币毫元记,这里折过去。
 * 价目算不了(缺档、缺单位)时转成 BudgetError,调用方按受理失败或待核对处理。
 */
function priced(context: GenerationContext, usage: PriceUsage | (() => PriceUsage), extra: Partial<LedgerUsage> = {}): Cost {
  try {
    const u = typeof usage === 'function' ? usage() : usage;
    const micro = priceAmount(context.cost, u);
    return { milli: money(costToCnyMilli(micro, context.currency)), micro, usage: { ...u, ...extra } };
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
  if (kind === 'image') return priced(context, { images: 1 }).milli;
  if (kind === 'audio') return priced(context, speechUsage(context, input?.characters ?? 0)).milli;
  if (kind === 'video') return priced(context, () => videoUsage(context.cost, { ...input?.video, completionTokens: undefined })).milli;
  if (!input || !input.maxTokens || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1) throw new BudgetError('聊天调用缺少输出上限,无法预估费用');
  // 输入按字节数估 token(一个 token 至少一个字节,宁多勿少)
  return priced(context, { inputTokens: input.inputBytes, outputTokens: input.maxTokens }).milli;
}

/** 受理时的视频计价输入:请求里的时长与分辨率 */
function requestedVideo(input: Record<string, unknown>): VideoBillingInput {
  return { durationSec: typeof input.durationSec === 'number' ? input.durationSec : undefined,
    resolution: typeof input.resolution === 'string' && input.resolution ? input.resolution : undefined };
}

/** 生成调用的实际成本:配音按渠道回报的字符数,视频按实际提交的规格和渠道回报的 token,图片按张 */
export function generationCost(context: GenerationContext, kind: GenerationKind, input: Record<string, unknown>): Cost {
  if (kind === 'audio') {
    // 渠道回报的计费字符数(usage_characters)优先;没有时按受理时的文本长度
    const billed = (input.appliedRequest as { characters?: number } | undefined)?.characters;
    return priced(context, speechUsage(context, typeof billed === 'number' ? billed : textChars(input)));
  }
  if (kind === 'video') {
    // 实际提交的规格(降级后)优先,渠道回报的 token 用量优先于估算
    const applied = (input.appliedRequest ?? {}) as { durationSec?: number; resolution?: string; usage?: { completionTokens?: number } };
    const asked = requestedVideo(input);
    const durationSec = applied.durationSec ?? asked.durationSec, resolution = applied.resolution ?? asked.resolution;
    return priced(context, () => videoUsage(context.cost, { durationSec, resolution, completionTokens: applied.usage?.completionTokens }),
      { durationSec, resolution });
  }
  return priced(context, { images: 1 });
}
export function generationActual(context: GenerationContext, kind: GenerationKind, input: Record<string, unknown>): number {
  return generationCost(context, kind, input).milli;
}

/** 价目表里的单价全是 0(免费模型:渠道没回报用量也能记 0) */
const allFree = (table: PriceTable) => table.every((e) => (e.price ?? 0) === 0 && Object.values(e.tiers ?? {}).every((v) => v === 0));

/** 文本调用的实际成本;渠道没回报用量(又不是免费模型)返回 null,调用方转待核对 */
export function chatCost(context: GenerationContext, usage?: { promptTokens: number; completionTokens: number }): Cost | null {
  if (!usage) return allFree(context.cost) ? { milli: 0, micro: 0, usage: {} } : null;
  return priced(context, { inputTokens: money(usage.promptTokens), outputTokens: money(usage.completionTokens) });
}
export function chatActual(context: GenerationContext, usage?: { promptTokens: number; completionTokens: number }): number | null {
  return chatCost(context, usage)?.milli ?? null;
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
async function requote(tx: JobTransaction, callId: string, quote: number, context: GenerationContext, reason: string): Promise<boolean> {
  const control = await lockBudget(tx);
  const [r] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, callId));
  if (!r || r.status !== 'held') return false;
  const rejection = await limitRejection(tx, control, r.payerId, r.acceptedAt, quote - (r.estimatedMilli ?? 0));
  if (rejection && control.mode === 'enforce') return false;
  await tx.update(cAiLedger).set({ estimatedMilli: quote, ...frozenColumns(context), wouldReject: r.wouldReject || !!rejection, reason, updatedAt: new Date() })
    .where(eq(cAiLedger.callId, callId));
  return true;
}

/** 账本行里跟着模型走的列(受理和换模型时写) */
const frozenColumns = (context: GenerationContext | null) => context
  ? { modelKey: context.modelKey, channelId: context.channelId, upstream: context.upstream, currency: context.currency, costVersion: context.costVersion }
  : {};

// ---------- 额度检查(ADR-084:直接从账本求和,不再有窗口投影) ----------

/** 还没定的状态:预占中(含渠道已出结果、正在取回)和待核对,按预估成本占着额度 */
const OPEN = sql`('held', 'needs_reconciliation')`;
interface Totals { spent: number; held: number; unknown: number }
/**
 * 一个时间段里平台和某个付款人的用量:平台的已用含未交付(成本照记),创作者的已用只算已结算(未交付不向创作者收);
 * 预占按预估成本;预估为空(旧调用价格缺失)的笔数单独数,有这种笔数就不受理新的。
 */
async function totals(tx: JobTransaction, payerId: string | null, from: Date, to: Date): Promise<{ platform: Totals; payer: Totals }> {
  const [row] = await tx.execute<{ p_spent: string; p_held: string; p_unknown: number; u_spent: string; u_held: string; u_unknown: number }>(sql`
    select
      coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0)::text as p_spent,
      coalesce(sum(estimated_milli) filter (where status in ${OPEN}), 0)::text as p_held,
      (count(*) filter (where status in ${OPEN} and estimated_milli is null))::int as p_unknown,
      coalesce(sum(cost_milli) filter (where payer_id = ${payerId} and status = 'settled'), 0)::text as u_spent,
      coalesce(sum(estimated_milli) filter (where payer_id = ${payerId} and status in ${OPEN}), 0)::text as u_held,
      (count(*) filter (where payer_id = ${payerId} and status in ${OPEN} and estimated_milli is null))::int as u_unknown
    from c_ai_ledger where accepted_at >= ${from.toISOString()} and accepted_at < ${to.toISOString()}`);
  return { platform: { spent: Number(row!.p_spent), held: Number(row!.p_held), unknown: row!.p_unknown },
    payer: { spent: Number(row!.u_spent), held: Number(row!.u_held), unknown: row!.u_unknown } };
}
/** 平台在途:所有还没定的调用的预估成本合计,不分日期 */
async function inflight(tx: JobTransaction): Promise<{ held: number; unknown: number }> {
  const [row] = await tx.execute<{ held: string; unknown: number }>(sql`
    select coalesce(sum(estimated_milli), 0)::text as held, (count(*) filter (where estimated_milli is null))::int as unknown
    from c_ai_ledger where status in ${OPEN}`);
  return { held: Number(row!.held), unknown: row!.unknown };
}
interface Usage { period: BudgetPeriod; platform: Totals; payer: Totals }
async function periodUsage(tx: JobTransaction, payerId: string | null, at: Date): Promise<Usage[]> {
  const out: Usage[] = [];
  for (const period of LLM_BUDGET_PERIOD_VALUES) {
    const start = windowStart(period, at);
    out.push({ period, ...await totals(tx, payerId, start, windowEnd(period, start)) });
  }
  return out;
}
async function applicable(tx: JobTransaction, userId: string | null) {
  const rows = await tx.select().from(cLlmBudgets).where(eq(cLlmBudgets.enabled, true)).orderBy(asc(cLlmBudgets.id)).for('share');
  const r = userId ? await tx.select({ key: roles.key }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, userId)) : [];
  const tier = r.some(i => i.key === 'creator') ? 'creator' : 'free';
  return rows.filter(row => row.scope === 'platform' || row.scope === 'user' && row.scopeKey === userId ||
    userId && row.scope === 'tier' && row.scopeKey === tier && !rows.some(u => u.scope === 'user' && u.scopeKey === userId && u.period === row.period));
}
/** 再加 extra 毫元会不会超出平台、个人或在途上限;超了返回给创作者看的错误 */
async function limitRejection(tx: JobTransaction, control: typeof cBudgetControl.$inferSelect, payerId: string | null, at: Date,
  extra: number): Promise<BudgetError | undefined> {
  const rules = await applicable(tx, payerId);
  const usage = rules.length ? await periodUsage(tx, payerId, at) : [];
  let rejection: BudgetError | undefined;
  for (const rule of rules) {
    const t = usage.find(u => u.period === rule.period)![rule.scope === 'platform' ? 'platform' : 'payer'];
    if (t.unknown || t.spent + t.held + extra > rule.limitMilli) rejection ??= new BudgetError(`${rule.scope === 'platform' ? '平台' : '个人'}${PERIOD_LABEL[rule.period]}额度不足(含在途预占),${PERIOD_RESET[rule.period]}重置;请核对用量或调整限额`, rule.scope === 'platform' ? 503 : 403);
  }
  const live = await inflight(tx);
  if (live.unknown || live.held + extra > control.inflightLimitMilli) rejection ??= new BudgetError('平台在途金额已达上限或存在未知费用,请先核对');
  return rejection;
}

// ---------- 记账 ----------

export type CallOrigin = typeof AI_CALL_ORIGIN_VALUES[number];
export interface ReserveInput {
  callId: string;
  /** 付款人(= 发起人;平台自己发起的为空) */
  payerId?: string | null;
  initiatorId?: string | null;
  projectId?: string | null;
  skill: string;
  kind: 'chat' | GenerationKind;
  origin?: CallOrigin;
  originRef?: string | null;
  quote: number | null;
  context: GenerationContext | null;
  acceptedAt?: Date;
  legacy?: boolean;
  reason?: string;
}
/** 受理:先锁、查额度,再在账本写一行预占。同一调用重复受理返回已有的一行 */
export async function reserve(tx: JobTransaction, input: ReserveInput) {
  const control = await lockBudget(tx);
  const [existing] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, input.callId));
  if (existing) return existing;
  if (!input.legacy) money(input.quote);
  const at = input.acceptedAt ?? new Date();
  const payerId = input.payerId ?? null;
  const rejection = await limitRejection(tx, control, payerId, at, input.quote ?? 0);
  if (rejection && control.mode === 'enforce' && !input.legacy) throw rejection;
  const [row] = await tx.insert(cAiLedger).values({ callId: input.callId, payerId, initiatorId: input.initiatorId ?? payerId, projectId: input.projectId ?? null,
    skill: input.skill, kind: input.kind, origin: input.origin ?? 'manual', originRef: input.originRef ?? null, ...frozenColumns(input.context),
    estimatedMilli: input.quote, mode: control.mode, wouldReject: !!rejection,
    status: input.quote === null ? 'needs_reconciliation' : 'held', acceptedAt: at,
    reason: input.reason ?? (input.legacy ? '存量调用迁移,费用证据待核对' : rejection?.message) }).returning();
  return row!;
}

/** 生成调用的发起人和来源:发起人是建资产的人(旧资产没记就是作品主人);批量受理的带批次键 */
async function generationOwner(tx: JobTransaction, run: GenerationExecution) {
  const [asset] = run.assetId ? await tx.select({ createdBy: cAssets.createdBy }).from(cAssets).where(eq(cAssets.id, run.assetId)) : [];
  const [project] = await tx.select({ id: cProjects.id, ownerId: cProjects.ownerId }).from(cProjects).where(eq(cProjects.id, run.projectId));
  const batchKey = typeof run.input.batchKey === 'string' && run.input.batchKey ? run.input.batchKey : null;
  return { payerId: asset?.createdBy ?? project?.ownerId ?? null, projectId: project?.id ?? null,
    origin: (batchKey ? 'batch' : 'manual') as CallOrigin, originRef: batchKey };
}

/** 在受理事务里冻结价格和预占;旧任务的续查/转存只建立迁移记录,不受新额度拒绝。 */
export async function reserveGeneration(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind) {
  const [old] = await tx.select({ id: cAiLedger.id }).from(cAiLedger).where(eq(cAiLedger.callId, run.id));
  if (old) return run;
  const legacy = !!run.vendorTaskId || !!run.result || run.status === 'needs_reconciliation' || run.status === 'calling';
  let frozen = run.context ? { context: run.context, channelId: run.channelId, modelKey: run.modelKey } : null;
  if (!frozen && !legacy) frozen = await resolveGenerationContext(tx, String(run.input.skill), kind,
    typeof run.input.modelKey === 'string' && run.input.modelKey ? run.input.modelKey : undefined);
  let quote: number | null = null;
  try { if (frozen) quote = quoteCost(frozen.context, kind, { inputBytes: 0, characters: textChars(run.input), video: requestedVideo(run.input) }); } catch (err) { if (!legacy) throw err; }
  const owner = await generationOwner(tx, run);
  await reserve(tx, { callId: run.id, ...owner, skill: String(run.input.skill ?? ''), kind, quote, context: frozen?.context ?? null, legacy,
    acceptedAt: legacy ? run.createdAt : undefined });
  if (frozen && !run.context) {
    const [updated] = await tx.update(cGenerationExecutions).set(frozen).where(eq(cGenerationExecutions.id, run.id)).returning(); run = updated!;
  }
  if (run.result?.url && quote !== null && frozen) {
    try {
      const cost = generationCost(frozen.context, kind, run.input);
      if (run.status === 'succeeded') await settle(tx, run.id, cost.milli, cost); else await recordCost(tx, run.id, cost.milli, cost);
    } catch (error) { if (!(error instanceof BudgetError)) throw error; await markReservation(tx, run.id, 'needs_reconciliation', error.message); }
  }
  return run;
}

/** 结算时可以一起写的:渠道币种原值和实际用量 */
export interface CostDetail { micro?: number; usage?: LedgerUsage }

/**
 * 渠道已经出结果、产物还没存好(取回中):先把实际成本和用量记上,状态仍是预占,产物存好才结算(ADR-084:只在创作者拿到结果时扣)。
 * 已经定了的行不动。
 */
export async function recordCost(tx: JobTransaction, callId: string, milli: number, detail: CostDetail = {}) {
  money(milli); await lockBudget(tx);
  await tx.update(cAiLedger).set({ costMilli: milli, costMicro: detail.micro ?? null, usage: detail.usage ?? null, updatedAt: new Date() })
    .where(and(eq(cAiLedger.callId, callId), inArray(cAiLedger.status, ['held', 'needs_reconciliation'])));
}

export async function settle(tx: JobTransaction, callId: string, milli: number, detail: CostDetail = {}) {
  money(milli); await lockBudget(tx);
  const [r] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, callId));
  if (!r) throw new BudgetError('调用没有预占记录,禁止旁路结算');
  if (r.status === 'settled') {
    const adjusted = await tx.select({ id: cAiAdjustments.id }).from(cAiAdjustments).where(eq(cAiAdjustments.callId, callId)).limit(1);
    if (r.costMilli !== milli && !adjusted.length) throw new BudgetError('同一调用的费用不一致,请通过对账调整', 409);
    return r;
  }
  // 按未交付退还之后又取回来了:产物照样交给创作者,不补扣,成本不变,只加一句说明
  if (r.status === 'undelivered') {
    const [kept] = await tx.update(cAiLedger).set({ reason: `${r.reason ? `${r.reason}；` : ''}退还后取回成功，不再扣费`, updatedAt: new Date() })
      .where(eq(cAiLedger.callId, callId)).returning();
    return kept!;
  }
  if (r.status === 'released') throw new BudgetError('已释放的调用不能自动记费,请通过对账调整', 409);
  const [updated] = await tx.update(cAiLedger).set({ status: 'settled', costMilli: milli,
    costMicro: detail.micro ?? (r.costMilli === milli ? r.costMicro : null), usage: detail.usage ?? r.usage,
    settledAt: new Date(), updatedAt: new Date(), reason: milli > (r.estimatedMilli ?? 0) ? '实际费用超过预估,已按实际入账' : null })
    .where(eq(cAiLedger.callId, callId)).returning();
  return updated!;
}

/**
 * 调用没结算就结束:released 释放(没发生费用)、needs_reconciliation 待核对(结果不明,预占不放)、
 * undelivered 未交付(渠道收了费、平台没取回产物:成本照记,不向创作者收)。只改还没定的行。
 * 未交付要有实际成本;成本没记上(价目算不了)的转待核对。
 */
export async function markReservation(tx: JobTransaction, callId: string, state: 'released' | 'needs_reconciliation' | 'undelivered', reason: string) {
  await lockBudget(tx);
  let next: typeof state = state;
  if (state === 'undelivered') {
    const [r] = await tx.select({ costMilli: cAiLedger.costMilli }).from(cAiLedger).where(eq(cAiLedger.callId, callId));
    if (r?.costMilli == null) next = 'needs_reconciliation';
  }
  await tx.update(cAiLedger).set({ status: next, reason, updatedAt: new Date(), ...(next === 'undelivered' ? { settledAt: new Date() } : {}) })
    .where(and(eq(cAiLedger.callId, callId), inArray(cAiLedger.status, ['held', 'needs_reconciliation'])));
}

export type ReconcileOutcome = 'settled' | 'released' | 'undelivered';
export interface ReconcileInput { callId: string; actorId: string; outcome: ReconcileOutcome; costMilli: number; reason: string; idempotencyKey: string }
/**
 * 人工核对(只调账本,不重放生成、不把未知产物伪装为成功):
 * settled 渠道已成功,按实际成本结算;released 渠道没扣费,释放(成本 0);undelivered 渠道扣了费但拿不到产物(成本照记,不向创作者收)。
 */
export async function reconcile(tx: JobTransaction, input: ReconcileInput) {
  const cost = input.outcome === 'released' ? 0 : input.costMilli;
  money(cost); if (input.reason.trim().length < 3) throw new BudgetError('核对必须填写原因', 400);
  await lockBudget(tx);
  const [old] = await tx.select().from(cAiAdjustments).where(eq(cAiAdjustments.idempotencyKey, input.idempotencyKey));
  if (old) {
    if (old.callId !== input.callId || old.costMilli !== cost || old.outcome !== input.outcome || old.reason !== input.reason || old.actorId !== input.actorId) throw new BudgetError('幂等键已用于其他调整', 409);
    return old;
  }
  const [r] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, input.callId)).for('update');
  if (!r) throw new BudgetError('调用的账本记录不存在', 404);
  const [adjustment] = await tx.insert(cAiAdjustments).values({ callId: input.callId, actorId: input.actorId, idempotencyKey: input.idempotencyKey,
    outcome: input.outcome, reason: input.reason, previousStatus: r.status, previousMilli: r.costMilli, costMilli: cost }).returning();
  await tx.update(cAiLedger).set({ status: input.outcome, costMilli: cost, costMicro: r.currency ? cnyMilliToMicro(cost, r.currency) : null,
    reason: input.reason, settledAt: new Date(), updatedAt: new Date() }).where(eq(cAiLedger.callId, input.callId));
  return adjustment!;
}

export async function budgetSnapshot(tx: JobTransaction, userId?: string) {
  const control = await lockBudget(tx);
  const usage = await periodUsage(tx, userId ?? null, new Date());
  const live = await inflight(tx);
  const rules = userId ? await applicable(tx, userId) : await tx.select().from(cLlmBudgets).where(eq(cLlmBudgets.enabled, true));
  return { mode: control.mode, inflightLimitMilli: control.inflightLimitMilli, inflightHeldMilli: live.held, inflightUnknownCount: live.unknown,
    items: rules.map(r => {
      const own = r.scope === 'platform' || r.scopeKey === userId;
      const t = own ? usage.find(u => u.period === r.period)![r.scope === 'platform' ? 'platform' : 'payer'] : null;
      return { scope: r.scope, scopeKey: r.scopeKey, period: r.period, limitMilli: r.limitMilli, spentMilli: t?.spent ?? null,
        heldMilli: t?.held ?? null, unknownCount: t?.unknown ?? null,
        availableMilli: t && !t.unknown ? Math.max(0, r.limitMilli - t.spent - t.held) : null };
    }) };
}

// ---------- 按天汇总 ----------

const USAGE_DAILY_LOCK = 0x41_49_44_31; // 'AID1'
/** 汇总重算时回看的余量:和重算并发提交的账本改动也会被下一次带上 */
const REFRESH_OVERLAP_MS = 10 * 60_000;

/**
 * 把有改动的日子整天从账本重算进 c_ai_usage_daily(ADR-084)。按受理时间的 UTC 日期归日;
 * 看哪些账本行在上次重算之后改过(留 10 分钟余量),汇总表空着就全部重算。幂等,有库级锁,并发调用只有一个在算。
 * days 给了就只重算这几天(核对后立刻刷新那一天)。返回重算的天数。
 */
export async function refreshUsageDaily(db: Pick<ActiwaveDb, 'transaction'>, opts: { days?: string[] } = {}): Promise<number> {
  return db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${USAGE_DAILY_LOCK}) as locked`);
    if (!lock?.locked) return 0;
    let days = opts.days;
    if (!days) {
      const [last] = await tx.execute<{ at: string | null }>(sql`select max(refreshed_at)::text as at from c_ai_usage_daily`);
      const since = last?.at ? new Date(new Date(last.at).getTime() - REFRESH_OVERLAP_MS).toISOString() : null;
      const rows = await tx.execute<{ day: string }>(since
        ? sql`select distinct (accepted_at at time zone 'UTC')::date::text as day from c_ai_ledger where updated_at >= ${since}`
        : sql`select distinct (accepted_at at time zone 'UTC')::date::text as day from c_ai_ledger`);
      days = [...rows].map((r) => r.day);
    }
    if (!days.length) return 0;
    const list = sql.join(days.map((d) => sql`${d}::date`), sql`, `);
    await tx.execute(sql`delete from c_ai_usage_daily where day in (${list})`);
    await tx.execute(sql`
      insert into c_ai_usage_daily (id, day, payer_id, project_id, skill, kind, model_key, channel_id, origin,
        calls, settled, released, undelivered, pending, cost_milli, charged_milli, undelivered_milli, held_milli, refreshed_at)
      select gen_random_uuid(), (accepted_at at time zone 'UTC')::date, payer_id, project_id, skill, kind, model_key, channel_id, origin,
        count(*)::int,
        (count(*) filter (where status = 'settled'))::int,
        (count(*) filter (where status = 'released'))::int,
        (count(*) filter (where status = 'undelivered'))::int,
        (count(*) filter (where status in ${OPEN}))::int,
        coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0),
        coalesce(sum(cost_milli) filter (where status = 'settled'), 0),
        coalesce(sum(cost_milli) filter (where status = 'undelivered'), 0),
        coalesce(sum(estimated_milli) filter (where status in ${OPEN}), 0),
        now()
      from c_ai_ledger
      where (accepted_at at time zone 'UTC')::date in (${list})
      group by 2, 3, 4, 5, 6, 7, 8, 9`);
    return days.length;
  });
}
