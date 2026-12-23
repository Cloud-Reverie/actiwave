/**
 * 用量与对账接口(ADR-084):后台的总览、报表、明细与详情、待核对与核对、渠道月度对账(账单读取用假的读取器),
 * 创作端的我的用量和作品花费。账本行直接写库(调用流程由 budget-protocol、generation-protocol 覆盖)。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, like } from 'drizzle-orm';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@actiwave/db/node';
import { cAiChannelBills, cAiChannelMonths, cAiLedger, cAiPools, cAssets, cGenerationExecutions } from '@actiwave/db';
import { beijingDay } from '@actiwave/db/ai';
import { ChannelBillsSchema, LedgerDetailSchema, LedgerPageSchema, MyUsageSchema, PendingListSchema, UsageOverviewSchema, UsageReportSchema, WorkSpendSchema } from '@actiwave/api';
import { createTestApp } from './app';
import { truncateUsers } from './helpers';
import { cost, createChannel, createModel } from './ai-fixtures';
import { poolTypeId } from './credit-fixtures';
import { wizardInput } from '../src/modules/projects/wizard.fixture';
import { UsersRepository } from '../src/modules/users/users.repository';
import { CasbinService } from '../src/common/casbin/casbin.service';
import { UsageService } from '../src/modules/llm/usage.service';

const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let creatorId: string, otherId: string, projectId: string, otherProjectId: string;
let channelId: string, spareChannelId: string, videoModel: string, chatModel: string;
let pendingCall: string, poolId: string;
const today = new Date().toISOString().slice(0, 10);
const month = beijingDay(new Date()).slice(0, 7);

async function register(name: string, role?: 'admin' | 'creator') {
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: `${name}_${Date.now()}`, password: 'password123' } });
  if (role) { await app.get(UsersRepository).grantRole(r.json().user.id, role); await app.get(CasbinService).reload(); }
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
}

/** 一次调用的执行记录(待核对需要真的调用 id) */
async function execution(project: string, status: 'needs_reconciliation' | 'succeeded' = 'needs_reconciliation') {
  const asset = randomUUID(), id = randomUUID();
  await db.insert(cAssets).values({ id: asset, projectId: project, kind: 'video', status: 'generating' });
  await db.insert(cGenerationExecutions).values({ id, assetId: asset, projectId: project, status, input: { prompt: '雾', skill: 'video.beat', durationSec: 5, resolution: '720p' },
    channelId, modelKey: videoModel, vendorTaskId: 'task-001' });
  return id;
}

type Row = Partial<typeof cAiLedger.$inferInsert>;
/** 点数按成本的 10 倍记(只为好算):预占按预估,已结算按成本,释放和未交付不扣 */
async function ledger(rows: Row[]) {
  await db.insert(cAiLedger).values(rows.map((r) => {
    const row = {
      payerId: creatorId, initiatorId: creatorId, projectId, skill: 'video.beat', kind: 'video' as const, modelKey: videoModel, channelId,
      upstream: 'u-video', origin: 'manual' as const, status: 'settled' as const, estimatedMilli: 1000, costMilli: 1000, costMicro: 1_000_000,
      currency: 'CNY' as const, mode: 'shadow' as const, acceptedAt: new Date(), settledAt: new Date(), ...r,
    };
    const tenfold = (n: number | null | undefined) => (n === null || n === undefined ? null : n * 10);
    return { listMpt: tenfold(row.costMilli ?? row.estimatedMilli), heldMpt: tenfold(row.estimatedMilli),
      chargedMpt: row.status === 'settled' ? tenfold(row.costMilli) : row.status === 'released' || row.status === 'undelivered' ? 0 : null, ...row };
  }));
}

beforeAll(async () => {
  await truncateUsers(); app = await createTestApp();
  ({ headers: admin } = await register('usage_admin', 'admin'));
  ({ headers: creator, id: creatorId } = await register('usage_creator', 'creator'));
  ({ headers: other, id: otherId } = await register('usage_other', 'creator'));
  projectId = (await app.inject({ method: 'POST', url: '/api/creator/projects', headers: creator, payload: { title: '雾都疑云' } })).json().id;
  otherProjectId = (await app.inject({ method: 'POST', url: '/api/creator/projects', headers: other, payload: { title: '上元灯楼' } })).json().id;
  channelId = await createChannel(app, admin, { protocol: 'mock', name: `用量渠道-${randomUUID().slice(0, 6)}`, baseUrl: 'https://mock.local' });
  spareChannelId = await createChannel(app, admin, { protocol: 'mock', name: `手填渠道-${randomUUID().slice(0, 6)}`, baseUrl: 'https://mock2.local' });
  videoModel = await createModel(app, admin, { channelId, upstream: 'u-video', modality: 'video', cost: cost.perSecond(200) });
  chatModel = await createModel(app, admin, { channelId, upstream: 'u-chat', modality: 'chat', cost: cost.chat(1, 1) });
  pendingCall = await execution(projectId);
  [{ id: poolId }] = await db.insert(cAiPools).values({ userId: creatorId, poolTypeId: await poolTypeId(db, '创作池'), source: 'gift', grantedMpt: 100_000, reason: '用量测试' })
    .returning({ id: cAiPools.id }) as [{ id: string }];
  await ledger([
    { costMilli: 1000, poolId },
    { costMilli: 2000, costMicro: 2_000_000, origin: 'batch', originRef: 'batch-1', poolId },
    { skill: 'shot.beat.videoprompt', kind: 'chat', modelKey: chatModel, upstream: 'u-chat', costMilli: 5, costMicro: 5000, estimatedMilli: 8,
      origin: 'assistant', usage: { inputTokens: 1200, outputTokens: 300 } },
    { status: 'undelivered', costMilli: 170, costMicro: 170_000, estimatedMilli: 170, reason: '渠道已出结果，平台未能取回产物' },
    { status: 'undelivered', costMilli: 170, costMicro: 170_000, estimatedMilli: 170, reason: '渠道已出结果，平台未能取回产物' },
    { status: 'released', costMilli: 0, costMicro: 0, settledAt: null },
    { callId: pendingCall, status: 'needs_reconciliation', costMilli: null, costMicro: null, estimatedMilli: 2500, settledAt: null, reason: '查询超时', poolId },
    { payerId: otherId, initiatorId: otherId, projectId: otherProjectId, costMilli: 4000, costMicro: 4_000_000 },
  ]);
});
afterAll(async () => {
  await db.delete(cAiChannelBills).where(eq(cAiChannelBills.channelId, channelId));
  await db.delete(cAiChannelMonths).where(eq(cAiChannelMonths.channelId, spareChannelId));
  await app.close(); await db.$client.end();
});

describe('后台', () => {
  it('非管理员读不到用量与对账', async () => {
    for (const url of ['/api/admin/ai/usage/overview', '/api/admin/ai/usage/ledger', `/api/admin/ai/usage/bills?month=${month}`]) {
      expect((await app.inject({ method: 'GET', url, headers: creator })).statusCode).toBe(403);
    }
  });

  it('总览:今日成本含未交付、不含未结算;在途按预估;同渠道两笔未交付和待核对进提醒;近 30 天每天一格', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/admin/ai/usage/overview', headers: admin });
    expect(r.statusCode).toBe(200);
    const o = UsageOverviewSchema.parse(r.json());
    expect(o.today).toMatchObject({ costMilli: 1000 + 2000 + 5 + 170 * 2 + 4000, undeliveredMilli: 340, calls: 8 });
    expect(o.inflight).toMatchObject({ heldMilli: 2500, pending: 1 });
    expect(o.alerts.map((a) => a.kind)).toEqual(expect.arrayContaining(['undelivered', 'pending']));
    expect(o.alerts.find((a) => a.kind === 'undelivered')!.text).toContain('2 笔');
    expect(o.daily).toHaveLength(30);
    expect(o.daily.at(-1)).toMatchObject({ day: today, costMilli: 7345, byCategory: { video: 7340, text: 5 } });
    expect(o.byModel.find((m) => m.key === videoModel)).toMatchObject({ calls: 7, costMilli: 7340, undeliveredMilli: 340, manualMilli: 5340, batchMilli: 2000 });
    expect(o.asOf).not.toBeNull();
  });

  it('报表:按技能、创作者分组,按发起方拆;日期颠倒 400', async () => {
    const bySkill = UsageReportSchema.parse((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/report?from=${today}&to=${today}&group=skill`, headers: admin })).json());
    expect(bySkill.totals).toMatchObject({ costMilli: 7345, calls: 8, creators: 2 });
    expect(bySkill.rows.find((r) => r.key === 'shot.beat.videoprompt')).toMatchObject({ name: '写视频提示词', assistantMilli: 5, calls: 1 });
    expect(bySkill.series).toHaveLength(1);
    const byPayer = UsageReportSchema.parse((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/report?from=${today}&to=${today}&group=payer&origin=manual`, headers: admin })).json());
    expect(byPayer.rows.find((r) => r.key === otherId)).toMatchObject({ costMilli: 4000 });
    expect(byPayer.rows.find((r) => r.key === creatorId)!.sub).toMatch(/^@usage_creator_/);
    expect((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/report?from=${today}&to=2000-01-01`, headers: admin })).statusCode).toBe(400);
  });

  it('明细:按状态、模型、作品筛选和搜索,翻页;详情带规格和计算方式', async () => {
    const page = (q: string) => app.inject({ method: 'GET', url: `/api/admin/ai/usage/ledger?${q}`, headers: admin }).then((r) => LedgerPageSchema.parse(r.json()));
    expect((await page('state=undelivered')).total).toBe(2);
    expect((await page(`modelKey=${chatModel}`)).items).toMatchObject([{ skill: 'shot.beat.videoprompt', origin: 'assistant', state: 'settled' }]);
    expect((await page('q=上元灯楼')).items).toMatchObject([{ payer: { id: otherId }, project: { title: '上元灯楼' } }]);
    const paged = await page('pageSize=3&page=2');
    expect(paged).toMatchObject({ total: 8, page: 2 }); expect(paged.items).toHaveLength(3);
    const pending = (await page('state=needs_reconciliation')).items[0]!;
    expect(pending).toMatchObject({ callId: pendingCall, spec: '720p · 5 秒', estimatedMilli: 2500, costMilli: null });
    const chat = (await page(`modelKey=${chatModel}`)).items[0]!;
    const detail = LedgerDetailSchema.parse((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/ledger/${chat.id}`, headers: admin })).json());
    expect(detail).toMatchObject({ upstream: 'u-chat', currency: 'CNY', adjustments: [] });
    expect((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/ledger/${randomUUID()}`, headers: admin })).statusCode).toBe(404);
  });

  it('待核对:核对成未交付,成本照记、不向创作者收;核对记录进详情;重复提交同一回执只记一次', async () => {
    const list = PendingListSchema.parse((await app.inject({ method: 'GET', url: '/api/admin/ai/usage/pending', headers: admin })).json());
    expect(list.items.map((i) => i.callId)).toEqual([pendingCall]);
    expect(list).toMatchObject({ heldMilli: 2500 }); expect(list.items[0]).toMatchObject({ vendorTaskId: 'task-001', callStatus: 'needs_reconciliation' });
    const payload = { outcome: 'undelivered', costMilli: 2300, reason: '渠道账单显示已扣费，任务查询无产物', idempotencyKey: randomUUID() };
    for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: `/api/admin/ai/usage/pending/${pendingCall}`, headers: admin, payload })).statusCode).toBe(200);
    const [row] = await db.select().from(cAiLedger).where(eq(cAiLedger.callId, pendingCall));
    expect(row).toMatchObject({ status: 'undelivered', costMilli: 2300, costMicro: 2_300_000 });
    const detail = LedgerDetailSchema.parse((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/ledger/${row!.id}`, headers: admin })).json());
    expect(detail.adjustments).toMatchObject([{ outcome: 'undelivered', previousStatus: 'needs_reconciliation', costMilli: 2300 }]);
    // 核对后马上重算当天:今日成本把未交付的成本算进去
    const o = UsageOverviewSchema.parse((await app.inject({ method: 'GET', url: '/api/admin/ai/usage/overview', headers: admin })).json());
    expect(o.daily.at(-1)!.costMilli).toBe(7345 + 2300);
    const bad = { ...payload, idempotencyKey: randomUUID(), reason: 'x' };
    expect((await app.inject({ method: 'POST', url: `/api/admin/ai/usage/pending/${pendingCall}`, headers: admin, payload: bad })).statusCode).toBe(400);
  });

  it('渠道对账:账单接口读到的按日合计对平台记录;没有接口的手填、标记已对平;接口触发的读取只读支持的渠道', async () => {
    const usage = app.get(UsageService);
    const reader = {
      supports: (c: { id: string }) => c.id === channelId,
      read: async () => [{ day: beijingDay(new Date()), model: 'u-video', requests: 7, usage: {}, originalMicro: 12_000_000, settledMicro: 9_640_000 }],
    };
    expect((await usage.refreshBills(reader as never)).channels).toMatchObject([{ channel: { id: channelId }, rows: 1, error: null }]);
    expect((await app.inject({ method: 'PUT', url: `/api/admin/ai/usage/bills/${spareChannelId}/${month}`, headers: admin, payload: { billMicro: 0, balanced: true, note: '本月无调用' } })).statusCode).toBe(200);
    const bills = ChannelBillsSchema.parse((await app.inject({ method: 'GET', url: `/api/admin/ai/usage/bills?month=${month}`, headers: admin })).json());
    const main = bills.rows.find((r) => r.channel.id === channelId)!;
    // 平台记录 = 已结算 + 未交付(含核对成未交付的 2.3 元),渠道币种微元
    expect(main).toMatchObject({ billSource: 'api', billMicro: 9_640_000, recordedMicro: 9_645_000, undeliveredMicro: 2_640_000, billApi: false });
    expect(bills.rows.find((r) => r.channel.id === spareChannelId)).toMatchObject({ billSource: 'manual', billMicro: 0, note: '本月无调用' });
    expect(bills.rows.find((r) => r.channel.id === spareChannelId)!.balancedAt).not.toBeNull();
    expect(bills.undelivered).toHaveLength(3);
    const refresh = await app.inject({ method: 'POST', url: '/api/admin/ai/usage/bills/refresh', headers: admin });
    expect(refresh.statusCode).toBe(200); expect(refresh.json().channels).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/api/admin/ai/usage/bills?month=2026-13', headers: admin })).statusCode).toBe(400);
  });
});

describe('创作端', () => {
  it('我的用量只有自己的:已用点数只算已结算,未交付按退还;按类型筛', async () => {
    const mine = MyUsageSchema.parse((await app.inject({ method: 'GET', url: '/api/creator/usage?days=1', headers: creator })).json());
    expect(mine.total).toBe(7);
    expect(mine).toMatchObject({ usedMpt: (1000 + 2000 + 5) * 10, heldMpt: 0, refundedMpt: (170 * 2 + 2500) * 10 });
    expect(mine.items.every((i) => !('payer' in i) && !('channel' in i))).toBe(true);
    const assistant = MyUsageSchema.parse((await app.inject({ method: 'GET', url: '/api/creator/usage?days=1&type=assistant', headers: creator })).json());
    expect(assistant.items).toMatchObject([{ skill: 'shot.beat.videoprompt' }]);
    expect((await app.inject({ method: 'GET', url: '/api/creator/usage?days=3', headers: creator })).statusCode).toBe(400);
  });

  it('作品花费按功能拆,未交付单列;别人的作品 404', async () => {
    const spend = WorkSpendSchema.parse((await app.inject({ method: 'GET', url: `/api/creator/projects/${projectId}/ai-spend`, headers: creator })).json());
    // 未交付退还预占的点数(待核对那笔预估 2.5 元,核对成未交付)
    expect(spend).toMatchObject({ usedMpt: 30_050, calls: 7, undelivered: { calls: 3, refundedMpt: 28_400 } });
    expect(spend.bySkill[0]).toMatchObject({ skill: 'video.beat', usedMpt: 30_000 });
    // 按额度池(同一种额度池合在一起):只算已结算、记了额度池的那两笔
    expect(spend.byPool).toEqual([{ id: await poolTypeId(db, '创作池'), name: '创作池', kind: 'normal', usedMpt: 30_000 }]);
    expect((await app.inject({ method: 'GET', url: `/api/creator/projects/${otherProjectId}/ai-spend`, headers: creator })).statusCode).toBe(404);
  });

  it('任务队列每行的花费带额度池名', async () => {
    const [exec] = await db.select({ assetId: cGenerationExecutions.assetId }).from(cGenerationExecutions).where(eq(cGenerationExecutions.id, pendingCall));
    const spend = await app.get(UsageService).taskSpend([exec!.assetId!]);
    expect(spend.get(exec!.assetId!)).toMatchObject({ pool: '创作池' });
  });
});

it('向导建作品:这一天里润色和生成的花费归到新作品上,别人的、更早的、已经归过的不动(ADR-093)', async () => {
  const wizard = { projectId: null, skill: 'wizard.design', kind: 'chat' as const, modelKey: chatModel, upstream: 'u-chat', costMilli: 30, costMicro: 30_000 };
  await ledger([
    { ...wizard, skill: 'wizard.polish' },
    wizard,
    { ...wizard, payerId: otherId, initiatorId: otherId },
    { ...wizard, acceptedAt: new Date(Date.now() - 2 * 86400_000) },
  ]);
  const created = await app.inject({ method: 'POST', url: '/api/creator/projects/wizard', headers: creator, payload: wizardInput });
  expect(created.statusCode).toBe(201);
  const spend = WorkSpendSchema.parse((await app.inject({ method: 'GET', url: `/api/creator/projects/${created.json().id}/ai-spend`, headers: creator })).json());
  expect(spend).toMatchObject({ calls: 2, usedMpt: 600 });
  expect(spend.bySkill.map((r) => r.skill).sort()).toEqual(['wizard.design', 'wizard.polish']);
  expect(await db.select({ id: cAiLedger.id }).from(cAiLedger).where(and(isNull(cAiLedger.projectId), like(cAiLedger.skill, 'wizard.%')))).toHaveLength(2);
  const second = await app.inject({ method: 'POST', url: '/api/creator/projects/wizard', headers: creator, payload: wizardInput });
  expect(WorkSpendSchema.parse((await app.inject({ method: 'GET', url: `/api/creator/projects/${second.json().id}/ai-spend`, headers: creator })).json()).calls).toBe(0);
});
