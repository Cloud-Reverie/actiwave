/**
 * 账本的按天汇总与渠道账单读取(ADR-084):每 10 分钟把有改动的日子从账本重算进 c_ai_usage_daily;
 * 有账单接口的渠道(AICloud)每 12 小时读一次本月和上月的账单。启动时先跑一次;两件事都幂等、各自有锁或整段替换。
 */
import { refreshUsageDaily } from '@actiwave/db/budget';
import { refreshChannelBills, type BillReader } from '@actiwave/db/ai';
import { channelBillApi, decryptSecret, fetchAicloudBills } from '@actiwave/llm';
import type { ExecutionDeps } from './execution';
import { log } from '../log';

export const AI_ROLLUP_INTERVAL_MS = 10 * 60_000;
export const BILL_READ_EVERY_MS = 12 * 3600_000;

/** 账单读取器:密钥用 agent 的 APP_SECRET 解开,只读不改 */
export function billReader(appSecret: string, fetchImpl?: typeof fetch): BillReader {
  return {
    supports: (c) => c.enabled && channelBillApi(c.protocol, c.baseUrl),
    read: (c, from, to) => fetchAicloudBills({ baseUrl: c.baseUrl, apiKey: decryptSecret(c.apiKeyEnc, appSecret), from, to, fetch: fetchImpl }),
  };
}

export function startAiRollup(deps: Pick<ExecutionDeps, 'db' | 'appSecret'>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped || running) return;
    running = (async () => {
      const days = await refreshUsageDaily(deps.db);
      if (days) log.info('用量按天汇总已更新', { days });
      for (const r of await refreshChannelBills(deps.db, billReader(deps.appSecret), { onlyStaleMs: BILL_READ_EVERY_MS })) {
        if (r.error) log.warn('渠道账单读取失败', { channel: r.channel.name, error: r.error });
        else log.info('渠道账单已读取', { channel: r.channel.name, rows: r.rows });
      }
    })()
      .catch((error) => log.error('用量汇总或账单读取失败', { error: String(error) }))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(tick, AI_ROLLUP_INTERVAL_MS);
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
