/**
 * 接入我的 Codex(ADR-092)第三期:出图走创作者的电脑。
 * 选路(节点没选模型而设置打开时走本机、点名、功能关了拦下、ChatGPT 免费套餐不出图)、出图模型列表里的「我的 Codex」、
 * agent 排任务 → 连接器领任务、取参考图、交回图片 → server 认格式存文件 → agent 核对后写进作品,0 点「自带」记账;
 * 交回的图不合格、电脑不在线:任务失败、释放预占;「改用平台模型重试」走平台模型;批量出首帧的汇总按「我的 Codex」单列一组。
 * 连接器用 HTTP 直接扮演;agent 直接调处理函数(假队列,和 server 共用同一个存储)。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiChannels, cAiLedger, cAiPlanFeatures, cAssets, cCodexEntities, cCodexLinkDevices, cCodexLinkJobs, cGenerationExecutions } from "@actiwave/db";
import { EntityCard } from "@actiwave/dsl";
import { CodexLinkConnectSchema, CodexLinkRedeemResultSchema, PlanDetailSchema, type PlanDetail } from "@actiwave/api";
import { MockImageGenerator } from "@actiwave/generation";
import type { QueueAdapter } from "@actiwave/queue";
import { createTestApp } from "./app";
import { saveShot, truncateUsers, uniqueUsername } from "./helpers";
import { joinPlan, planId } from "./credit-fixtures";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { storage } from "../src/infra/storage";
import { processImageJob } from "../../agent/src/jobs/asset-generate";

const db = createDb(process.env.DATABASE_URL!, 2);
const worker = createDb(process.env.DATABASE_URL!, 1);
const SKILL = "shot.beat.frame";
const MODELS = [
  { id: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], defaultEffort: "medium", isDefault: true },
  { id: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", efforts: ["low", "medium"], defaultEffort: "low", isDefault: false },
];
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: { id: string; headers: Record<string, string> };
let betaPlan: string, savedFeatures: string[] = [];
let projectId: string, slug: string, platformModel: string, deviceToken: string, portraitId: string;
const restores: Array<() => Promise<void>> = [];
const sent: string[] = [];
/** 假队列:只记下 agent 自己约的「过一会儿再来看」 */
const queue: QueueAdapter = {
  start: async () => {}, stop: async () => {}, ensure: async () => {}, on: async () => {}, fetch: async () => [], jobState: async () => null, complete: async () => {},
  send: async (_spec, data) => { sent.push((data as { assetId: string }).assetId); return randomUUID(); },
};
const agent = (assetId: string, extra: Record<string, unknown> = {}) =>
  processImageJob(assetId, { db: worker, queue, appSecret: process.env.APP_SECRET!, storage, localPollSec: 1, ...extra });

/** 纯色 PNG(真能解码) */
function png(w: number, h: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = table[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 120)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const plan = async (id: string) => PlanDetailSchema.parse((await app.inject({ method: "GET", url: `/api/admin/ai/plans/${id}`, headers: admin })).json());
const inputOf = (p: PlanDetail, features: string[]) => ({
  name: p.name, note: p.note, discountPermille: p.discountPermille, features,
  pools: p.pools.map((x) => ({ poolTypeId: x.poolTypeId, pointsMpt: x.pointsMpt, period: x.period, discountPermille: x.discountPermille })),
});
async function setFeatures(id: string, features: string[]) {
  const res = await app.inject({ method: "PUT", url: `/api/admin/ai/plans/${id}`, headers: admin, payload: { ...inputOf(await plan(id), features), reason: "测试:功能权限" } });
  expect(res.statusCode, res.body).toBe(200);
}
async function linkDevice(planType = "plus"): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: { ...creator.headers, host: "studio.test" } });
  const token = /--token (cxt_\S+)/.exec(CodexLinkConnectSchema.parse(res.json()).command)![1]!;
  const redeemed = await app.inject({ method: "POST", url: "/api/codex-link/redeem", payload: {
    token, device: { name: "林夏的电脑", os: "darwin", arch: "arm64" }, codexVersion: "0.179.0", linkVersion: "0.1.0", planType, models: MODELS,
  } });
  expect(redeemed.statusCode, redeemed.body).toBe(201);
  return CodexLinkRedeemResultSchema.parse(redeemed.json()).deviceToken;
}
const getShot = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${slug}`, headers: creator.headers })).json();
const ops = async (list: unknown[]) => {
  const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/ops`, headers: creator.headers, payload: { batchId: randomUUID(), ops: list } });
  expect(res.statusCode, res.body).toBe(200);
  for (const o of res.json().outcomes) expect(o).toEqual({ status: "applied" });
};
const nodeImage = async (nodeId: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/nodes/${nodeId}/image`, headers: { ...creator.headers, ...headers },
    payload: { revision: (await getShot()).revision, answers: { unusable: "drop" } } });
const setNodeModel = (nodeId: string, value: string | undefined, old?: string) =>
  ops([{ op: "set", target: { kind: "node", node: nodeId }, field: "modelKey", old, value }]);
/** 扮演连接器:领一个出图任务 */
async function claim() {
  const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 0, image: 1, step: 0 } } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().job as { id: string; kind: string; model: string | null; effort: string | null; payload: { prompt: string; width: number | null; height: number | null; refs: number } } | null;
}
const deliver = (id: string, body: Buffer, headers: Record<string, string> = {}) => app.inject({ method: "POST", url: `/api/codex-link/jobs/${id}/image`,
  headers: { ...bearer(deviceToken), "content-type": "image/png", "x-codex-model": "gpt-6.2-sol", "x-codex-effort": "medium", "x-codex-ms": "41000", ...headers }, payload: body });
const asset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;
const runsOf = async (assetId: string) => db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assetId)).orderBy(desc(cGenerationExecutions.attempt));
const ledgerOf = async (callId: string) => (await db.select().from(cAiLedger).where(eq(cAiLedger.callId, callId)))[0]!;
const savePrefs = async (payload: Record<string, unknown>) =>
  expect((await app.inject({ method: "PUT", url: "/api/creator/codex-link/prefs", headers: creator.headers, payload })).statusCode).toBe(200);
const taskOf = async (assetId: string) =>
  ((await app.inject({ method: "GET", url: "/api/creator/tasks", headers: creator.headers })).json().items as Array<{ id: string; assetTask: Record<string, unknown> | null }>)
    .find((t) => t.id === assetId)?.assetTask;
const imageModels = async () => (await app.inject({ method: "GET", url: "/api/creator/image-models", headers: creator.headers })).json().items as Array<Record<string, unknown>>;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxi_admin"), password: "password123" } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, "admin");
  await app.get(CasbinService).reload();
  const c = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxi_creator"), password: "password123" } });
  creator = { id: c.json().user.id, headers: { authorization: `Bearer ${c.json().accessToken}` } };
  expect((await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: creator.headers, payload: {} })).statusCode).toBe(201);
  await joinPlan(db, creator.id, "内测创作者");
  betaPlan = await planId(db, "内测创作者");
  savedFeatures = (await db.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, betaPlan))).map((f) => f.feature);
  await setFeatures(betaPlan, ["codex.local"]);

  restores.push(await snapshotSkill(db, SKILL));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  platformModel = await createModel(app, admin, { channelId: mock, upstream: "cxi-image", modality: "image", cost: cost.image(25), scope: "creator", name: "平台出图" });
  await setSkillModels(app, admin, SKILL, platformModel);

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator.headers, payload: { title: "雾都疑云" } })).json().id;
  slug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator.headers, payload: { title: "雾巷" } })).json().id;
  // 定妆照:自动接到节点的人物参考
  portraitId = randomUUID();
  const portraitKey = `${projectId}/portrait.png`;
  await storage.put(portraitKey, png(300, 300), "image/png");
  await db.insert(cAssets).values({ id: portraitId, projectId, kind: "image", status: "ready", source: "upload", storageKey: portraitKey });
  const card = EntityCard.parse({ id: "aqing", type: "character", name: "阿青", profile: "十九岁", visual: { prompt: "短发,蓝布衫", anchor: { assetId: portraitId } } });
  await db.insert(cCodexEntities).values({ projectId, type: "character", slug: "aqing", name: "阿青", doc: card });
  const beats = [
    { id: "beat_1", description: "@阿青 推门进屋", shotSize: "近景", durationMs: 5000, dialogue: [] },
    { id: "beat_2", description: "灯亮了", shotSize: "全景", durationMs: 4000, dialogue: [] },
  ];
  const save = await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${slug}`, headers: creator.headers, payload: { beats } });
  expect(save.statusCode, save.body).toBe(200);
  await ops([{ op: "insert", list: { kind: "nodes" }, item: { id: "node_a", kind: "imageAi", count: 1, owner: { beatId: "beat_1", when: "start" } }, after: null }]);
  deviceToken = await linkDevice();
});

afterAll(async () => {
  await setFeatures(betaPlan, savedFeatures);
  for (const restore of restores) await restore();
  await truncateUsers();
  await app.close();
  await db.$client.end();
  await worker.$client.end({ timeout: 2 });
});

describe("出图走我的 Codex", () => {
  it("出图模型列表:「我的 Codex（本机）」排最前,0 点,设置打开时节点选「默认」也走它", async () => {
    const items = await imageModels();
    expect(items[0]).toMatchObject({ key: "codex-local-image", label: "我的 Codex（本机）", perImageMpt: 0, subjectRefs: 1,
      local: { device: "林夏的电脑", online: true, problem: null, defaultOn: true } });
    expect(items.find((m) => m.key === platformModel)).toMatchObject({ isDefault: true });
  });

  it("节点没选模型:交给电脑出图,带人物参考;交回的图存好后写进作品,0 点「自带」记账", async () => {
    const res = await nodeImage("node_a");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().status, res.body).toBe("accepted");
    const assetId = res.json().assetIds[0] as string;
    expect((await asset(assetId)).provenance).toMatchObject({ modelKey: "codex-local-image", codexModel: "gpt-6.2-sol", codexEffort: "medium", width: 1536, height: 1024,
      referenceAssetId: portraitId });
    const [run] = await runsOf(assetId);
    expect(await ledgerOf(run!.id)).toMatchObject({ status: "held", modelKey: "codex-local-image", poolId: null, heldMpt: null });

    // agent:排一个出图任务(任务 id = 执行记录 id),执行记录记成已提交,约好过一会儿再来看
    await agent(assetId);
    const submitted = (await runsOf(assetId))[0]!;
    expect(submitted).toMatchObject({ status: "submitted", vendorTaskId: run!.id });
    expect(sent).toContain(assetId);
    // 任务队列:标「我的 Codex」排队等电脑,没有平台排队估算
    expect(await taskOf(assetId)).toMatchObject({ local: { state: "queued", device: "林夏的电脑", online: true, startedAt: null, ahead: 0 }, queue: null });
    // 再来看:电脑还没画完,接着等
    await agent(assetId);
    expect((await runsOf(assetId))[0]!.status).toBe("submitted");

    const job = await claim();
    expect(await taskOf(assetId)).toMatchObject({ local: { state: "running", online: true } });
    expect(typeof ((await taskOf(assetId))!.local as { startedAt: unknown }).startedAt).toBe("string");
    expect(job).toMatchObject({ id: run!.id, kind: "image", model: "gpt-6.2-sol", effort: "medium", payload: { width: 1536, height: 1024, refs: 1 } });
    expect(job!.payload.prompt.length).toBeGreaterThan(0);
    const ref = await app.inject({ method: "GET", url: `/api/codex-link/jobs/${job!.id}/refs/0`, headers: bearer(deviceToken) });
    expect(ref.statusCode).toBe(200);
    expect(ref.headers["content-type"]).toBe("image/png");
    expect(ref.rawPayload.equals(png(300, 300))).toBe(true);
    expect((await app.inject({ method: "GET", url: `/api/codex-link/jobs/${job!.id}/refs/1`, headers: bearer(deviceToken) })).statusCode).toBe(404);

    const image = png(320, 256);
    const done = await deliver(job!.id, image);
    expect(done.statusCode, done.body).toBe(200);
    const [row] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, job!.id));
    expect(row).toMatchObject({ status: "done", result: { ext: "png", width: 320, height: 256, size: image.length, model: "gpt-6.2-sol", ms: 41000 } });
    // 同一个任务再交一次:不收
    expect((await deliver(job!.id, image)).statusCode).toBe(409);

    await agent(assetId);
    const ready = await asset(assetId);
    expect(ready.status).toBe("ready");
    expect(await taskOf(assetId)).toMatchObject({ status: "ready", local: { state: "done" } });
    expect(Buffer.from(await storage.get(ready.storageKey!)).equals(image)).toBe(true);
    expect((await runsOf(assetId))[0]).toMatchObject({ status: "succeeded", input: { appliedRequest: { local: true, device: "林夏的电脑", codexModel: "gpt-6.2-sol", outputWidth: 320 } } });
    const ledger = await ledgerOf(run!.id);
    expect(ledger).toMatchObject({ status: "settled", chargedMpt: 0, costMilli: 0, poolId: null, upstream: "gpt-6.2-sol", projectId });
    expect(ledger.usage).toMatchObject({ images: 1, local: { device: "林夏的电脑", model: "gpt-6.2-sol", effort: "medium", ms: 41000, os: "darwin", link: "0.1.0", codex: "0.179.0" } });
  });

  it("交回的图不合格(太小):任务按没通过检查失败,预占释放;「改用平台模型重试」按平台模型出", async () => {
    const res = await nodeImage("node_a");
    const assetId = res.json().assetIds[0] as string;
    await agent(assetId);
    const job = await claim();
    const rejected = await deliver(job!.id, png(16, 16));
    expect(rejected.statusCode, rejected.body).toBe(200);
    expect((await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, job!.id)))[0]).toMatchObject({ status: "failed", errorCode: "rejected" });
    await agent(assetId);
    const failed = await asset(assetId);
    expect(failed.status).toBe("failed");
    expect((failed.meta as { error: string }).error).toContain("没有通过平台的检查");
    expect(await ledgerOf(job!.id)).toMatchObject({ status: "released" });

    const retried = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${assetId}/retry`, headers: { ...creator.headers, "x-ai-route": "platform" } });
    expect(retried.statusCode, retried.body).toBe(200);
    const p = (await asset(assetId)).provenance as Record<string, unknown>;
    expect(p.modelKey).toBeUndefined();
    expect(p.codexModel).toBeUndefined();
    const [next] = await runsOf(assetId);
    expect(next!.attempt).toBe(2);
    // 改用平台模型后,任务队列不再标「自带」
    expect((await taskOf(assetId))?.local ?? null).toBeNull();
    expect(next!.input.modelKey).toBeUndefined();
    expect(await ledgerOf(next!.id)).toMatchObject({ status: "held", modelKey: platformModel });
    await agent(assetId, { imageFactory: () => new MockImageGenerator() });
    expect((await asset(assetId)).status).toBe("ready");
    expect(await ledgerOf(next!.id)).toMatchObject({ status: "settled", modelKey: platformModel });
  });

  it("电脑不在线:任务等一会儿没人领就结束,出图失败、不扣点;直接重试还是交给电脑", async () => {
    const [channel] = await db.select().from(cAiChannels).where(eq(cAiChannels.protocol, "creator-local"));
    await db.update(cAiChannels).set({ options: { ...channel!.options, offlineWaitSec: 1 } }).where(eq(cAiChannels.id, channel!.id));
    await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date(Date.now() - 10 * 60_000) }).where(eq(cCodexLinkDevices.userId, creator.id));
    try {
      const res = await nodeImage("node_a");
      const assetId = res.json().assetIds[0] as string;
      await agent(assetId);
      await new Promise((r) => setTimeout(r, 1200));
      await agent(assetId);
      const failed = await asset(assetId);
      expect(failed.status).toBe("failed");
      expect((failed.meta as { error: string }).error).toContain("你的电脑没有连上");
      const [run] = await runsOf(assetId);
      expect(await ledgerOf(run!.id)).toMatchObject({ status: "released" });

      const retried = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${assetId}/retry`, headers: creator.headers });
      expect(retried.statusCode, retried.body).toBe(200);
      const [next] = await runsOf(assetId);
      expect(next).toMatchObject({ attempt: 2, input: { modelKey: "codex-local-image" } });
    } finally {
      await db.update(cAiChannels).set({ options: channel!.options }).where(eq(cAiChannels.id, channel!.id));
      await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date() }).where(eq(cCodexLinkDevices.userId, creator.id));
    }
  });

  it("「创作时默认使用我的 Codex」关掉:没选模型的节点按平台模型;点名「我的 Codex」的照样走电脑", async () => {
    await savePrefs({ createOn: false });
    try {
      const plain = await nodeImage("node_a");
      expect((await asset(plain.json().assetIds[0])).provenance).not.toHaveProperty("modelKey");
      expect((await imageModels())[0]).toMatchObject({ local: { defaultOn: false } });
      await setNodeModel("node_a", "codex-local-image");
      const named = await nodeImage("node_a");
      expect((await asset(named.json().assetIds[0])).provenance).toMatchObject({ modelKey: "codex-local-image" });
    } finally {
      await savePrefs({ createOn: true });
    }
  });

  it("点名「我的 Codex」却用不了:拦下说明原因,不换平台模型;没点名的照常按平台模型", async () => {
    await setFeatures(betaPlan, []);
    try {
      const blocked = await nodeImage("node_a");
      expect(blocked.json()).toMatchObject({ status: "blocked" });
      expect(blocked.json().reason).toContain("所在套餐没有开通「自带模型」");
      expect((await imageModels())[0]).toMatchObject({ key: "codex-local-image", offline: true });
      await setNodeModel("node_a", undefined, "codex-local-image");
      const plain = await nodeImage("node_a");
      expect((await asset(plain.json().assetIds[0])).provenance).not.toHaveProperty("modelKey");
    } finally {
      await setFeatures(betaPlan, ["codex.local"]);
      deviceToken = await linkDevice();
    }
  });

  it("电脑登录的是 ChatGPT 免费套餐:不出图(点名的拦下,没点名的按平台模型),连接器也不领出图任务", async () => {
    deviceToken = await linkDevice("free");
    try {
      const plain = await nodeImage("node_a");
      expect((await asset(plain.json().assetIds[0])).provenance).not.toHaveProperty("modelKey");
      expect((await imageModels())[0]).toMatchObject({ local: { problem: "这台电脑登录的 ChatGPT 套餐不能生成图片" } });
      await setNodeModel("node_a", "codex-local-image");
      const blocked = await nodeImage("node_a");
      expect(blocked.json().reason).toContain("不能生成图片");
    } finally {
      await setNodeModel("node_a", undefined, "codex-local-image");
      deviceToken = await linkDevice();
    }
  });

  it("批量出首帧:汇总里「我的 Codex」单列一组,0 点、不占额度池;这一批统一改用平台模型时没有这一组", async () => {
    const batch = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/board/batch`, headers: creator.headers,
      payload: { idempotencyKey: randomUUID(), kind: "frame", items: [{ shotId: slug, beatId: "beat_1" }, { shotId: slug, beatId: "beat_2" }], preview: true, ...payload } });
    const local = await batch({});
    expect(local.statusCode, local.body).toBe(200);
    const summary = local.json();
    expect(summary.local).toMatchObject({ beats: 2, device: "林夏的电脑", online: true });
    expect(summary.items.every((i: { local?: boolean; estimateMpt: number }) => i.local && i.estimateMpt === 0)).toBe(true);
    expect(summary.totalMpt).toBe(0);
    expect(summary.pools).toEqual([]);
    const platform = (await batch({ frameModel: platformModel })).json();
    expect(platform.local).toBeNull();
    expect(platform.totalMpt).toBeGreaterThan(0);
  });

  it("连接器只能取自己在跑的任务的参考图;出图任务的结果不能当文字交", async () => {
    const res = await nodeImage("node_a");
    const assetId = res.json().assetIds[0] as string;
    await agent(assetId);
    const [run] = await runsOf(assetId);
    // 还没领走:取不到参考图
    expect((await app.inject({ method: "GET", url: `/api/codex-link/jobs/${run!.id}/refs/0`, headers: bearer(deviceToken) })).statusCode).toBe(409);
    const job = await claim();
    const asText = await app.inject({ method: "POST", url: `/api/codex-link/jobs/${job!.id}/result`, headers: bearer(deviceToken),
      payload: { ok: true, text: "x", model: "m", effort: null, usage: null, ms: 1 } });
    expect(asText.statusCode).toBe(400);
    // 连接器说画不了:按 Codex 出错失败,说明带原话
    const failed = await app.inject({ method: "POST", url: `/api/codex-link/jobs/${job!.id}/result`, headers: bearer(deviceToken),
      payload: { ok: false, code: "codex", message: "Codex 没有出图:这个画面我画不了。" } });
    expect(failed.statusCode, failed.body).toBe(200);
    await agent(assetId);
    expect(((await asset(assetId)).meta as { error: string }).error).toContain("我的 Codex：Codex 出错了。（Codex 没有出图:这个画面我画不了。）");
  });
});
