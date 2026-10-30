import { describe, expect, it } from 'vitest';
import { chatActual, quoteCost, windowStart } from '@actiwave/db/budget';
const context = { providerType: 'mock', baseUrl: '', model: 'm', priceVersion: 'v1', pricePerImageMilli: 100, pricePerCallMilli: 200, pricePromptMilli: 10, priceCompletionMilli: 20 };
describe('预算报价与 UTC 窗口', () => {
  it('日周月起点跨年对齐', () => {
    const at = new Date('2027-01-03T23:59:59Z');
    expect(windowStart('daily', at).toISOString()).toBe('2027-01-03T00:00:00.000Z');
    expect(windowStart('weekly', at).toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(windowStart('monthly', at).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
  it('缺少价格和输出上限拒绝,显式零价可接受', () => {
    expect(() => quoteCost({ ...context, pricePerImageMilli: null }, 'image')).toThrow(/价格/);
    expect(() => quoteCost(context, 'chat', { inputBytes: 100 })).toThrow(/上限/);
    expect(quoteCost({ ...context, pricePerImageMilli: 0 }, 'image')).toBe(0);
  });
  it('输入上界/输出上限报价,按实际 token 结算;缺 usage 不是零', () => {
    expect(quoteCost(context, 'chat', { inputBytes: 1000, maxTokens: 2000 })).toBe(50);
    expect(chatActual(context, { promptTokens: 100, completionTokens: 200 })).toBe(5);
    expect(chatActual(context)).toBeNull();
  });
});
