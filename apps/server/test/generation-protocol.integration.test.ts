import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { cAiLedger, cAiChannels, cAiModels, cAssets, cGenerationExecutions, cProjects, cShots, users } from '@actiwave/db';
import type { PriceTable } from '@actiwave/db/price';
import { clearSkill, cost, writeSkillModels } from './ai-fixtures';
import { createDb } from '@actiwave/db/node';
import { claimExecution, dispatchGeneration, ensureGenerationExecutions, updateExecution } from '@actiwave/db/jobs';
import { assetGenerateJob, assetVideoJob, createQueue, JOB_SPECS } from '@actiwave/queue';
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
  const [channel] = await db.insert(cAiChannels).values({ name: unique, protocol: 'mock', baseUrl: 'https://mock.local', apiKeyEnc: encryptSecret('mock', appSecret) }).returning();
  // 默认价目:图片每张 100 毫元,视频每条 200,配音每次 200
  const table = kind === 'image' ? cost.image(100) : kind === 'video' ? cost.clip({ '6s': 200, '10s': 200 }) : cost.call(200);
  const [model] = await db.insert(cAiModels).values({ key: `gen-${unique.slice(0, 8)}`, name: unique, modality: kind, channelId: channel!.id, upstream: unique,
    cost: table, costVersion: JSON.stringify(table) }).returning();
  await writeSkillModels(db, unique, [model!.key]);
  const [asset] = await db.transaction(async tx => {
    const rows = await tx.insert(cAssets).values({ projectId: project!.id, kind, provenance: { prompt: 'test', skill: unique, ...extra } }).returning();
    await ensureGenerationExecutions(tx, rows[0]!);
    return rows;
  });
  const [execution] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, asset!.id));
  return { asset: asset!, execution: execution!, model: model!, channel: channel!, project: project!, user: user! };
}
/** 改模型的成本价目(受理前改才影响这次) */
const setCost = (key: string, table: PriceTable) => db.update(cAiModels).set({ cost: table, costVersion: JSON.stringify(table) }).where(eq(cAiModels.key, key));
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
  const usage = await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, f.execution.id), eq(cAiLedger.status, 'settled')));
  expect(usage).toHaveLength(1);
  expect(usage[0]!.costMilli).toBe(100);
});

it('AI 图片节点还没挑过图:先出好的一张自动用上,之后出的不替换;节点删了也不影响出图(ADR-094)', async () => {
  const node = { shotId: 's1', nodeId: 'node_ai', beatId: 'b1', candidates: 2 };
  const f = await fixture('image', { ...node, candidate: 1 });
  const doc = { id: 's1', intent: '', beats: [], effects: [] };
  const board = { nodes: [{ id: 'node_other', kind: 'imageAi' }, { id: 'node_ai', kind: 'imageAi', count: 2 }], beats: [] };
  const [shot] = await db.insert(cShots).values({ projectId: f.project.id, slug: 's1', doc, board }).returning();
  const second = await db.transaction(async tx => {
    const [row] = await tx.insert(cAssets).values({ projectId: f.project.id, kind: 'image', provenance: { ...(f.asset.provenance as object), candidate: 2 } }).returning();
    await ensureGenerationExecutions(tx, row!);
    return row!;
  });
  const readShot = async () => (await db.select().from(cShots).where(eq(cShots.id, shot!.id)))[0]!;
  const run = (id: string) => processImageJob(id, { ...deps, imageFactory: () => new MockImageGenerator() });

  await run(second.id);
  const picked = { ...board, nodes: [board.nodes[0], { ...board.nodes[1], picked: { assetId: second.id } }] };
  // 平台自己写的这一下不动 updated_at:恢复点按人的改动间隔来留
  expect(await readShot()).toMatchObject({ board: picked, revision: 2, updatedAt: shot!.updatedAt });
  await run(f.asset.id);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect(await readShot()).toMatchObject({ board: picked, revision: 2 });

  const gone = await fixture('image', { ...node, nodeId: 'node_gone' });
  await run(gone.asset.id);
  expect((await readAsset(gone.asset.id)).status).toBe('ready');
});

it('已计费返回但转存失败,重投只下载原产物,不重新生成或重复记账', async () => {
  const f = await fixture();
  const generator = new MockImageGenerator();
  const generate = vi.spyOn(generator, 'generate');
  const put = vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('injected disk failure'));
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect((await readRun(f.execution.id)).status).toBe('materializing');
  // 渠道已出图、产物还没存好:成本先记上,状态仍是预占(取回中),存好才结算
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, f.execution.id)))[0]).toMatchObject({ status: 'held', costMilli: 100 });
  put.mockRestore();
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, f.execution.id), eq(cAiLedger.status, 'settled')))).toHaveLength(1);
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

it('视频固定提交时的模型和价格;改价、改路由、停用渠道后仍续查原任务,渠道换的地址和密钥就地生效', async () => {
  const f = await fixture('video', { firstFrameAssetId: randomUUID(), durationSec: 6 });
  await setCost(f.model.key, cost.clip({ '6s': 200, '10s': 300 }));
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
  expect((await db.select().from(cAiLedger).where(eq(cAiLedger.callId, f.execution.id)))[0]!.estimatedMilli).toBe(200);
  await setCost(f.model.key, cost.clip({ '6s': 999, '10s': 999 }));
  await db.update(cAiChannels).set({ enabled: false, baseUrl: 'https://moved.local', apiKeyEnc: encryptSecret('rotated', appSecret) }).where(eq(cAiChannels.id, f.channel.id));
  await clearSkill(db, f.model.upstream);
  await processVideoJob(f.asset.id, { ...deps, videoFactory: factory });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(submitted.vendorTaskId);
  expect(factory.mock.calls[1]).toMatchObject(['mock', { model: f.model.upstream, baseUrl: 'https://moved.local', apiKey: 'rotated' }]);
  expect((await readAsset(f.asset.id)).status).toBe('ready');
  expect((await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, f.execution.id), eq(cAiLedger.status, 'settled'))))[0]!.costMilli).toBe(200);
  await expect(db.delete(cAiChannels).where(eq(cAiChannels.id, f.channel.id))).rejects.toThrow();
});

it('对白配音:合成音频落盘为 mp3,时长进资产,按渠道计费字符结算,执行记录不留音频字节(ADR-058)', async () => {
  const f = await fixture('audio', { text: '欢迎登上鹦鹉螺号。', voice: 'minimax:male-qn-jingying' });
  await setCost(f.model.key, cost.kchar(300));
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
  const usage = await db.select().from(cAiLedger).where(and(eq(cAiLedger.callId, f.execution.id), eq(cAiLedger.status, 'settled')));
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
  expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.projectId, f.project.id), eq(cAiLedger.status, 'settled')))).toHaveLength(5);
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
  const usage = await db.select().from(cAiLedger).where(and(eq(cAiLedger.projectId, f.project.id), eq(cAiLedger.status, 'settled')));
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
  const saved = await readRun(f.execution.id);
  expect(saved.result?.sha256).toBeTruthy();
  // 链接改成连不上的地址:若还去下载就会失败,资产停在转存中
  await db.update(cGenerationExecutions).set({ result: { ...saved.result!, url: 'http://127.0.0.1:59999/expired.png' } })
    .where(eq(cGenerationExecutions.id, saved.id));
  await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await readRun(f.execution.id)).status).toBe('succeeded');
  expect((await readAsset(f.asset.id)).status).toBe('ready');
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
  expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.projectId, f.project.id), eq(cAiLedger.status, 'settled')))).toHaveLength(0);
});


// ---------- 恢复扫描不重复投递(P-114) ----------

/** 受理:资产与执行记录建好后,队列任务在同一事务里入队(与 server 受理路径一致) */
async function accept(kind: 'image' | 'video' | 'audio', extra: Record<string, unknown> = {}) {
  const f = await fixture(kind, extra);
  await db.transaction(async tx => {
    expect(await dispatchGeneration(tx, queue, kind === 'video' ? assetVideoJob : assetGenerateJob, f.asset.id)).toBeTruthy();
  });
  return f;
}
async function videoFixture() {
  const f = await fixture('video', { firstFrameAssetId: randomUUID(), durationSec: 6 });
  await setCost(f.model.key, cost.clip({ '6s': 200, '10s': 300 }));
  const frameId = String((f.asset.provenance as Record<string, unknown>).firstFrameAssetId);
  await db.insert(cAssets).values({ id: frameId, projectId: f.project.id, kind: 'image', status: 'ready', source: 'upload', storageKey: `${frameId}.png` });
  await storage.put(`${frameId}.png`, new Uint8Array([1, 2, 3]));
  return f;
}
const slots = (...names: string[]) => ({ items: names.map(slot => ({ slot, prompt: 'p' })) });
const runsOf = (assetId: string) => db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assetId)).orderBy(asc(cGenerationExecutions.slot));
const jobsOf = async (name: string, assetId: string) => Array.from(await db.execute(sql`select id, state from pgboss.job
  where name = ${name} and data->>'assetId' = ${assetId} order by created_on, id`)) as Array<{ id: string; state: string }>;
const createdJobs = async (name: string, assetId: string) => (await jobsOf(name, assetId)).filter(j => j.state === 'created');
/** 恢复投递宽限已过(真实环境是排队超过 30 秒) */
const elapse = (assetId: string) => db.update(cGenerationExecutions).set({ nextDispatchAt: new Date(Date.now() - 1000) })
  .where(eq(cGenerationExecutions.assetId, assetId));
/** 测试直接调用处理函数,不经队列消费;用它把任务标成已被 worker 取走或已处理完 */
const markJobs = (name: string, assetId: string, state: 'active' | 'completed') => db.execute(sql`update pgboss.job
  set state = ${state}::pgboss.job_state, started_on = now(), completed_on = case when ${state} = 'completed' then now() end
  where name = ${name} and data->>'assetId' = ${assetId} and state = 'created'`);
const removeJobs = (name: string, assetId: string) => db.execute(sql`delete from pgboss.job where name = ${name} and data->>'assetId' = ${assetId}`);

describe('恢复扫描不重复投递(P-114)', () => {
  it('任务还在队列里等 worker 时只续期不补投;任务已被取走、槽位还没轮到也一样', async () => {
    const f = await accept('image', slots('front', 'back', 'left'));
    for (let i = 0; i < 3; i++) { await elapse(f.asset.id); await recoverJobs(deps); }
    expect(await jobsOf(assetGenerateJob.name, f.asset.id)).toHaveLength(1);
    const runs = await runsOf(f.asset.id);
    expect(runs.map(r => r.status)).toEqual(['queued', 'queued', 'queued']);
    expect(runs.every(r => r.nextDispatchAt.getTime() > Date.now())).toBe(true);

    await markJobs(assetGenerateJob.name, f.asset.id, 'active');
    await elapse(f.asset.id); await recoverJobs(deps);
    expect(await jobsOf(assetGenerateJob.name, f.asset.id)).toHaveLength(1);
    await processImageJob(f.asset.id, { ...deps, imageFactory: () => new MockImageGenerator() });
    expect((await readAsset(f.asset.id)).status).toBe('ready');
  });

  it('任务丢失(被清掉)时一个扫描周期内补投,同一图组只补一条,补投后照常生成且不重复计费', async () => {
    const f = await accept('image', slots('front', 'back'));
    await removeJobs(assetGenerateJob.name, f.asset.id);
    await elapse(f.asset.id);
    await recoverJobs(deps);
    const jobs = await jobsOf(assetGenerateJob.name, f.asset.id);
    expect(jobs.map(j => j.state)).toEqual(['created']);
    expect((await runsOf(f.asset.id)).map(r => r.queueJobId)).toEqual([jobs[0]!.id, jobs[0]!.id]);

    const generator = new MockImageGenerator();
    const generate = vi.spyOn(generator, 'generate');
    await processImageJob(f.asset.id, { ...deps, imageFactory: () => generator });
    expect(generate).toHaveBeenCalledTimes(2);
    expect((await readAsset(f.asset.id)).status).toBe('ready');
    expect(await db.select().from(cAiLedger).where(and(eq(cAiLedger.projectId, f.project.id), eq(cAiLedger.status, 'settled')))).toHaveLength(2);
  });

  it('领取后进程崩溃:任务仍是 active,租约过期后补投一条,同组还没轮到的槽位跟着新任务走', async () => {
    const f = await accept('image', slots('front', 'back'));
    await markJobs(assetGenerateJob.name, f.asset.id, 'active');
    const front = (await runsOf(f.asset.id)).find(r => r.slot === 'front')!;
    expect(await claimExecution(db, front.id)).toBeTruthy();
    await db.update(cGenerationExecutions).set({ leaseExpiresAt: new Date(0) }).where(eq(cGenerationExecutions.id, front.id));
    await elapse(f.asset.id);
    await recoverJobs(deps);
    expect((await readRun(front.id)).status).toBe('queued');
    const jobs = await jobsOf(assetGenerateJob.name, f.asset.id);
    expect(jobs.map(j => j.state)).toEqual(['active', 'created']);
    expect((await runsOf(f.asset.id)).map(r => r.queueJobId)).toEqual([jobs[1]!.id, jobs[1]!.id]);
  });

  it('已提交视频:轮询任务排队时不补投;轮询任务入队前进程中断,恢复只补一条续查任务,不重新提交', async () => {
    const f = await videoFixture();
    const generator = new MockVideoGenerator({ delayMs: 60_000 });
    const submit = vi.spyOn(generator, 'submit');
    const videoDeps = { ...deps, videoFactory: () => generator };
    await processVideoJob(f.asset.id, videoDeps);
    const submitted = await readRun(f.execution.id);
    expect(submitted.status).toBe('submitted');
    expect(await createdJobs(assetVideoJob.name, f.asset.id)).toHaveLength(1);

    // 视频 worker 只有一个,轮询任务可能排在别的视频后面:扫描不补投
    await elapse(f.asset.id); await recoverJobs(deps);
    expect(await createdJobs(assetVideoJob.name, f.asset.id)).toHaveLength(1);

    // worker 取走轮询任务,渠道仍在处理;登记下一次轮询后、入队前进程中断
    await markJobs(assetVideoJob.name, f.asset.id, 'completed');
    const send = vi.spyOn(queue, 'send').mockRejectedValueOnce(new Error('injected crash before enqueue'));
    await processVideoJob(f.asset.id, videoDeps);
    send.mockRestore();
    expect(await createdJobs(assetVideoJob.name, f.asset.id)).toHaveLength(0);
    expect((await readRun(f.execution.id)).status).toBe('submitted');

    await elapse(f.asset.id); await recoverJobs(deps);
    const jobs = await createdJobs(assetVideoJob.name, f.asset.id);
    expect(jobs).toHaveLength(1);
    const recovered = await readRun(f.execution.id);
    expect(recovered).toMatchObject({ status: 'submitted', vendorTaskId: submitted.vendorTaskId, queueJobId: jobs[0]!.id });

    const finished = new MockVideoGenerator();
    const query = vi.spyOn(finished, 'query');
    await processVideoJob(f.asset.id, { ...deps, videoFactory: () => finished });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(submitted.vendorTaskId);
    expect((await readAsset(f.asset.id)).status).toBe('ready');
  });

  it('多个扫描并发处理同一图组:任务在排队时都不补投,任务丢失时合计只补一条', async () => {
    const f = await accept('image', slots('front', 'back', 'left'));
    await elapse(f.asset.id);
    await Promise.all([recoverJobs(deps), recoverJobs(deps), recoverJobs(deps)]);
    expect(await jobsOf(assetGenerateJob.name, f.asset.id)).toHaveLength(1);

    await removeJobs(assetGenerateJob.name, f.asset.id);
    await elapse(f.asset.id);
    await Promise.all([recoverJobs(deps), recoverJobs(deps), recoverJobs(deps)]);
    expect(await jobsOf(assetGenerateJob.name, f.asset.id)).toHaveLength(1);
  });
});
