/**
 * 渠道与模型层的服务端公共件(ADR-082,server 和 agent 共用):价目版本、渠道健康(连续失败冷却)、
 * 取用模型时的可用性判断。只在 Node 进程里用(版本算法依赖 node:crypto)。
 */
import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { ActiwaveDb } from './client';
import type { JobTransaction } from './jobs';
import { normalizePriceTable, type PriceTable } from './price';
import { cAiChannels, type CAiChannelRow, type CAiModelRow } from './schema';

/** 价目版本:规整后内容的 sha256(十六进制)。同样的价目永远同一个版本 */
export function priceVersion(table: PriceTable): string {
  return createHash('sha256').update(JSON.stringify(normalizePriceTable(table))).digest('hex');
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
