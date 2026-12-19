import { describe, expect, it } from 'vitest';
import type { GenerationContext } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { chatActual, estimateVideoTokens, generationActual, quoteCost, windowStart } from '@actiwave/db/budget';

/** 冻结的调用上下文(ADR-082):成本价目按渠道币种的微元记 */
const contextOf = (cost: PriceTable, currency: 'CNY' | 'USD' = 'CNY'): GenerationContext => ({
  protocol: 'mock', baseUrl: '', upstream: 'm', modelKey: 'm', channelId: '00000000-0000-0000-0000-000000000000',
  currency, cost, costVersion: 'v1',
});
// 文本:输入 10 元、输出 20 元每百万 token(= 旧的 10/20 毫元每千 token)
const chat = contextOf([{ unit: 'input_mtok', price: 10_000_000 }, { unit: 'output_mtok', price: 20_000_000 }]);

describe('预算报价与 UTC 窗口', () => {
  it('日周月起点跨年对齐', () => {
    const at = new Date('2027-01-03T23:59:59Z');
    expect(windowStart('daily', at).toISOString()).toBe('2027-01-03T00:00:00.000Z');
    expect(windowStart('weekly', at).toISOString()).toBe('2026-12-28T00:00:00.000Z');
    expect(windowStart('monthly', at).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
  it('缺少价格和输出上限拒绝,显式零价可接受', () => {
    expect(() => quoteCost(chat, 'image')).toThrow(/价格/);
    expect(() => quoteCost(chat, 'chat', { inputBytes: 100 })).toThrow(/上限/);
    expect(quoteCost(contextOf([{ unit: 'image', price: 0 }]), 'image')).toBe(0);
  });
  it('输入上界/输出上限报价,按实际 token 结算;缺 usage 不是零', () => {
    expect(quoteCost(chat, 'chat', { inputBytes: 1000, maxTokens: 2000 })).toBe(50);
    expect(chatActual(chat, { promptTokens: 100, completionTokens: 200 })).toBe(5);
    expect(chatActual(chat)).toBeNull();
    // 全免费的模型没回报用量也记 0
    expect(chatActual(contextOf([{ unit: 'input_mtok', price: 0 }, { unit: 'output_mtok', price: 0 }]))).toBe(0);
  });
  it('美元渠道按汇率折成人民币,向上取整', () => {
    const usd = contextOf([{ unit: 'image', price: 10_000 }], 'USD');
    expect(quoteCost(usd, 'image')).toBe(70);
    expect(quoteCost(contextOf([{ unit: 'image', price: 1 }]), 'image')).toBe(1);
  });
  it('配音:有每千字符价按字符,否则按次', () => {
    // 渠道没回报字符数时按计费字符数:5 个汉字算 10 个字符
    expect(generationActual(contextOf([{ unit: 'kchar', price: 200_000 }]), 'audio', { text: '一二三四五' })).toBe(2);
    expect(generationActual(contextOf([{ unit: 'kchar', price: 200_000 }]), 'audio', { text: 'x', appliedRequest: { characters: 5000 } })).toBe(1000);
    expect(generationActual(contextOf([{ unit: 'call', price: 300_000 }]), 'audio', { text: '任意' })).toBe(300);
  });
});

describe('视频按分辨率计价(ADR-078)', () => {
  // Seedance 2.5:官网 70/77 元每百万 token 的 7 折;H3:0.5/0.8 元每秒
  const seedance = contextOf([{ unit: 'video_mtok', tiers: { '480p': 49_000_000, '720p': 49_000_000, '1080p': 53_900_000 } }]);
  const h3 = contextOf([{ unit: 'second', tiers: { '768P': 500_000, '2K': 800_000 } }]);
  const hailuo = contextOf([{ unit: 'clip', tiers: { '6s': 2_000_000, '10s': 4_000_000 } }]);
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
  it('按条计价:落在不短于时长的最短一档,比最长一档还长的拒绝', () => {
    expect(quoteCost(hailuo, 'video', { inputBytes: 0, video: { durationSec: 5 } })).toBe(2000);
    expect(quoteCost(hailuo, 'video', { inputBytes: 0, video: { durationSec: 6 } })).toBe(2000);
    expect(quoteCost(hailuo, 'video', { inputBytes: 0, video: { durationSec: 8 } })).toBe(4000);
    expect(quoteCost(hailuo, 'video', { inputBytes: 0, video: { durationSec: 10 } })).toBe(4000);
    expect(() => quoteCost(hailuo, 'video', { inputBytes: 0, video: { durationSec: 12 } })).toThrow(/12s 及以上的价格/);
  });
  it('结算:实际提交规格优先,token 模型用渠道回报的用量', () => {
    const input = { durationSec: 5, resolution: '1080p', appliedRequest: { durationSec: 5, resolution: '720p', usage: { completionTokens: 100000 } } };
    expect(generationActual(seedance, 'video', input)).toBe(4900);
    expect(generationActual(seedance, 'video', { durationSec: 5, appliedRequest: { durationSec: 5, resolution: '720p' } })).toBe(5292);
    expect(generationActual(h3, 'video', { durationSec: 6, appliedRequest: { durationSec: 6, resolution: '768P' } })).toBe(3000);
  });
});
