import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { cBudgetReservations, cAssets, cGenerationExecutions, cLlmModels, cLlmProviders, cLlmRoutes, cLlmUsage, cProjects, users } from '@actiwave/db';
import { createDb } from '@actiwave/db/node';
import { claimExecution, ensureGenerationExecutions, updateExecution } from '@actiwave/db/jobs';
import { createQueue, JOB_SPECS } from '@actiwave/queue';
import { FakeStorage } from '@actiwave/storage';
import { encryptSecret } from '@actiwave/llm';
import { MockImageGenerator, MockSpeechGenerator, MockVideoGenerator } from '@actiwave/generation';
import { processImageJob } from '../../agent/src/jobs/asset-generate';
import { processVideoJob } from '../../agent/src/jobs/asset-video';
import { recoverJobs } from '../../agent/src/jobs/recovery';
import { truncateUsers } from './helpers';

const db = createDb(process.env.DATABASE_URL!, 10);
const queue = createQueue(process.env.DATABASE_URL!);
const storage = new FakeStorage();
const appSecret = process.env.APP_SECRET!;
const deps = { db, queue, storage, appSecret };
beforeAll(async () => { await truncateUsers(); await queue.start(); for (const spec of JOB_SPECS) await queue.ensure(spec); });
afterAll(async () => { await queue.stop(); await db.$client.end(); });

async function fixture(kind: 'image' | 'video' | 'audio' = 'image', extra: Record<string, unknown> = {}) {
  const unique = randomUUID();
  const [user] = await db.insert(users).values({ username: unique, nickname: 'fixture', passwordHash: 'not-for-login' }).returning();
  const [project] = await db.insert(cProjects).values({ ownerId: user!.id, title: '执行协议' }).returning();
  const [provider] = await db.insert(cLlmProviders).values({ name: unique, type: 'mock', baseUrl: 'https://mock.local', apiKeyEnc: encryptSecret('mock', appSecret) }).returning();
  const [model] = await db.insert(cLlmModels).values({ providerId: provider!.id, model: unique, modality: kind, pricePerImageMilli: 100, pricePerCallMilli: 200 }).returning();
  await db.insert(cLlmRoutes).values({ skill: unique, modelId: model!.id });
  const [asset] = await db.transaction(async tx => {
    const rows = await tx.insert(cAssets).values({ projectId: project!.id, kind, provenance: { prompt: 'test', skill: unique, ...extra } }).returning();
    await ensureGenerationExecutions(tx, rows[0]!);
    return rows;
  });
  const [execution] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, asset!.id));
  return { asset: asset!, execution: execution!, model: model!, provider: provider!, project: project!, user: user! };
}
const readAsset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;
const readRun = async (id: string) => (await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id)))[0]!;

it('重复投递二十次只有一次真实图片调用和一次计费流水', async () => {
  const f = await fixture();
  const mock = new MockImageGenerator();
  const original = mock.generate.bind(mock);
  const generate = vi.spyOn(mock, 'generate').mockImplementation(async req => { await new Promise(r => setTimeout(r, 10)); return original(req); });
  await Promise.all(Array.from({ length: 20 }, () => processImageJob(f.asset.id, { ...deps, imageFactory: () => mock })));
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await readRun(f.execution.id)).input.appliedRequest).toMatchObject({ promptSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  const usage = await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, f.execution.id));
  expect(usage).toHaveLength(1);
  expect(usage[0]!.costMilli).toBe(100);
});

it('已计费返回但转存失败,重投只下载原产物,不重新生成或重复记账', async () => {
  const f = await fixture();
  const generator = new MockImageGenerator();
  const generate = vi.spyOn(generator, 'generate');
  const put = vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('injected disk failure'));
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect((await readRun(f.execution.id)).status).toBe('materializing');
  expect(await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, f.execution.id))).toHaveLength(1);
  put.mockRestore();
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect(await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, f.execution.id))).toHaveLength(1);
});

it('渠道请求发出后进程失联进入待核对,迟到响应不能覆盖或触发重提', async () => {
  const f = await fixture();
  let started!: () => void, finish!: (value: Awaited<ReturnType<MockImageGenerator['generate']>>) => void;
  const beginning = new Promise<void>(resolve => { started = resolve; });
  const generator = new MockImageGenerator();
  const output = await generator.generate({ prompt: 'test' });
  const generate = vi.spyOn(generator, 'generate').mockImplementation(() => { started(); return new Promise(resolve => { finish = resolve; }); });
  const task = processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  await beginning;
  await db.update(cGenerationExecutions).set({ leaseExpiresAt: new Date(0) }).where(eq(cGenerationExecutions.id, f.execution.id));
  await recoverJobs(deps);
  expect((await readRun(f.execution.id)).status).toBe('needs_reconciliation');
  finish(output); await task;
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await readAsset(f.asset.id)).meta).toMatchObject({ requiresReconciliation: true });
});

it('安全阶段的恢复与队列入队同事务,入队失败不留下半次恢复', async () => {
  const f = await fixture();
  const first = await claimExecution(db, f.execution.id);
  await db.update(cGenerationExecutions).set({ leaseExpiresAt: new Date(0) }).where(eq(cGenerationExecutions.id, f.execution.id));
  const send = vi.spyOn(queue, 'send').mockRejectedValueOnce(new Error('injected send failure'));
  await expect(recoverJobs(deps)).rejects.toThrow('injected send failure');
  expect((await readRun(f.execution.id)).status).toBe('running');
  send.mockRestore();
  await recoverJobs(deps);
  expect((await readRun(f.execution.id)).status).toBe('queued');
  const second = await claimExecution(db, f.execution.id);
  expect(second!.leaseToken).not.toBe(first!.leaseToken);
  expect(await updateExecution(db, f.execution.id, first!.leaseToken!, { status: 'succeeded' })).toBeNull();
  expect((await readRun(f.execution.id)).leaseToken).toBe(second!.leaseToken);
});

it('视频固定提交渠道/价格,改路由和禁用原渠道后仍续查原任务', async () => {
  const f = await fixture('video', { firstFrameAssetId: randomUUID(), durationSec: 6 });
  await db.update(cLlmModels).set({ priceVideo6Milli: 200, priceVideo10Milli: 300 }).where(eq(cLlmModels.id, f.model.id));
  const frameId = String((f.asset.provenance as Record<string, unknown>).firstFrameAssetId);
  await db.insert(cAssets).values({ id: frameId, projectId: f.project.id, kind: 'image', status: 'ready', source: 'upload', storageKey: 'frame.png' });
  await storage.put('frame.png', new Uint8Array([1, 2, 3]));
  const generator = new MockVideoGenerator();
  const submit = vi.spyOn(generator, 'submit');
  const query = vi.spyOn(generator, 'query');
  const factory = vi.fn((_type: string, _cfg?: unknown) => generator);
  await processVideoJob(f.asset.id, { ...deps, videoFactory: factory });
  const submitted = await readRun(f.execution.id);
  expect(submitted.vendorTaskId).toBeTruthy();
  expect((await db.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, f.execution.id)))[0]!.heldMilli).toBe(300);
  await db.update(cLlmModels).set({ pricePerCallMilli: 999, priceVideo6Milli: 999, priceVideo10Milli: 999 }).where(eq(cLlmModels.id, f.model.id));
  await db.update(cLlmProviders).set({ enabled: false, baseUrl: 'https://wrong.local' }).where(eq(cLlmProviders.id, f.provider.id));
  await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, f.model.model));
  await processVideoJob(f.asset.id, { ...deps, videoFactory: factory });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(submitted.vendorTaskId);
  expect(factory.mock.calls[1]).toMatchObject(['mock', { model: f.model.model, baseUrl: 'https://mock.local' }]);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect((await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, f.execution.id)))[0]!.costMilli).toBe(200);
  await expect(db.delete(cLlmProviders).where(eq(cLlmProviders.id, f.provider.id))).rejects.toThrow();
});

it('对白配音:合成音频落盘为 mp3,时长进资产,按渠道计费字符结算,执行记录不留音频字节(ADR-058)', async () => {
  const f = await fixture('audio', { text: '欢迎登上鹦鹉螺号。', voice: 'minimax:male-qn-jingying' });
  await db.update(cLlmModels).set({ pricePromptMilli: 300 }).where(eq(cLlmModels.id, f.model.id));
  const generator = new MockSpeechGenerator();
  const synth = vi.spyOn(generator, 'synthesize');
  await processImageJob(f.asset.id, { ...deps, speechFactory: () => generator });
  expect(synth).toHaveBeenCalledWith(expect.objectContaining({ text: '欢迎登上鹦鹉螺号。', voiceId: 'male-qn-jingying' }));
  const asset = await readAsset(f.asset.id);
  expect(asset.status).toBe('ready');
  expect(asset.provenance).toMatchObject({ durationMs: 9 * 250 });
  const run = await readRun(f.execution.id);
  expect(run.result).toMatchObject({ url: '', ext: 'mp3' });
  expect(run.input.appliedRequest).toMatchObject({ characters: 9, voice: 'male-qn-jingying' });
  const usage = await db.select().from(cLlmUsage).where(eq(cLlmUsage.operationId, f.execution.id));
  expect(usage[0]!.costMilli).toBe(3); // 9 字 × 300 / 1000 向上取整
});

it('图组槽位并发执行,并发数受 slotConcurrency 限制(整改计划 2.1)', async () => {
  const f = await fixture('image', { items: ['portrait', 'full_front', 'full_back', 'full_left', 'full_right'].map(slot => ({ slot, prompt: 'p' })) });
  const generator = new MockImageGenerator();
  const normal = generator.generate.bind(generator);
  let inflight = 0, peak = 0;
  vi.spyOn(generator, 'generate').mockImplementation(async req => {
    peak = Math.max(peak, ++inflight);
    // 每次调用停留足够久,让并发的槽位确实叠在一起;太短时 CI 机器慢,前几个槽位已结束、后面的才开始(偶发 peak=2)
    await new Promise(r => setTimeout(r, 250));
    inflight--;
    return normal(req);
  });
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator, slotConcurrency: 3 });
  expect(peak).toBe(3);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect(await db.select().from(cLlmUsage).where(eq(cLlmUsage.projectId, f.project.id))).toHaveLength(5);
});

it('图组逐槽位落盘,部分结果不明仍保留成功槽位与费用', async () => {
  const f = await fixture('image', { items: [{ slot: 'front', prompt: 'p' }, { slot: 'back', prompt: 'p' }] });
  const generator = new MockImageGenerator();
  const normal = generator.generate.bind(generator);
  vi.spyOn(generator, 'generate').mockImplementationOnce(normal).mockRejectedValueOnce(new Error('ambiguous network disconnect'));
  // 按调用顺序注入失败,槽位须串行,否则先到 generate 的槽位不确定
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator, slotConcurrency: 1 });
  const asset = await readAsset(f.asset.id);
  expect(asset.status).toBe('failed');
  expect((asset.provenance as { items: unknown[] }).items[0]).toMatchObject({ slot: 'front', ext: 'svg' });
  const runs = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, f.asset.id));
  expect(runs.map(r => r.status).sort()).toEqual(['needs_reconciliation', 'succeeded']);
  const usage = await db.select().from(cLlmUsage).where(eq(cLlmUsage.projectId, f.project.id));
  expect(usage).toHaveLength(1);
});


it('文件已落盘但终态未提交时按摘要恢复,即使下载 URL 已不可用也不重生成', async () => {
  const f = await fixture();
  const generator = new MockImageGenerator();
  const generate = vi.spyOn(generator, 'generate');
  const normal = storage.put.bind(storage);
  const put = vi.spyOn(storage, 'put').mockImplementationOnce(async (key, body) => { await normal(key, body); throw new Error('crash after write'); });
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  put.mockRestore();
  expect((await readRun(f.execution.id)).result?.sha256).toBeTruthy();
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('URL expired'));
  try {
    await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
    expect(fetch).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(1);
    expect((await readAsset(f.asset.id)).status).toBe('ready');
  } finally { fetch.mockRestore(); }
});

it('旧 generating 无渠道身份必须待核对,不能在重投时自动重新付费', async () => {
  const f = await fixture();
  await db.delete(cGenerationExecutions).where(eq(cGenerationExecutions.id, f.execution.id));
  await db.update(cAssets).set({ status: 'generating' }).where(eq(cAssets.id, f.asset.id));
  const factory = vi.fn(() => new MockImageGenerator());
  await processImageJob(f.asset.id, { ...deps, imageFactory: factory });
  expect(factory).not.toHaveBeenCalled();
  expect((await readAsset(f.asset.id)).meta).toMatchObject({ requiresReconciliation: true });
});


it('旧图组所有槽位已落盘但状态未就绪时直接恢复,不再次生成或伪造历史账单', async () => {
  const f = await fixture('image', { items: [{ slot: 'front', prompt: 'p', ext: 'png' }, { slot: 'back', prompt: 'p', ext: 'png' }] });
  await db.delete(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, f.asset.id));
  await db.update(cAssets).set({ status: 'generating' }).where(eq(cAssets.id, f.asset.id));
  const factory = vi.fn(() => new MockImageGenerator());
  await storage.put(`${f.project.id}/tmp/${f.asset.id}/front.png`, new Uint8Array([1]));
  await storage.put(`${f.project.id}/tmp/${f.asset.id}/back.png`, new Uint8Array([2]));
  await processImageJob(f.asset.id, { ...deps, imageFactory: factory });
  expect(factory).not.toHaveBeenCalled();
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect(await storage.get(`${f.project.id}/tmp/${f.asset.id}/front.png`)).toEqual(new Uint8Array([1]));
  expect(await db.select().from(cLlmUsage).where(eq(cLlmUsage.projectId, f.project.id))).toHaveLength(0);
});
