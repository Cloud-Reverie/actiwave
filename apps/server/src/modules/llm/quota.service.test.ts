import { describe, expect, it } from 'vitest';
import { chatActual, estimateVideoTokens, generationActual, quoteCost, windowStart } from '@actiwave/db/budget';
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

describe('视频按分辨率计价(ADR-078)', () => {
  // Seedance 2.5:官网 70/77 元每百万 token 的 7 折;H3:0.5/0.8 元每秒
  const seedance = { ...context, videoPricing: { unit: 'mtoken' as const, rates: { '480p': 49000, '720p': 49000, '1080p': 53900 } } };
  const h3 = { ...context, videoPricing: { unit: 'second' as const, rates: { '768P': 500, '2K': 800 } } };
  it('token 估算与火山方舟算例一致:720p 5 秒 108000 token,1080p 5 秒 243000', () => {
    expect(estimateVideoTokens(5, '720p')).toBe(108000);
    expect(estimateVideoTokens(5, '1080P')).toBe(243000);
  });
  it('预占按请求的时长与分辨率;按秒价不分大小写', () => {
    expect(quoteCost(seedance, 'video', { inputBytes: 0, video: { durationSec: 5, resolution: '720p' } })).toBe(5292);
    expect(quoteCost(h3, 'video', { inputBytes: 0, video: { durationSec: 6, resolution: '2k' } })).toBe(4800);
    // 没给分辨率(旧请求):按最贵一档
    expect(quoteCost(h3, 'video', { inputBytes: 0, video: { durationSec: 10 } })).toBe(8000);
    expect(() => quoteCost(h3, 'video', { inputBytes: 0, video: { durationSec: 6, resolution: '1080p' } })).toThrow(/1080p 的价格/);
    expect(() => quoteCost(h3, 'video', { inputBytes: 0 })).toThrow(/时长/);
  });
  it('结算:实际提交规格优先,token 模型用渠道回报的用量', () => {
    const input = { durationSec: 5, resolution: '1080p', appliedRequest: { durationSec: 5, resolution: '720p', usage: { completionTokens: 100000 } } };
    expect(generationActual(seedance, 'video', input)).toBe(4900);
    expect(generationActual(seedance, 'video', { durationSec: 5, appliedRequest: { durationSec: 5, resolution: '720p' } })).toBe(5292);
    expect(generationActual(h3, 'video', { durationSec: 6, appliedRequest: { durationSec: 6, resolution: '768P' } })).toBe(3000);
  });
});
