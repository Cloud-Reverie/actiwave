/**
 * 技能的模型顺序(ADR-083):渠道明确没收下请求(连不上、429、5xx)时,跟着技能默认走的调用换到顺序里下一个能用、
 * 支持这次参数的模型,按新模型重新计价;创作者点名的不换;渠道可能已经收下的(超时、4xx)不换。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { cAiLedger, cAiChannels, cAiModels, cAssets, cGenerationExecutions, cProjects, users } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { createDb } from '@actiwave/db/node';
import { ensureGenerationExecutions } from '@actiwave/db/jobs';
import { createQueue, JOB_SPECS } from '@actiwave/queue';
import { FakeStorage } from '@actiwave/storage';
import { MockProvider, encryptSecret, type ChatRequest, type ChatResult } from '@actiwave/llm';
import { MockImageGenerator, MockVideoGenerator } from '@actiwave/generation';
import { processImageJob } from '../../agent/src/jobs/asset-generate';
import { processVideoJob } from '../../agent/src/jobs/asset-video';
import { cost, writeSkillModels } from './ai-fixtures';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { LlmService } from '../src/modules/llm/llm.service';

const db = createDb(process.env.DATABASE_URL!, 10);
const queue = createQueue(process.env.DATABASE_URL!);
const storage = new FakeStorage();
const appSecret = process.env.APP_SECRET!;
const deps = { db, queue, storage, appSecret };
let app: NestFastifyApplication;

beforeAll(async () => {
  await truncateUsers();
  await queue.start();
  for (const spec of JOB_SPECS) await queue.ensure(spec);
  app = await createTestApp();
});
afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await queue.stop();
  await db.$client.end();
});

const unavailable = () => Object.assign(new Error('upstream 503 Service Unavailable'), { status: 503 });

/** 一个渠道上的一个模型;protocol 决定能力表(mock 什么都支持) */
async function addModel(kind: 'chat' | 'image' | 'video', table: PriceTable, opts: { protocol?: string; upstream?: string; scope?: 'creator' | 'internal' } = {}) {
  const unique = randomUUID();
  const [channel] = await db.insert(cAiChannels).values({ name: unique, protocol: opts.protocol ?? 'mock', baseUrl: `https://${unique}.mock.local`,
    apiKeyEnc: encryptSecret('mock', appSecret) }).returning();
  const [model] = await db.insert(cAiModels).values({ key: `sw-${unique.slice(0, 8)}`, name: `模型 ${unique.slice(0, 4)}`, modality: kind, channelId: channel!.id,
    upstream: opts.upstream ?? unique, cost: table, costVersion: JSON.stringify(table), scope: opts.scope ?? 'creator' }).returning();
  return { model: model!, channel: channel! };
}

/** 一个用代码清单外技能键的生成任务(技能的模型顺序直接写库) */
async function task(kind: 'image' | 'video', skill: string, provenance: Record<string, unknown>) {
  const unique = randomUUID();
  const [user] = await db.insert(users).values({ username: unique, nickname: 'switch', passwordHash: 'not-for-login' }).returning();
  const [project] = await db.insert(cProjects).values({ ownerId: user!.id, title: '换模型' }).returning();
  const [asset] = await db.transaction(async (tx) => {
    const rows = await tx.insert(cAssets).values({ projectId: project!.id, kind, provenance: { prompt: '雾巷', skill, ...provenance } }).returning();
    await ensureGenerationExecutions(tx, rows[0]!);
    return rows;
  });
  const [run] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, asset!.id));
  return { asset: asset!, run: run! };
}
const readRun = async (id: string) => (await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)))[0]!;
const readAsset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;
const reservation = async (callId: string) => (await db.select().from(cAiLedger).where(eq(cAiLedger.callId, callId)))[0]!;

describe('图片和视频:在执行时换模型', () => {
  it('图片:第一个模型的渠道返回 503,换到第二个,按第二个的价格结算,记下试过的模型', async () => {
    const bad = await addModel('image', cost.image(100));
    const good = await addModel('image', cost.image(300));
    const skill = `switch-image-${randomUUID()}`;
    await writeSkillModels(db, skill, [bad.model.key, good.model.key]);
    const { asset, run } = await task('image', skill, {});
    const failing = new MockImageGenerator();
    vi.spyOn(failing, 'generate').mockRejectedValue(unavailable());
    const working = new MockImageGenerator();
    const factory = vi.fn((_type: string, cfg?: { model?: string }) => (cfg?.model === bad.model.upstream ? failing : working));
    await processImageJob(asset.id, { ...deps, imageFactory: factory as never });
    expect(factory.mock.calls.map((c) => c[1]?.model)).toEqual([bad.model.upstream, good.model.upstream]);
    const after = await readRun(run.id);
    expect(after).toMatchObject({ status: 'succeeded', modelKey: good.model.key, channelId: good.channel.id });
    expect(after.input.triedModels).toEqual([bad.model.key]);
    expect((await readAsset(asset.id)).status).toBe('ready');
    const usage = await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, run.id), eq(cAiLedger.status, 'settled')));
    expect(usage.map((u) => u.costMilli)).toEqual([300]);
    expect(await reservation(run.id)).toMatchObject({ status: 'settled', costMilli: 300 });
  });

  it('图片:创作者点名的模型不换,渠道 503 照原来的处理(进人工核对)', async () => {
    const bad = await addModel('image', cost.image(100));
    const good = await addModel('image', cost.image(300));
    const skill = `switch-named-${randomUUID()}`;
    await writeSkillModels(db, skill, [bad.model.key, good.model.key]);
    const { asset, run } = await task('image', skill, { modelKey: bad.model.key });
    const failing = new MockImageGenerator();
    vi.spyOn(failing, 'generate').mockRejectedValue(unavailable());
    const factory = vi.fn(() => failing);
    await processImageJob(asset.id, { ...deps, imageFactory: factory });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(await readRun(run.id)).toMatchObject({ status: 'needs_reconciliation', modelKey: bad.model.key });
  });

  it('图片:渠道可能已经收下(超时、连接中途断开)不换', async () => {
    const bad = await addModel('image', cost.image(100));
    const good = await addModel('image', cost.image(300));
    const skill = `switch-timeout-${randomUUID()}`;
    await writeSkillModels(db, skill, [bad.model.key, good.model.key]);
    const { asset, run } = await task('image', skill, {});
    const failing = new MockImageGenerator();
    vi.spyOn(failing, 'generate').mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    const factory = vi.fn(() => failing);
    await processImageJob(asset.id, { ...deps, imageFactory: factory });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(await readRun(run.id)).toMatchObject({ status: 'needs_reconciliation', modelKey: bad.model.key });
  });

  it('视频:提交时 429 换下一个支持这次参数的模型(跳过不支持的),按新模型重新预占', async () => {
    const bad = await addModel('video', cost.clip({ '6s': 200, '10s': 400 }));
    // 海螺 2.3 没有 720p:这次用不了,跳过
    const hailuo = await addModel('video', cost.clip({ '6s': 2000, '10s': 4000 }), { protocol: 'minimax', upstream: 'MiniMax-Hailuo-2.3' });
    const good = await addModel('video', cost.clip({ '6s': 500, '10s': 900 }));
    const skill = `switch-video-${randomUUID()}`;
    await writeSkillModels(db, skill, [bad.model.key, hailuo.model.key, good.model.key]);
    const { asset, run } = await task('video', skill, { durationSec: 6, resolution: '720p' });
    const failing = new MockVideoGenerator();
    vi.spyOn(failing, 'submit').mockRejectedValue(Object.assign(new Error('429 Too Many Requests'), { status: 429 }));
    const working = new MockVideoGenerator();
    const submit = vi.spyOn(working, 'submit');
    const factory = vi.fn((_type: string, cfg?: { model?: string }) => (cfg?.model === bad.model.upstream ? failing : working));
    await processVideoJob(asset.id, { ...deps, videoFactory: factory as never });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls.map((c) => c[1]?.model)).not.toContain('MiniMax-Hailuo-2.3');
    const after = await readRun(run.id);
    expect(after).toMatchObject({ modelKey: good.model.key, channelId: good.channel.id, vendorTaskId: expect.any(String) });
    expect(after.input.triedModels).toEqual([bad.model.key]);
    expect(after.context).toMatchObject({ modelKey: good.model.key, cost: cost.clip({ '6s': 500, '10s': 900 }) });
    expect((await reservation(run.id)).estimatedMilli).toBe(500);
  });

  it('视频:顺序里没有别的能用的模型,照原来的处理', async () => {
    const bad = await addModel('video', cost.clip({ '6s': 200, '10s': 400 }));
    const hailuo = await addModel('video', cost.clip({ '6s': 2000, '10s': 4000 }), { protocol: 'minimax', upstream: 'MiniMax-Hailuo-2.3' });
    const skill = `switch-none-${randomUUID()}`;
    await writeSkillModels(db, skill, [bad.model.key, hailuo.model.key]);
    const { asset, run } = await task('video', skill, { durationSec: 6, resolution: '720p' });
    const failing = new MockVideoGenerator();
    vi.spyOn(failing, 'submit').mockRejectedValue(unavailable());
    await processVideoJob(asset.id, { ...deps, videoFactory: () => failing });
    expect(await readRun(run.id)).toMatchObject({ status: 'needs_reconciliation', modelKey: bad.model.key });
  });
});

describe('文本:在调用时换模型', () => {
  class Failing extends MockProvider {
    override async chat(): Promise<ChatResult> { throw unavailable(); }
  }
  class Working extends MockProvider {
    models: string[] = [];
    override async chat(req: ChatRequest): Promise<ChatResult> {
      this.models.push(req.model);
      return { content: '好的', usage: { promptTokens: 10, completionTokens: 10 } };
    }
  }

  it('默认模型的渠道 503:换下一个,被换掉的那次预占释放;点名的模型不换', async () => {
    const bad = await addModel('chat', cost.chat(1, 1));
    const good = await addModel('chat', cost.chat(2, 2));
    const skill = 'codex.bio';
    await writeSkillModels(db, skill, [bad.model.key, good.model.key]);
    const working = new Working();
    vi.spyOn(LlmService.prototype as unknown as { instantiate: (p: string, baseUrl: string) => unknown }, 'instantiate')
      .mockImplementation((_p: string, baseUrl: string) => (baseUrl === bad.channel.baseUrl ? new Failing() : working));
    const llm = app.get(LlmService);
    const out = await llm.runSkillOnce(skill, { name: '沈砚' });
    expect(out.data).toBe('好的');
    expect(working.models).toEqual([good.model.upstream]);
    // 被换掉的那次:执行记录失败、预占释放、不记用量;换上的那次照常结算
    const [failed] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.modelKey, bad.model.key));
    expect(failed).toMatchObject({ status: 'failed' });
    expect(await reservation(failed!.id)).toMatchObject({ status: 'released' });
    expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, failed!.id), eq(cAiLedger.status, 'settled')))).toHaveLength(0);
    const [served] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.modelKey, good.model.key));
    expect(served).toMatchObject({ status: 'succeeded' });
    expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, served!.id), eq(cAiLedger.status, 'settled')))).toHaveLength(1);

    await expect(llm.runSkillOnce(skill, { name: '沈砚' }, { modelKey: bad.model.key })).rejects.toThrow(/503/);
    expect(working.models).toEqual([good.model.upstream]);
  });
});
