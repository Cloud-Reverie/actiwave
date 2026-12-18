/**
 * 渠道、模型与技能层的服务端公共件(ADR-082、ADR-083,server 和 agent 共用):价目版本、渠道健康(连续失败冷却)、
 * 取用模型时的可用性判断、技能的模型顺序与换下一个。只在 Node 进程里用(版本算法依赖 node:crypto)。
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';
import type { JobTransaction } from './jobs';
import { normalizePriceTable, saleFromCost, type Currency, type PriceTable } from './price';
import { cAiChannelBills, cAiChannels, cAiControl, cAiModels, cAiPrices, cAiSkillModels, cAiSkillSettings, type CAiChannelRow, type CAiControlRow, type CAiModelRow, type CAiSkillSettingsRow } from './schema';
import { skillLabel, skillOf } from './skills';

/** 价目版本:规整后内容的 sha256(十六进制)。同样的价目永远同一个版本 */
export function priceVersion(table: PriceTable): string {
  return createHash('sha256').update(JSON.stringify(normalizePriceTable(table))).digest('hex');
}

// ---------- 售价(ADR-085) ----------

type SaleSource = Pick<CAiModelRow, 'priceMode' | 'priceCoefficientPermille' | 'sale' | 'cost'>;
type SaleSettings = Pick<CAiControlRow, 'saleCoefficientPermille' | 'usdRatePermille'>;

/** 模型现在的售价价目:按系数的按成本 × 系数折成点数,手填的原样 */
export function saleOf(model: SaleSource, currency: Currency, control: SaleSettings): PriceTable {
  if (model.priceMode === 'manual') return normalizePriceTable(model.sale);
  return saleFromCost(model.cost, currency, model.priceCoefficientPermille ?? control.saleCoefficientPermille, control.usdRatePermille);
}

/** 售价倍率:售价折回人民币与成本之比(千分比);按系数的就是系数,手填的按每个单价算最低的一个(低于 1000 = 卖得比成本便宜) */
export function saleRatioPermille(model: SaleSource, currency: Currency, control: SaleSettings, sale = saleOf(model, currency, control)): number | null {
  if (model.priceMode !== 'manual') return model.priceCoefficientPermille ?? control.saleCoefficientPermille;
  const unit = saleFromCost(model.cost, currency, 1000, control.usdRatePermille);
  let low: number | null = null;
  for (const e of sale) {
    const base = unit.find((u) => u.unit === e.unit);
    if (!base) continue;
    const pairs: Array<[number, number]> = e.tiers
      ? Object.entries(e.tiers).map(([k, v]) => [v, base.tiers?.[k] ?? base.price ?? 0])
      : [[e.price ?? 0, base.price ?? Math.max(0, ...Object.values(base.tiers ?? {}))]];
    for (const [sell, cost] of pairs) if (cost > 0) low = Math.min(low ?? Infinity, Math.floor((sell * 1000) / cost));
  }
  return low;
}

/** 模型折扣现在是否有效:过了到期时间按不打折算(ADR-085) */
export function modelDiscount(model: Pick<CAiModelRow, 'discountPermille' | 'discountUntil'>, now = new Date()): number {
  return model.discountUntil && model.discountUntil.getTime() <= now.getTime() ? 1000 : model.discountPermille;
}

/**
 * 重新算模型的售价,变了就写回模型、追加一版进 c_ai_prices(只追加,账本引用版本)。
 * 按系数的模型在成本、系数或汇率变了时都靠它出新版;keys 为空 = 全部模型。返回出了新版的模型数。
 */
export async function refreshSalePrices(tx: JobTransaction, opts: { keys?: string[]; actorId?: string | null } = {}): Promise<number> {
  const [control] = await tx.select().from(cAiControl).where(eq(cAiControl.id, 'global'));
  const settings: SaleSettings = control ?? { saleCoefficientPermille: 1000, usdRatePermille: 7000 };
  const rows = await tx.select({ model: cAiModels, currency: cAiChannels.currency }).from(cAiModels)
    .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId));
  let changed = 0;
  for (const { model, currency } of rows) {
    if (opts.keys && !opts.keys.includes(model.key)) continue;
    const sale = saleOf(model, currency, settings);
    const version = priceVersion(sale);
    if (version === model.saleVersion) continue;
    await tx.update(cAiModels).set({ sale, saleVersion: version, updatedAt: new Date() }).where(eq(cAiModels.key, model.key));
    await tx.insert(cAiPrices).values({ modelKey: model.key, version, mode: model.priceMode, table: sale, createdBy: opts.actorId ?? null,
      coefficientPermille: model.priceMode === 'manual' ? null : model.priceCoefficientPermille ?? settings.saleCoefficientPermille,
      usdRatePermille: model.priceMode === 'manual' ? null : settings.usdRatePermille });
    changed++;
  }
  return changed;
}

// ---------- 渠道健康 ----------

/** 连续失败几次开始冷却 */
export const CHANNEL_FAIL_THRESHOLD = 3;
/** 第一次冷却多久;之后每多失败一次翻倍,最多 CHANNEL_COOLDOWN_MAX_MS */
export const CHANNEL_COOLDOWN_BASE_MS = 2 * 60_000;
export const CHANNEL_COOLDOWN_MAX_MS = 15 * 60_000;

/** 连续失败 streak 次之后的冷却时长(毫秒);没到门槛返回 0 */
export function cooldownMsFor(streak: number): number {
  if (streak < CHANNEL_FAIL_THRESHOLD) return 0;
  return Math.min(CHANNEL_COOLDOWN_BASE_MS * 2 ** (streak - CHANNEL_FAIL_THRESHOLD), CHANNEL_COOLDOWN_MAX_MS);
}

/** 网络层错误码(undici、Node):这些说明请求没到渠道或连接断了 */
const NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED',
]);

/**
 * 是不是渠道的毛病(计入健康):连不上、超时、429、5xx。参数错、内容被拒、额度不够这类 4xx 是请求的问题,不算。
 * 适配器抛的错带 status(HTTP 状态码)时按状态码判断;没有状态码时看网络错误码。
 */
export function isChannelFault(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; depth < 5 && e && typeof e === 'object'; depth++) {
    const o = e as { status?: unknown; code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (typeof o.status === 'number') return o.status === 429 || o.status >= 500;
    if (typeof o.code === 'string' && NETWORK_CODES.has(o.code)) return true;
    if (o.name === 'TimeoutError' || o.name === 'APIConnectionError' || o.name === 'APIConnectionTimeoutError') return true;
    if (o.name === 'TypeError' && o.message === 'fetch failed') return true;
    e = o.cause;
  }
  return false;
}

/**
 * 渠道确定没收下请求(ADR-083,技能据此换下一个模型):连不上(拒绝连接、域名解析失败、网络不可达、建连超时),
 * 或者渠道答了 429、5xx。超时、连接中途断开这类说不清渠道有没有收下的不算,照旧进待核对。
 */
export function isNotAccepted(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; depth < 5 && e && typeof e === 'object'; depth++) {
    const o = e as { status?: unknown; httpStatus?: unknown; code?: unknown; cause?: unknown };
    const status = typeof o.status === 'number' ? o.status : typeof o.httpStatus === 'number' ? o.httpStatus : undefined;
    if (status !== undefined) return status === 429 || status >= 500;
    if (typeof o.code === 'string' && NOT_CONNECTED_CODES.has(o.code)) return true;
    e = o.cause;
  }
  return false;
}
const NOT_CONNECTED_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

type Db = Pick<ActiwaveDb, 'update'> | Pick<JobTransaction, 'update'>;

/** 记一次成功:连续失败清零、解除冷却(本来就是好的不写库) */
export async function recordChannelSuccess(db: Db, channelId: string): Promise<void> {
  await db.update(cAiChannels)
    .set({ failStreak: 0, cooldownUntil: null })
    .where(sql`${cAiChannels.id} = ${channelId} and (${cAiChannels.failStreak} > 0 or ${cAiChannels.cooldownUntil} is not null)`);
}

/**
 * 记一次失败。是渠道的毛病(isChannelFault)才累计连续失败并按次数冷却;请求本身的问题只记最近错误。
 * 返回这次之后的冷却截止时间(没冷却为 null)。
 */
export async function recordChannelFailure(db: Db, channelId: string, err: unknown): Promise<Date | null> {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  if (!isChannelFault(err)) {
    await db.update(cAiChannels).set({ lastError: message, lastErrorAt: new Date() }).where(eq(cAiChannels.id, channelId));
    return null;
  }
  const base = CHANNEL_COOLDOWN_BASE_MS, max = CHANNEL_COOLDOWN_MAX_MS, threshold = CHANNEL_FAIL_THRESHOLD;
  const [row] = await db.update(cAiChannels).set({
    failStreak: sql`${cAiChannels.failStreak} + 1`,
    lastError: message,
    lastErrorAt: new Date(),
    // 冷却时长和 cooldownMsFor 一致:到门槛后 base × 2^(streak − 门槛),封顶 max
    cooldownUntil: sql`case when ${cAiChannels.failStreak} + 1 >= ${threshold}
      then now() + least(${base}::bigint * power(2, ${cAiChannels.failStreak} + 1 - ${threshold})::bigint, ${max}::bigint) * interval '1 millisecond'
      else ${cAiChannels.cooldownUntil} end`,
  }).where(eq(cAiChannels.id, channelId)).returning({ cooldownUntil: cAiChannels.cooldownUntil });
  return row?.cooldownUntil ?? null;
}

/** 渠道正在冷却(到 now 为止) */
export function channelCooling(channel: Pick<CAiChannelRow, 'cooldownUntil'>, now = new Date()): boolean {
  return channel.cooldownUntil != null && channel.cooldownUntil.getTime() > now.getTime();
}

/**
 * 模型现在能不能用来受理新调用:没下线、渠道启用、渠道没在冷却。返回不能用的原因(给创作者看),能用返回 null。
 * 下线和停用说「已下线」,冷却说「暂时不可用」。
 */
export function modelUnavailable(
  model: Pick<CAiModelRow, 'scope' | 'name'>,
  channel: Pick<CAiChannelRow, 'enabled' | 'cooldownUntil'>,
  now = new Date(),
): string | null {
  if (model.scope === 'offline' || !channel.enabled) return `模型「${model.name}」已下线,请换一个模型`;
  if (channelCooling(channel, now)) return `模型「${model.name}」暂时不可用,请稍后再试或换一个模型`;
  return null;
}

// ---------- 技能的模型顺序(ADR-083) ----------

export interface SkillModel { model: CAiModelRow; channel: CAiChannelRow }

/** 一个技能的后台配置和调用顺序(默认模型排第一,其余按模型顺序) */
export interface SkillPlan {
  skill: string;
  settings: CAiSkillSettingsRow | null;
  order: SkillModel[];
}

/** 读一个技能的配置和模型顺序;modality 给了就只留这个模态的模型 */
export async function loadSkillPlan(db: Pick<ActiwaveDb, 'select'>, skill: string, modality?: CAiModelRow['modality']): Promise<SkillPlan> {
  const [[settings], rows] = await Promise.all([
    db.select().from(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill)).limit(1),
    db.select({ model: cAiModels, channel: cAiChannels, position: cAiSkillModels.position }).from(cAiSkillModels)
      .innerJoin(cAiModels, eq(cAiModels.key, cAiSkillModels.modelKey))
      .innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(eq(cAiSkillModels.skill, skill))
      .orderBy(asc(cAiSkillModels.position)),
  ]);
  return { skill, settings: settings ?? null, order: callOrder(settings?.defaultModel ?? null, rows.filter((r) => !modality || r.model.modality === modality)) };
}

/** 调用顺序:默认模型排第一,其余保持列表顺序(「设为默认」不改列表顺序) */
export function callOrder<T extends { model: { key: string } }>(defaultKey: string | null, list: T[]): T[] {
  const first = list.find((r) => r.model.key === defaultKey);
  return first ? [first, ...list.filter((r) => r !== first)] : list;
}

/**
 * 按调用顺序挑第一个能用的:没下线、渠道启用、渠道没在冷却、支持这次的参数(supports,图片视频配音用)、不在 skip 里
 * (skip = 这次调用已经试过的,渠道没收下请求时换下一个用)。都不能用返回 null。
 */
export function firstUsable(order: SkillModel[], opts: { supports?: (m: SkillModel) => boolean; skip?: ReadonlySet<string>; now?: Date } = {}): SkillModel | null {
  return order.find((m) => !opts.skip?.has(m.model.key) && !modelUnavailable(m.model, m.channel, opts.now) && (opts.supports?.(m) ?? true)) ?? null;
}

/**
 * 创作者点名的模型能不能用于这个技能(不看可用性):在这个技能(或共用选择器的技能)的模型顺序里,
 * 并且是默认模型,或者开放给创作者、技能允许自选。合规返回 null,否则返回给创作者看的原因。
 */
export function namedModelProblem(model: CAiModelRow, plans: SkillPlan[]): string | null {
  const own = plans[0]!;
  const listed = plans.some((p) => p.order.some((m) => m.model.key === model.key));
  const isDefault = plans.some((p) => p.settings?.defaultModel === model.key);
  // 自选开关看选择器所在的技能(写画面提示词跟写视频提示词共用一个选择器)
  const picker = plans.find((p) => p.skill === (skillOf(own.skill)?.pickWith ?? own.skill)) ?? own;
  const choice = picker.settings?.creatorChoice ?? true;
  if (listed && (isDefault || (model.scope === 'creator' && choice))) return null;
  return `模型「${model.name}」不能用于「${skillLabel(own.skill)}」,请换一个模型`;
}

// ---------- 渠道账单(ADR-084) ----------

/** 一行渠道账单(渠道币种微元) */
export interface BillLine { day: string; model: string; requests: number; usage: Record<string, unknown>; originalMicro: number; settledMicro: number }
export interface BillReader {
  /** 这个渠道有没有账单接口 */
  supports(channel: CAiChannelRow): boolean;
  /** 读一段日期(含首尾,渠道的日界)的按日账单 */
  read(channel: CAiChannelRow, from: string, to: string): Promise<BillLine[]>;
}

/** 北京时间的日期(AICloud 账单按北京时间分日) */
export const beijingDay = (at: Date) => new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 10);

/**
 * 读有账单接口的渠道的账单(本月和上月,北京时间),整段替换进 c_ai_channel_bills,记下读取时间或错误。
 * onlyStale:只读超过这么久没读过的(agent 每小时看一次,12 小时读一回)。读取失败只记在渠道上,不影响别的渠道。
 */
export async function refreshChannelBills(db: ActiwaveDb, reader: BillReader, opts: { now?: Date; onlyStaleMs?: number } = {}) {
  const now = opts.now ?? new Date();
  const today = beijingDay(now);
  const from = `${new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10)}`;
  const channels = (await db.select().from(cAiChannels).orderBy(asc(cAiChannels.name))).filter((c) => reader.supports(c)
    && (!opts.onlyStaleMs || !c.billReadAt || now.getTime() - c.billReadAt.getTime() >= opts.onlyStaleMs));
  const results: Array<{ channel: CAiChannelRow; rows: number; error: string | null }> = [];
  for (const channel of channels) {
    try {
      const lines = await reader.read(channel, from, today);
      await db.transaction(async (tx) => {
        await tx.delete(cAiChannelBills).where(and(eq(cAiChannelBills.channelId, channel.id), gte(cAiChannelBills.day, from), lte(cAiChannelBills.day, today)));
        if (lines.length) await tx.insert(cAiChannelBills).values(lines.map((l) => ({ channelId: channel.id, ...l, fetchedAt: now })));
        await tx.update(cAiChannels).set({ billReadAt: now, billError: null }).where(eq(cAiChannels.id, channel.id));
      });
      results.push({ channel, rows: lines.length, error: null });
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      await db.update(cAiChannels).set({ billError: error }).where(eq(cAiChannels.id, channel.id));
      results.push({ channel, rows: 0, error });
    }
  }
  return results;
}
