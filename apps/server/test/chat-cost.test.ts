/**
 * 文本调用按回报的缓存用量计费(ADR-086):promptTokens 含缓存;缓存部分拆出来按缓存单价算,
 * 没配缓存单价时按输入价算(和不拆一样),没回报缓存时和以前完全一样。
 */
import { describe, expect, it } from 'vitest';
import { BudgetError, chatCost } from '@actiwave/db/budget';
import type { GenerationContext, PriceTable } from '@actiwave/db';

/** 每百万 token 输入 2 元、输出 8 元(AICloud DeepSeek 的成本价),成本按微元 */
const DEEPSEEK: PriceTable = [{ unit: 'input_mtok', price: 2_000_000 }, { unit: 'output_mtok', price: 8_000_000 }];
const ctx = (cost: PriceTable): GenerationContext => ({
  protocol: 'aicloud', baseUrl: '', upstream: 'deepseek', modelKey: 'deepseek', channelId: '00000000-0000-0000-0000-000000000000',
  currency: 'CNY', cost, costVersion: 'v1',
});

describe('chatCost 的缓存用量', () => {
  it('没回报缓存:和以前一样', () => {
    const cost = chatCost(ctx(DEEPSEEK), { promptTokens: 2213, completionTokens: 40 })!;
    expect(cost.usage).toEqual({ inputTokens: 2213, outputTokens: 40 });
    expect(cost.micro).toBe(2213 * 2 + 40 * 8);
  });

  it('回报了缓存命中、没配缓存单价:拆开记用量,钱按输入价算,总数不变', () => {
    const plain = chatCost(ctx(DEEPSEEK), { promptTokens: 2213, completionTokens: 40 })!;
    const cached = chatCost(ctx(DEEPSEEK), { promptTokens: 2213, completionTokens: 40, cacheReadTokens: 2048, cacheWriteTokens: 0 })!;
    expect(cached.usage).toEqual({ inputTokens: 165, outputTokens: 40, cacheReadTokens: 2048 });
    expect(cached.micro).toBe(plain.micro);
    expect(cached.milli).toBe(plain.milli);
  });

  it('配了缓存单价:缓存部分按缓存价算', () => {
    const table: PriceTable = [...DEEPSEEK, { unit: 'cache_read_mtok', price: 500_000 }, { unit: 'cache_write_mtok', price: 2_500_000 }];
    const cost = chatCost(ctx(table), { promptTokens: 2213, completionTokens: 40, cacheReadTokens: 2000, cacheWriteTokens: 100 })!;
    expect(cost.usage).toEqual({ inputTokens: 113, outputTokens: 40, cacheReadTokens: 2000, cacheWriteTokens: 100 });
    expect(cost.micro).toBe(113 * 2 + 40 * 8 + 2000 * 0.5 + 100 * 2.5);
  });

  it('缓存数比输入还大(渠道回报有误):未缓存的输入记 0,不出负数', () => {
    const cost = chatCost(ctx(DEEPSEEK), { promptTokens: 100, completionTokens: 1, cacheReadTokens: 150 })!;
    expect(cost.usage).toEqual({ inputTokens: 0, outputTokens: 1, cacheReadTokens: 150 });
  });

  it('缓存数不是非负整数:报错,调用方转待核对', () => {
    expect(() => chatCost(ctx(DEEPSEEK), { promptTokens: 100, completionTokens: 1, cacheReadTokens: -1 })).toThrow(BudgetError);
    expect(() => chatCost(ctx(DEEPSEEK), { promptTokens: 100, completionTokens: 1, cacheReadTokens: 1.5 })).toThrow(BudgetError);
  });
});
