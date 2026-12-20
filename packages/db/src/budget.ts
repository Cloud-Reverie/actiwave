/**
 * 预占、结算与额度(ADR-042/W3;ADR-084 起记在账本 c_ai_ledger;ADR-085 起扣点数、按发起方挑额度池、平台保险丝按发起方分)。
 * 所有金额写入先锁 c_ai_control(lockBudget),不能在此事务中使用全局连接池。
 *
 * 一笔调用两套数:成本(人民币毫元,平台保险丝和对账用)和点数(千分之一点,扣创作者的额度池)。
 * 受理时按售价和预估用量算标价点数,乘模型、额度池、套餐三个折扣得预占点数;结算按实际用量重算,
 * 点数的变动按「这次调用在池子上的净额」补齐(chargeTo),重复执行不会多扣多退。
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';
import type { JobTransaction, GenerationExecution } from './jobs';
import { cAiAdjustments, cAiChannels, cAiCreditMoves, cAiFuseTrips, cAiLedger, cAiModels, cAiPools, cAiPoolTypes, cAssets, cGenerationExecutions, cProjects,
  type CAiChannelRow, type CAiControlRow, type CAiLedgerRow, type CAiModelRow, type GenerationContext, type LedgerUsage } from './schema';
import { cnyMilliToMicro, cnyMilliToMpt, costToCnyMilli, discounted, entryOf, formatPoints, priceAmount, PriceError, speechBillingChars, videoUsage,
  type PriceTable, type PriceUsage, type VideoBillingInput } from './price';
import { channelCooling, firstUsable, loadSkillPlan, modelDiscount, modelUnavailable, namedModelProblem, type SkillModel } from './ai';
import { initiatorOf, lockControl, moveCredits, periodWindow, pickPool, poolBalances, poolTypeAllows, refundHold,
  type CreditMoveKind, type Initiator, type PoolPeriod } from './credits';
import { skillLabel, skillOf } from './skills';
import type { AI_CALL_ORIGIN_VALUES, AI_FUSE_VALUES } from './enums';

export type BudgetPeriod = PoolPeriod;
export type Fuse = typeof AI_FUSE_VALUES[number];
/**
 * 给创作者看的受理失败。code:credits 点数不够或没有可用的额度池(short_mpt 差多少点)、fuse 平台保险丝(fuse 是哪一道)。
 */
export class BudgetError extends Error {
  constructor(message: string, public readonly status = 503, public readonly code?: 'credits' | 'fuse', public readonly detail: { fuse?: Fuse; shortMpt?: number } = {}) { super(message); }
}
/** 一期的开始(UTC 零点换期),和额度池的周期同一个算法 */
export function windowStart(period: BudgetPeriod, now = new Date()) { return periodWindow(period, now).start; }
/** 锁住平台开关(c_ai_control);所有金额决策先锁它 */
export const lockBudget = lockControl;
function money(value: number | null | undefined): number {
  if (value == null || !Number.isSafeInteger(value) || value < 0) throw new BudgetError('模型缺少有效价格,请管理员配置后再生成');
  return value;
}
export type GenerationKind = 'image' | 'video' | 'audio';

/** 一笔的钱:人民币毫元(保险丝和统计用)、渠道币种微元(和渠道账单对)、计价用量、标价点数(千分之一点,没打折) */
export interface Cost { milli: number; micro: number; usage: LedgerUsage; listMpt: number }

/** 售价价目可用:受理时冻结了、不是空的(第四期之前受理的调用和没配售价的测试模型没有) */
const hasSale = (context: GenerationContext): context is GenerationContext & { sale: PriceTable } => !!context.sale && context.sale.length > 0;

/**
 * 按冻结的价目算钱(ADR-082、ADR-085):成本价目按渠道币种的微元记,预算按人民币毫元记,这里折过去;
 * 标价点数按冻结的售价价目算,没有售价的按成本 1:1 折(系数 1,和内测期的售价一致)。
 * 价目算不了(缺档、缺单位)时转成 BudgetError,调用方按受理失败或待核对处理。
 */
function priced(context: GenerationContext, usage: PriceUsage | (() => PriceUsage), extra: Partial<LedgerUsage> = {}): Cost {
  try {
    const u = typeof usage === 'function' ? usage() : usage;
    const micro = priceAmount(context.cost, u);
    const milli = money(costToCnyMilli(micro, context.currency, context.usdRatePermille));
    const listMpt = hasSale(context) ? priceAmount(context.sale, u) : cnyMilliToMpt(milli, context.usdRatePermille);
    return { milli, micro, usage: { ...u, ...extra }, listMpt };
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

export interface QuoteInput { inputBytes: number; maxTokens?: number; characters?: number; video?: VideoBillingInput }
/** 受理时的预估:成本(人民币毫元)和标价点数 */
export function quote(context: GenerationContext, kind: 'chat' | GenerationKind, input?: QuoteInput): Cost {
  if (kind === 'image') return priced(context, { images: 1 });
  if (kind === 'audio') return priced(context, speechUsage(context, input?.characters ?? 0));
  if (kind === 'video') return priced(context, () => videoUsage(context.cost, { ...input?.video, completionTokens: undefined }));
  if (!input || !input.maxTokens || !Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1) throw new BudgetError('聊天调用缺少输出上限,无法预估费用');
  // 输入按字节数估 token(一个 token 至少一个字节,宁多勿少)
  return priced(context, { inputTokens: input.inputBytes, outputTokens: input.maxTokens });
}
/** 预估成本(人民币毫元) */
export function quoteCost(context: GenerationContext, kind: 'chat' | GenerationKind, input?: QuoteInput) {
  return quote(context, kind, input).milli;
}
/** 预估点数(千分之一点):标价乘冻结的模型折扣;额度池和套餐的折扣挑池时再乘 */
export function quotePoints(context: GenerationContext, kind: 'chat' | GenerationKind, input?: QuoteInput) {
  const q = quote(context, kind, input);
  return { listMpt: q.listMpt, modelMpt: discounted(q.listMpt, context.discountPermille ?? 1000), milli: q.milli };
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
  const cost = priced(context, { images: 1 });
  // 在创作者电脑上出的图(ADR-092):流水记下哪台电脑、实际用的 Codex 模型和用时(agent 写在 appliedRequest 里)
  const applied = (input.appliedRequest ?? {}) as { local?: boolean; device?: unknown; deviceOs?: unknown; linkVersion?: unknown; codexVersion?: unknown; codexModel?: unknown; codexEffort?: unknown; ms?: unknown };
  if (context.protocol === CREATOR_LOCAL_PROTOCOL && applied.local && typeof applied.device === 'string') {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    cost.usage = { ...cost.usage, local: { device: applied.device, model: str(applied.codexModel) ?? '',
      effort: str(applied.codexEffort) ?? null, ...(typeof applied.ms === 'number' ? { ms: applied.ms } : {}),
      ...(str(applied.deviceOs) ? { os: str(applied.deviceOs) } : {}), ...(str(applied.linkVersion) ? { link: str(applied.linkVersion) } : {}),
      ...(str(applied.codexVersion) ? { codex: str(applied.codexVersion) } : {}) } };
  }
  return cost;
}
export function generationActual(context: GenerationContext, kind: GenerationKind, input: Record<string, unknown>): number {
  return generationCost(context, kind, input).milli;
}

/** 价目表里的单价全是 0(免费模型:渠道没回报用量也能记 0) */
const allFree = (table: PriceTable) => table.every((e) => (e.price ?? 0) === 0 && Object.values(e.tiers ?? {}).every((v) => v === 0));

/**
 * 文本调用回报的用量。promptTokens 是全部输入(含命中缓存和写入缓存的部分,和 OpenAI 兼容接口的 prompt_tokens 一样);
 * 渠道回报了缓存时另给 cacheReadTokens / cacheWriteTokens(ADR-086:小秘书多步对话靠前缀缓存省钱)。
 */
export interface ChatUsage { promptTokens: number; completionTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }

/** 计价用量:缓存部分从输入里拆出来,按缓存单价算(没配缓存单价时 priceAmount 按输入价算,和不拆一样) */
function chatUsage(usage: ChatUsage): PriceUsage {
  const read = money(usage.cacheReadTokens ?? 0), write = money(usage.cacheWriteTokens ?? 0);
  const prompt = money(usage.promptTokens);
  if (!read && !write) return { inputTokens: prompt, outputTokens: money(usage.completionTokens) };
  return {
    inputTokens: Math.max(0, prompt - read - write), outputTokens: money(usage.completionTokens),
    ...(read ? { cacheReadTokens: read } : {}), ...(write ? { cacheWriteTokens: write } : {}),
  };
}

/** 文本调用的实际成本;渠道没回报用量(又不是免费模型)返回 null,调用方转待核对 */
export function chatCost(context: GenerationContext, usage?: ChatUsage): Cost | null {
  if (!usage) return allFree(context.cost) ? { milli: 0, micro: 0, usage: {}, listMpt: 0 } : null;
  return priced(context, chatUsage(usage));
}
export function chatActual(context: GenerationContext, usage?: ChatUsage): number | null {
  return chatCost(context, usage)?.milli ?? null;
}
/** 配音文本的计费字符数(渠道没回报时的预估,和受理时的预占) */
const textChars = (input: Record<string, unknown>) => speechBillingChars(typeof input.text === 'string' ? input.text : '');

/**
 * 把模型和渠道冻结成调用上下文(server 受理和 agent 补冻结共用):成本价目、售价价目、模型折扣一起冻结,结算按它算。
 * usdRatePermille 是平台现在的美元汇率(美元渠道的成本折人民币用)。
 */
export function freezeModel(model: CAiModelRow, channel: CAiChannelRow, usdRatePermille?: number): GenerationContext {
  return { protocol: channel.protocol, baseUrl: channel.baseUrl, upstream: model.upstream, modelKey: model.key, channelId: channel.id,
    currency: channel.currency, cost: model.cost, costVersion: model.costVersion,
    sale: model.sale, saleVersion: model.saleVersion, discountPermille: modelDiscount(model),
    ...(usdRatePermille ? { usdRatePermille } : {}) };
}

const KIND_NAME: Record<GenerationKind, string> = { image: '图片', audio: '语音', video: '视频' };

/** 平台现在的美元汇率(受理时冻结进上下文) */
async function currentRate(tx: JobTransaction): Promise<number> {
  const rows = await tx.execute<{ rate: number }>(sql`select usd_rate_permille as rate from c_ai_control where id = 'global'`);
  return Number([...rows][0]?.rate ?? 7000);
}

/**
 * 受理时能用的模型(ADR-082、ADR-083):
 * modelKey 是创作者点名的模型(这一拍单独选的、作品默认、图片节点选的):要在技能的模型顺序里,并且是默认模型或开放给创作者
 * (创作者本机的模型除外,见下);
 * 已下线、渠道冷却时不受理,也不换成别的,请创作者自己换。
 * 不点名时按技能的调用顺序(默认排第一)列出能用的:没下线、渠道没在冷却(额度池够不够在预占时逐个试)。
 */
async function candidateModels(tx: JobTransaction, skill: string, kind: GenerationKind, modelKey?: string): Promise<{ named: boolean; list: SkillModel[] }> {
  const plan = await loadSkillPlan(tx, skill, kind);
  if (modelKey) {
    const [row] = await tx.select({ model: cAiModels, channel: cAiChannels }).from(cAiModels)
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(and(eq(cAiModels.key, modelKey), eq(cAiModels.modality, kind)));
    if (!row) throw new BudgetError(`所选${KIND_NAME[kind]}模型不存在,请换一个模型`, 400);
    const unavailable = modelUnavailable(row.model, row.channel);
    if (unavailable) throw new BudgetError(unavailable, channelCooling(row.channel) ? 503 : 400);
    // 「我的 Codex」不在技能的模型顺序里(ADR-092):能不能用(套餐、技能开关、连着电脑)由 server 受理前按创作者查过
    if (row.channel.protocol === CREATOR_LOCAL_PROTOCOL) return { named: true, list: [row] };
    const pickWith = skillOf(skill)?.pickWith;
    const problem = namedModelProblem(row.model, pickWith ? [plan, await loadSkillPlan(tx, pickWith, kind)] : [plan]);
    if (problem) throw new BudgetError(problem, 400);
    return { named: true, list: [row] };
  }
  if (!plan.order.length) throw new BudgetError(`技能「${skillLabel(skill)}」还没有配置${KIND_NAME[kind]}模型,请管理员在后台「技能」里配置`, 503);
  const list = plan.order.filter((m) => !modelUnavailable(m.model, m.channel));
  if (!list.length) throw new BudgetError(`技能「${skillLabel(skill)}」暂时没有可用的${KIND_NAME[kind]}模型,请稍后再试`, 503);
  return { named: false, list };
}

/** 受理事务里锁住选中的模型和渠道,改价、下线等它提交 */
async function lockModel(tx: JobTransaction, key: string) {
  await tx.select({ key: cAiModels.key }).from(cAiModels).innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
    .where(eq(cAiModels.key, key)).for('share');
}

/** 受理时定模型并冻结价格:点名的用它,跟着技能走的取调用顺序里第一个能用的(估价、批量预检用;预占时还会看额度池) */
export async function resolveGenerationContext(tx: JobTransaction, skill: string, kind: GenerationKind, modelKey?: string) {
  const { list } = await candidateModels(tx, skill, kind, modelKey);
  const picked = list[0]!;
  await lockModel(tx, picked.model.key);
  return { channelId: picked.channel.id, modelKey: picked.model.key, context: freezeModel(picked.model, picked.channel, await currentRate(tx)) };
}

/**
 * 渠道确定没收下请求时换下一个模型(ADR-083):只换跟着技能默认走的调用(创作者点名的不换),
 * 按调用顺序挑排在后面、没试过、能用、支持这次参数、在受理时挑的额度池里能用的模型,按它重新报价、重新检查额度和点数并改预占,
 * 执行记录改成新模型。没有能换的、或者新报价超出额度,返回 null,调用方照原来的失败处理。在调用方的事务里,执行记录已经锁住。
 */
export async function switchGenerationModel(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind,
  supports?: (m: SkillModel) => boolean): Promise<GenerationExecution | null> {
  if (typeof run.input.modelKey === 'string' && run.input.modelKey) return null;
  if (run.vendorTaskId || run.result) return null;
  const tried = new Set([...triedModels(run.input), ...(run.modelKey ? [run.modelKey] : [])]);
  const [row] = await tx.select({ ledger: cAiLedger, type: cAiPoolTypes }).from(cAiLedger)
    .leftJoin(cAiPoolTypes, eq(cAiPoolTypes.id, cAiLedger.poolTypeId)).where(eq(cAiLedger.callId, run.id));
  const skill = String(run.input.skill);
  const inPool = (m: SkillModel) => !row?.type || poolTypeAllows(row.type, skill, m.model.key);
  const plan = await loadSkillPlan(tx, skill, kind);
  const next = firstUsable(plan.order, { supports: (m) => inPool(m) && (supports?.(m) ?? true), skip: tried });
  if (!next) return null;
  const context = freezeModel(next.model, next.channel, run.context?.usdRatePermille ?? await currentRate(tx));
  let q: Cost;
  try { q = quote(context, kind, { inputBytes: 0, characters: textChars(run.input), video: requestedVideo(run.input) }); }
  catch (err) { if (err instanceof BudgetError) return null; throw err; }
  const reason = `渠道没收下请求,从「${run.context?.upstream ?? run.modelKey}」换到「${next.model.name}」`;
  if (!await requote(tx, run.id, q, context, reason)) return null;
  const [updated] = await tx.update(cGenerationExecutions).set({ channelId: next.channel.id, modelKey: next.model.key, context,
    input: { ...run.input, triedModels: [...tried] }, updatedAt: new Date() }).where(eq(cGenerationExecutions.id, run.id)).returning();
  return updated ?? null;
}

/** 这次调用已经试过、渠道没收下的模型 */
export function triedModels(input: Record<string, unknown>): string[] {
  return Array.isArray(input.triedModels) ? input.triedModels.filter((k): k is string => typeof k === 'string') : [];
}

/**
 * 换模型后按新报价改预占:保险丝检查和受理一样(扣掉这笔原来的预占再算);点数留在受理时挑的额度池,
 * 余额(加回这笔原来的预占)要够新的折后点数。强制模式下超了不改、返回 false。
 */
async function requote(tx: JobTransaction, callId: string, q: Cost, context: GenerationContext, reason: string): Promise<boolean> {
  const control = await lockBudget(tx);
  const [r] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, callId));
  if (!r || r.status !== 'held') return false;
  const rejection = await fuseRejection(tx, control, r.origin, r.acceptedAt, q.milli - (r.estimatedMilli ?? 0));
  if (rejection && control.mode === 'enforce') return false;
  const modelDiscountPermille = context.discountPermille ?? 1000;
  const heldMpt = discounted(q.listMpt, modelDiscountPermille, r.poolDiscountPermille, r.planDiscountPermille);
  let short = false;
  if (r.poolId) {
    const [pool] = await tx.select().from(cAiPools).where(eq(cAiPools.id, r.poolId));
    const balance = pool ? (await poolBalances(tx, [pool])).get(pool.id)! : 0;
    short = balance + (r.heldMpt ?? 0) < heldMpt;
    if (short && control.mode === 'enforce') return false;
  }
  const updated = { ...r, heldMpt };
  await tx.update(cAiLedger).set({ estimatedMilli: q.milli, ...frozenColumns(context), listMpt: q.listMpt, heldMpt, modelDiscountPermille,
    wouldReject: r.wouldReject || !!rejection || short, reason, updatedAt: new Date() }).where(eq(cAiLedger.callId, callId));
  await chargeTo(tx, updated, -heldMpt, 'hold', reason);
  return true;
}

/** 账本行里跟着模型走的列(受理和换模型时写) */
const frozenColumns = (context: GenerationContext | null) => context
  ? { modelKey: context.modelKey, channelId: context.channelId, upstream: context.upstream, currency: context.currency, costVersion: context.costVersion,
    saleVersion: context.saleVersion ?? null }
  : {};

// ---------- 平台保险丝(ADR-085:按发起方分,和余额无关) ----------

/** 还没定的状态:预占中(含渠道已出结果、正在取回)和待核对,按预估成本占着额度 */
const OPEN = sql`('held', 'needs_reconciliation')`;
/** 发起方的来源:手动发起含批量;平台自己发起的只算在途 */
const ORIGINS: Record<Initiator, readonly CallOrigin[]> = { manual: ['manual', 'batch'], assistant: ['assistant'] };
interface Totals { spent: number; held: number; unknown: number }

/** 某类发起方某天(UTC)的成本:已结算 + 未交付的实际成本(平台照样付),预占中和待核对的预估成本;预估为空的笔数单独数 */
async function initiatorTotals(tx: Pick<JobTransaction, 'execute'>, initiator: Initiator, at: Date): Promise<Totals> {
  const { start, end } = periodWindow('daily', at);
  const origins = sql.join(ORIGINS[initiator].map((o) => sql`${o}`), sql`, `);
  const [row] = await tx.execute<{ spent: string; held: string; unknown: number }>(sql`
    select
      coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0)::text as spent,
      coalesce(sum(estimated_milli) filter (where status in ${OPEN}), 0)::text as held,
      (count(*) filter (where status in ${OPEN} and estimated_milli is null))::int as unknown
    from c_ai_ledger where origin in (${origins}) and accepted_at >= ${start.toISOString()} and accepted_at < ${end.toISOString()}`);
  return { spent: Number(row!.spent), held: Number(row!.held), unknown: row!.unknown };
}
/** 平台在途:所有还没定的调用的预估成本合计,不分日期 */
async function inflight(tx: Pick<JobTransaction, 'execute'>): Promise<{ held: number; unknown: number }> {
  const [row] = await tx.execute<{ held: string; unknown: number }>(sql`
    select coalesce(sum(estimated_milli), 0)::text as held, (count(*) filter (where estimated_milli is null))::int as unknown
    from c_ai_ledger where status in ${OPEN}`);
  return { held: Number(row!.held), unknown: row!.unknown };
}
const limitOf = (control: CAiControlRow, initiator: Initiator) => initiator === 'manual' ? control.manualDailyLimitMilli : control.assistantDailyLimitMilli;
const FUSE_MESSAGE: Record<Initiator, string> = {
  manual: '平台今日手动生成的成本已达上限,每日 UTC 零点(美东时间晚 7 点)恢复;请稍后再试或联系管理员',
  assistant: '平台今日小秘书发起的成本已达上限,每日 UTC 零点(美东时间晚 7 点)恢复;请稍后再试或联系管理员',
};
/** 再加 extra 毫元会不会烧断这类发起方当天的保险丝或平台在途上限;烧断了返回给创作者看的错误 */
async function fuseRejection(tx: JobTransaction, control: CAiControlRow, origin: CallOrigin, at: Date, extra: number): Promise<BudgetError | undefined> {
  const initiator = initiatorOf(origin);
  if (initiator) {
    const t = await initiatorTotals(tx, initiator, at);
    if (t.unknown) return new BudgetError('平台今日存在未知费用的调用,暂停新受理;请管理员先在「待核对」里核对', 503, 'fuse', { fuse: initiator });
    if (t.spent + t.held + extra > limitOf(control, initiator)) return new BudgetError(FUSE_MESSAGE[initiator], 503, 'fuse', { fuse: initiator });
  }
  const live = await inflight(tx);
  if (live.unknown || live.held + extra > control.inflightLimitMilli) return new BudgetError('平台在途金额已达上限或存在未知费用,请先核对', 503, 'fuse', { fuse: 'inflight' });
  return undefined;
}

/** 记一次保险丝触发(强制模式下拦下了调用;受理事务回滚了,所以单独写)。当天第一次记一行,之后加次数 */
export async function recordFuseTrip(db: Pick<ActiwaveDb, 'execute'>, error: BudgetError): Promise<void> {
  if (error.code !== 'fuse' || !error.detail.fuse) return;
  const fuse = error.detail.fuse;
  const day = new Date().toISOString().slice(0, 10);
  const column = fuse === 'manual' ? sql`manual_daily_limit_milli` : fuse === 'assistant' ? sql`assistant_daily_limit_milli` : sql`inflight_limit_milli`;
  await db.execute(sql`
    insert into ${cAiFuseTrips} (day, fuse, limit_milli)
    select ${day}::date, ${fuse}::ai_fuse, ${column} from c_ai_control where id = 'global'
    on conflict (day, fuse) do update set count = ${cAiFuseTrips.count} + 1, last_at = now()`);
}

// ---------- 记账 ----------

/** 创作者本机渠道的协议(ADR-092):调用在创作者自己的电脑上跑,平台不花钱 */
export const CREATOR_LOCAL_PROTOCOL = 'creator-local';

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
  /** 预估成本(人民币毫元);旧调用价格缺失时为空 */
  quote: number | null;
  /** 预估的标价点数(没打折);为空按预估成本 1:1 折 */
  listMpt?: number | null;
  context: GenerationContext | null;
  /** 创作者指定的额度池类型(本拍生成设置、批量确认、小秘书确认卡) */
  poolTypeId?: string | null;
  acceptedAt?: Date;
  legacy?: boolean;
  reason?: string;
}

/**
 * 受理:先锁,查平台保险丝,给付款人按发起方的挑池顺序挑额度池,再在账本写一行预占、在额度池记一笔预占点数。
 * 同一调用重复受理返回已有的一行。强制模式下保险丝烧断或点数不够就拒(code 区分);影子模式只记 would_reject,
 * 点数不够时仍挂在第一个能用的额度池上(可能扣成负数),没有能用的额度池就不挂。
 */
export async function reserve(tx: JobTransaction, input: ReserveInput) {
  const control = await lockBudget(tx);
  const [existing] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, input.callId));
  if (existing) return existing;
  if (!input.legacy) money(input.quote);
  const at = input.acceptedAt ?? new Date();
  const payerId = input.payerId ?? null;
  const origin = input.origin ?? 'manual';
  const enforce = control.mode === 'enforce' && !input.legacy;
  // 创作者本机的调用(ADR-092):不花平台的钱,不过保险丝、不挑额度池、不预占点数,账本照记一行 0 点
  const selfHosted = input.context?.protocol === CREATOR_LOCAL_PROTOCOL;
  const fuse = selfHosted ? undefined : await fuseRejection(tx, control, origin, at, input.quote ?? 0);
  if (fuse && enforce) throw fuse;
  const listMpt = input.quote === null ? null : input.listMpt ?? cnyMilliToMpt(input.quote, control.usdRatePermille);
  const modelDiscountPermille = input.context?.discountPermille ?? 1000;
  const initiator = initiatorOf(origin);
  let pool: { id: string; poolTypeId: string; discountPermille: number } | null = null;
  let planDiscountPermille = 1000, heldMpt: number | null = null, shortage: BudgetError | undefined;
  if (payerId && initiator && !input.legacy && listMpt !== null && !selfHosted) {
    const pick = await pickPool(tx, { userId: payerId, initiator, skill: input.skill, modelKey: input.context?.modelKey,
      listMpt, modelDiscountPermille, poolTypeId: input.poolTypeId, now: at });
    planDiscountPermille = pick.planDiscountPermille;
    const chosen = pick.picked?.option ?? pick.eligible[0] ?? null;
    if (!pick.picked) shortage = new BudgetError(pick.problem ?? '点数不足', 403, 'credits', { shortMpt: pick.shortMpt });
    if (shortage && enforce) throw shortage;
    if (chosen) {
      pool = { id: chosen.pool.id, poolTypeId: chosen.pool.poolTypeId, discountPermille: chosen.pool.discountPermille };
      heldMpt = discounted(listMpt, modelDiscountPermille, chosen.pool.discountPermille, planDiscountPermille);
    }
  }
  const rejection = fuse ?? shortage;
  const [row] = await tx.insert(cAiLedger).values({ callId: input.callId, payerId, initiatorId: input.initiatorId ?? payerId, projectId: input.projectId ?? null,
    skill: input.skill, kind: input.kind, origin, originRef: input.originRef ?? null, ...frozenColumns(input.context),
    estimatedMilli: input.quote, mode: control.mode, wouldReject: !!rejection,
    poolId: pool?.id ?? null, poolTypeId: pool?.poolTypeId ?? null, listMpt, heldMpt,
    modelDiscountPermille, poolDiscountPermille: pool?.discountPermille ?? 1000, planDiscountPermille,
    status: input.quote === null ? 'needs_reconciliation' : 'held', acceptedAt: at,
    reason: input.reason ?? (input.legacy ? '存量调用迁移,费用证据待核对' : rejection?.message) }).returning();
  if (pool && heldMpt !== null) await moveCredits(tx, { poolId: pool.id, kind: 'hold', amountMpt: -heldMpt, callId: input.callId });
  return row!;
}

/**
 * 把这次调用在额度池上的净额补到 target(预占 = -预占点数,结算 = -实扣点数,释放、未交付 = 0):
 * 只记差额,所以结算、释放、核对重复执行不会多扣多退。退还(refund)时原池子已过期就退进常驻补偿池。
 */
async function chargeTo(tx: JobTransaction, r: Pick<CAiLedgerRow, 'callId' | 'poolId'>, target: number, kind: CreditMoveKind, note?: string) {
  if (!r.poolId || !r.callId) return;
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${cAiCreditMoves.amountMpt}), 0)::text` }).from(cAiCreditMoves)
    .where(eq(cAiCreditMoves.callId, r.callId));
  const delta = target - Number(row?.sum ?? 0);
  if (delta === 0) return;
  if (kind === 'refund' && delta > 0) { await refundHold(tx, r.poolId, delta, r.callId); return; }
  await moveCredits(tx, { poolId: r.poolId, kind, amountMpt: delta, callId: r.callId, note: note ?? null });
}

/**
 * 生成调用的发起人和来源:发起人是建资产的人(旧资产没记就是作品主人);
 * 小秘书发起的(溯源带 originRunId,ADR-089)来源是 assistant、记在那一轮名下,挑池顺序和保险丝按小秘书发起算;
 * 其余批量受理的带批次键。
 */
async function generationOwner(tx: JobTransaction, run: GenerationExecution) {
  const [asset] = run.assetId ? await tx.select({ createdBy: cAssets.createdBy }).from(cAssets).where(eq(cAssets.id, run.assetId)) : [];
  const [project] = await tx.select({ id: cProjects.id, ownerId: cProjects.ownerId }).from(cProjects).where(eq(cProjects.id, run.projectId));
  const payer = { payerId: asset?.createdBy ?? project?.ownerId ?? null, projectId: project?.id ?? null };
  const runId = typeof run.input.originRunId === 'string' && run.input.originRunId ? run.input.originRunId : null;
  if (runId) return { ...payer, origin: 'assistant' as CallOrigin, originRef: runId };
  const batchKey = typeof run.input.batchKey === 'string' && run.input.batchKey ? run.input.batchKey : null;
  return { ...payer, origin: (batchKey ? 'batch' : 'manual') as CallOrigin, originRef: batchKey };
}

/** 创作者在生成设置里指定的额度池类型(执行输入里的 poolTypeId) */
const namedPool = (input: Record<string, unknown>) => typeof input.poolTypeId === 'string' && input.poolTypeId ? input.poolTypeId : null;

/**
 * 在受理事务里冻结价格和预占;旧任务的续查/转存只建立迁移记录,不受新额度拒绝。
 * 跟着技能默认走的调用按调用顺序逐个试:第一个模型的点数在能用的额度池里都不够时,试下一个(ADR-085「额度池允许、余额够」)。
 */
export async function reserveGeneration(tx: JobTransaction, run: GenerationExecution, kind: GenerationKind) {
  const [old] = await tx.select({ id: cAiLedger.id }).from(cAiLedger).where(eq(cAiLedger.callId, run.id));
  if (old) return run;
  const legacy = !!run.vendorTaskId || !!run.result || run.status === 'needs_reconciliation' || run.status === 'calling';
  const owner = await generationOwner(tx, run);
  const base = { callId: run.id, ...owner, skill: String(run.input.skill ?? ''), kind, poolTypeId: namedPool(run.input) };
  const estimate = { inputBytes: 0, characters: textChars(run.input), video: requestedVideo(run.input) };
  let frozen: { context: GenerationContext; channelId: string | null; modelKey: string | null } | null =
    run.context ? { context: run.context, channelId: run.channelId, modelKey: run.modelKey } : null;
  let q: Cost | null = null;
  if (frozen || legacy) {
    try { if (frozen) q = quote(frozen.context, kind, estimate); } catch (err) { if (!legacy) throw err; }
    await reserve(tx, { ...base, quote: q?.milli ?? null, listMpt: q?.listMpt ?? null, context: frozen?.context ?? null, legacy,
      acceptedAt: legacy ? run.createdAt : undefined });
  } else {
    const { named, list } = await candidateModels(tx, base.skill, kind, typeof run.input.modelKey === 'string' && run.input.modelKey ? run.input.modelKey : undefined);
    const rate = await currentRate(tx);
    for (let i = 0; ; i++) {
      const m = list[i]!, last = named || i + 1 >= list.length;
      const context = freezeModel(m.model, m.channel, rate);
      let cq: Cost;
      try { cq = quote(context, kind, estimate); } catch (err) { if (!last && err instanceof BudgetError) continue; throw err; }
      try {
        // 子事务(保存点):这个模型点数不够时撤掉这一次的改动(懒生成的额度池等),换下一个模型
        await tx.transaction(async (sp) => { await reserve(sp, { ...base, quote: cq.milli, listMpt: cq.listMpt, context }); });
      } catch (err) {
        if (!last && err instanceof BudgetError && err.code === 'credits') continue;
        throw err;
      }
      await lockModel(tx, m.model.key);
      q = cq; frozen = { context, channelId: m.channel.id, modelKey: m.model.key };
      break;
    }
    const [updated] = await tx.update(cGenerationExecutions).set(frozen).where(eq(cGenerationExecutions.id, run.id)).returning(); run = updated!;
  }
  if (run.result?.url && q !== null && frozen) {
    try {
      const cost = generationCost(frozen.context, kind, run.input);
      if (run.status === 'succeeded') await settle(tx, run.id, cost.milli, cost); else await recordCost(tx, run.id, cost.milli, cost);
    } catch (error) { if (!(error instanceof BudgetError)) throw error; await markReservation(tx, run.id, 'needs_reconciliation', error.message); }
  }
  return run;
}

/** 结算时可以一起写的:渠道币种原值、实际用量、实际的标价点数 */
export interface CostDetail { micro?: number; usage?: LedgerUsage; listMpt?: number }

/** 实扣点数:实际的标价点数(没给就按成本 1:1 折)乘冻结的三个折扣 */
function chargedOf(r: CAiLedgerRow, milli: number, listMpt?: number) {
  const list = listMpt ?? cnyMilliToMpt(milli);
  return { list, charged: discounted(list, r.modelDiscountPermille, r.poolDiscountPermille, r.planDiscountPermille) };
}

/**
 * 渠道已经出结果、产物还没存好(取回中):先把实际成本、用量和标价点数记上,状态仍是预占,产物存好才结算
 * (ADR-084:只在创作者拿到结果时扣)。已经定了的行不动。
 */
export async function recordCost(tx: JobTransaction, callId: string, milli: number, detail: CostDetail = {}) {
  money(milli); await lockBudget(tx);
  await tx.update(cAiLedger).set({ costMilli: milli, costMicro: detail.micro ?? null, usage: detail.usage ?? null,
    ...(detail.listMpt !== undefined ? { listMpt: detail.listMpt } : {}), updatedAt: new Date() })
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
  // 渠道出结果时记过标价点数(取回中),结算时没再给就沿用
  const { list, charged } = chargedOf(r, milli, detail.listMpt ?? (r.costMilli === milli ? r.listMpt ?? undefined : undefined));
  // 创作者本机(ADR-092)不扣额度池,但明确记 0 点(其余没走额度池的调用记 null)
  const selfHosted = !r.poolId && !!r.channelId
    && (await tx.select({ protocol: cAiChannels.protocol }).from(cAiChannels).where(eq(cAiChannels.id, r.channelId)))[0]?.protocol === CREATOR_LOCAL_PROTOCOL;
  const [updated] = await tx.update(cAiLedger).set({ status: 'settled', costMilli: milli,
    costMicro: detail.micro ?? (r.costMilli === milli ? r.costMicro : null), usage: detail.usage ?? r.usage,
    listMpt: list, chargedMpt: r.poolId ? charged : selfHosted ? 0 : null,
    settledAt: new Date(), updatedAt: new Date(), reason: milli > (r.estimatedMilli ?? 0) ? '实际费用超过预估,已按实际入账' : null })
    .where(eq(cAiLedger.callId, callId)).returning();
  await chargeTo(tx, r, -charged, 'settle');
  return updated!;
}

/**
 * 调用没结算就结束:released 释放(没发生费用,预占的点数退回)、needs_reconciliation 待核对(结果不明,预占不放)、
 * undelivered 未交付(渠道收了费、平台没取回产物:成本照记,点数整笔退还,原池子过期就退进常驻补偿池)。只改还没定的行。
 * 未交付要有实际成本;成本没记上(价目算不了)的转待核对。
 */
export async function markReservation(tx: JobTransaction, callId: string, state: 'released' | 'needs_reconciliation' | 'undelivered', reason: string) {
  await lockBudget(tx);
  const [r] = await tx.select().from(cAiLedger).where(eq(cAiLedger.callId, callId));
  if (!r || (r.status !== 'held' && r.status !== 'needs_reconciliation')) return;
  let next: typeof state = state;
  if (state === 'undelivered' && r.costMilli == null) next = 'needs_reconciliation';
  await tx.update(cAiLedger).set({ status: next, reason, updatedAt: new Date(),
    ...(next === 'needs_reconciliation' ? {} : { settledAt: new Date(), chargedMpt: r.poolId ? 0 : null }) })
    .where(eq(cAiLedger.callId, callId));
  if (next === 'released') await chargeTo(tx, r, 0, 'release');
  if (next === 'undelivered') await chargeTo(tx, r, 0, 'refund');
}

export type ReconcileOutcome = 'settled' | 'released' | 'undelivered';
export interface ReconcileInput { callId: string; actorId: string; outcome: ReconcileOutcome; costMilli: number; reason: string; idempotencyKey: string }

/**
 * 核对结算时的点数:按受理时的点数与成本之比折(按系数定价时就是精确值);受理时没有预估就按成本 1:1 折。
 * 给后台核对弹窗预览用,和 reconcile 同一个算法。
 */
export function reconcilePoints(r: Pick<CAiLedgerRow, 'estimatedMilli' | 'listMpt' | 'modelDiscountPermille' | 'poolDiscountPermille' | 'planDiscountPermille'>, costMilli: number) {
  const list = r.estimatedMilli && r.listMpt !== null ? Math.ceil((r.listMpt * costMilli) / r.estimatedMilli) : cnyMilliToMpt(costMilli);
  return { list, charged: discounted(list, r.modelDiscountPermille, r.poolDiscountPermille, r.planDiscountPermille) };
}

/**
 * 人工核对(只调账本,不重放生成、不把未知产物伪装为成功):
 * settled 渠道已成功,按实际成本结算(点数按同样的比例);released 渠道没扣费,释放(成本 0,点数退回);
 * undelivered 渠道扣了费但拿不到产物(成本照记,点数退还)。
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
  const points = input.outcome === 'settled' ? reconcilePoints(r, cost) : null;
  await tx.update(cAiLedger).set({ status: input.outcome, costMilli: cost, costMicro: r.currency ? cnyMilliToMicro(cost, r.currency) : null,
    ...(points ? { listMpt: points.list } : {}), chargedMpt: r.poolId ? points?.charged ?? 0 : null,
    reason: input.reason, settledAt: new Date(), updatedAt: new Date() }).where(eq(cAiLedger.callId, input.callId));
  await chargeTo(tx, r, -(points?.charged ?? 0), input.outcome === 'settled' ? 'settle' : input.outcome === 'released' ? 'release' : 'refund', `人工核对:${input.reason}`);
  return adjustment!;
}

/** 平台保险丝的现状:模式、两类发起方今天的上限和用量、在途 */
export async function fuseSnapshot(tx: JobTransaction) {
  const control = await lockBudget(tx);
  const now = new Date();
  const [manual, assistant, live] = [await initiatorTotals(tx, 'manual', now), await initiatorTotals(tx, 'assistant', now), await inflight(tx)];
  const item = (initiator: Initiator, t: Totals) => ({ initiator, limitMilli: limitOf(control, initiator), spentMilli: t.spent, heldMilli: t.held, unknownCount: t.unknown });
  return { mode: control.mode, alertNearLimit: control.alertNearLimit, items: [item('manual', manual), item('assistant', assistant)],
    inflightLimitMilli: control.inflightLimitMilli, inflightHeldMilli: live.held, inflightUnknownCount: live.unknown,
    resetsAt: periodWindow('daily', now).end.toISOString() };
}

/** 点数文案(错误信息里直出) */
export { formatPoints };

// ---------- 按天汇总 ----------

const USAGE_DAILY_LOCK = 0x41_49_44_31; // 'AID1'
/** 汇总重算时回看的余量:和重算并发提交的账本改动也会被下一次带上 */
const REFRESH_OVERLAP_MS = 10 * 60_000;

/**
 * 把有改动的日子整天从账本重算进 c_ai_usage_daily(ADR-084;ADR-085 加了额度池类型和点数)。按受理时间的 UTC 日期归日;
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
      insert into c_ai_usage_daily (id, day, payer_id, project_id, skill, kind, model_key, channel_id, origin, pool_type_id,
        calls, settled, released, undelivered, pending, cost_milli, charged_milli, undelivered_milli, held_milli, charged_mpt, held_mpt, refreshed_at)
      select gen_random_uuid(), (accepted_at at time zone 'UTC')::date, payer_id, project_id, skill, kind, model_key, channel_id, origin, pool_type_id,
        count(*)::int,
        (count(*) filter (where status = 'settled'))::int,
        (count(*) filter (where status = 'released'))::int,
        (count(*) filter (where status = 'undelivered'))::int,
        (count(*) filter (where status in ${OPEN}))::int,
        coalesce(sum(cost_milli) filter (where status in ('settled', 'undelivered')), 0),
        coalesce(sum(cost_milli) filter (where status = 'settled'), 0),
        coalesce(sum(cost_milli) filter (where status = 'undelivered'), 0),
        coalesce(sum(estimated_milli) filter (where status in ${OPEN}), 0),
        coalesce(sum(charged_mpt) filter (where status = 'settled'), 0),
        coalesce(sum(held_mpt) filter (where status in ${OPEN}), 0),
        now()
      from c_ai_ledger
      where (accepted_at at time zone 'UTC')::date in (${list})
      group by 2, 3, 4, 5, 6, 7, 8, 9, 10`);
    return days.length;
  });
}
