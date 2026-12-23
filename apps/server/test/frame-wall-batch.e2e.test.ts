import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cCodexEntities, cShots } from "@actiwave/db";
import { EntityCard } from "@actiwave/dsl";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername, saveShot } from "./helpers";
import { cost, createChannel, createModel, setSkillModels } from "./ai-fixtures";
import { planId, poolTypeId, resetControl } from "./credit-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 画面与视频与批量生成(第 2A 期,画布板口径):画面与视频显示每拍首帧口上的节点,挑图是节点操作;
 * 批量先给汇总(分类、估价、今日剩余额度),回答之后整批一个事务受理:空着的首帧口建 AI 图片节点接上,
 * 首尾帧和参考图二选一的答案记在拍上,额度不够整批不受理(节点也不建)。生成后端为 mock,不产生真实费用。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let userId: string;
let projectId: string;
let shotId: string;
let fileId: string;
let fileUrl: string;
let portraitId: string;
let seedanceKey: string;
let wallVideo: string;
let beatIds: string[] = [];

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function multipart(name: string) {
  const boundary = "----actiwaveFrameWall";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${name}"\r\ncontent-type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

const upload = async (name: string) => {
  const { payload, headers } = multipart(name);
  const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/upload`, headers: { ...creator, ...headers }, payload });
  expect(res.statusCode).toBe(201);
  return res.json().files[0] as { assetId: string; url: string };
};

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`wall_${role}`), password: "password123" } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = headers;
    else { creator = headers; userId = r.json().user.id; }
  }
  // mock 渠道 + 定价:批量受理要做预算预留,未定价的路由会拒绝受理;Seedance 用来测首尾帧和参考图二选一
  const mock = await createChannel(app, admin, { protocol: "mock" });
  const aicloud = await createChannel(app, admin, { protocol: "aicloud" });
  await setSkillModels(app, admin, "shot.beat.frame", await createModel(app, admin, { channelId: mock, upstream: "wall-image", modality: "image", cost: cost.image(25) }));
  wallVideo = await createModel(app, admin, { channelId: mock, upstream: "wall-video", modality: "video", cost: cost.clip({ "6s": 2000, "10s": 4000 }) });
  seedanceKey = await createModel(app, admin, { channelId: aicloud, upstream: "doubao-seedance-2-5", modality: "video", cost: cost.clip({ "6s": 3000, "10s": 5000 }), scope: "creator" });
  // 创作者只能选技能「生成视频」模型顺序里的模型(ADR-083)
  await setSkillModels(app, admin, "video.beat", [wallVideo, seedanceKey]);

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "画面与视频验收" } })).json().id;
  shotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "鹦鹉螺号" } })).json().id;
  const beats = [
    { id: "beat_wall01", description: "舷窗外的海", durationMs: 6000, dialogue: [] },
    { id: "beat_wall02", description: "@尼摩 转身", shotSize: "近景", durationMs: 8000, dialogue: [] },
    { id: "beat_wall03", description: "仪表盘", durationMs: 6000, dialogue: [] },
  ];
  const file = await upload("仪表盘.png");
  fileId = file.assetId;
  fileUrl = file.url;
  portraitId = (await upload("尼摩.png")).assetId;
  const card = EntityCard.parse({ id: "nemo", type: "character", name: "尼摩", visual: { prompt: "船长", anchor: { assetId: portraitId } } });
  await db.insert(cCodexEntities).values({ projectId, type: "character", slug: "nemo", name: "尼摩", doc: card });
  const save = await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats } });
  expect(save.statusCode, save.body).toBe(200);
  beatIds = beats.map((b) => b.id);
});

afterAll(async () => {
  await resetControl(db);
  await app.close();
  await db.$client.end();
});

type WallItem = {
  beatId: string; first: { kind: string; nodeId?: string; picked?: { assetId: string } }; frameUrl: string | null;
  candidates: Array<{ id: string; status: string; url: string | null }>; video: { id: string } | null;
};
const wall = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/frame-wall`, headers: creator })).json().items as WallItem[];
const batch = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/board/batch`, headers: creator, payload });
const countAssets = async () => (await db.select().from(cAssets).where(and(eq(cAssets.projectId, projectId), eq(cAssets.source, "ai")))).length;
const board = async () => (await db.select({ board: cShots.board }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId))))[0]!.board as {
  nodes: Array<{ id: string; kind: string; owner?: unknown; picked?: unknown }>; beats: Array<{ beatId: string; first?: { node: string }; prefer?: string }>;
};
const ops = async (list: unknown[]) => {
  const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/ops`, headers: creator, payload: { batchId: randomUUID(), ops: list } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().outcomes as Array<{ status: string }>;
};
const items = (ids: string[]) => ids.map((beatId) => ({ shotId, beatId }));

describe("画面与视频与批量生成 e2e(第 2A 期)", () => {
  it("画面与视频按首帧口列出全部拍;接了上传的图就显示那张图", async () => {
    let list = await wall();
    expect(list.map((i) => i.beatId)).toEqual(beatIds);
    expect(list[0]).toMatchObject({ beatIndex: 0, first: { kind: "none" }, frameUrl: null, candidates: [], video: null });
    expect(list[0]).not.toHaveProperty("shotPrompt");
    expect(await ops([
      { op: "insert", list: { kind: "nodes" }, item: { id: "node_file3", kind: "image", asset: { assetId: fileId } }, after: null },
      { op: "set", target: { kind: "beatBoard", beat: beatIds[2] }, field: "first", value: { node: "node_file3" } },
    ])).toEqual([{ status: "applied" }, { status: "applied" }]);
    list = await wall();
    expect(list[2]).toMatchObject({ first: { kind: "file", nodeId: "node_file3" }, frameUrl: fileUrl, candidates: [] });
  });

  it("出首帧的汇总:空着的拍会新建节点、一轮 2 张;接了上传图的拍不用出图;不写任何东西", async () => {
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", preview: true, items: items(beatIds) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      status: "summary",
      // 每张 25 毫元 = 0.358 点(系数 1、汇率 7.000);开通创作者时加入「内测创作者」,从创作池扣
      items: [
        { beatId: beatIds[0], category: "go", creates: true, amount: 2, estimateListMpt: 716, estimateMpt: 716, pool: { name: "创作池" } },
        { beatId: beatIds[1], category: "go", creates: true, amount: 2, estimateListMpt: 716, estimateMpt: 716, pool: { name: "创作池" } },
        { beatId: beatIds[2], category: "skip", message: expect.stringContaining("上传的图") },
      ],
      pools: [{ name: "创作池", beats: 2, amount: 4, listMpt: 1432, chargeMpt: 1432, balanceMpt: 715_000, discountPermille: 1000 }],
      totalMpt: 1432, totalListMpt: 1432, shortMpt: 0,
      options: expect.arrayContaining([expect.objectContaining({ name: "创作池", balanceMpt: 715_000 })]),
    });
    expect(res.json().items[0].label).toBe("「鹦鹉螺号」第 1 拍");
    expect(await countAssets()).toBe(0);
    expect((await board()).nodes).toHaveLength(1);
  });

  it("同一拍重复 400;拍不存在 400;他人作品 404", async () => {
    expect((await batch({ idempotencyKey: randomUUID(), kind: "frame", items: [...items([beatIds[0]!]), ...items([beatIds[0]!])] })).statusCode).toBe(400);
    const missing = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: items(["beat_nope"]) });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toContain("不在了");
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("wall_other"), password: "password123" } });
    const other = { authorization: `Bearer ${r.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: other });
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/frame-wall`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/board/batch`, headers: other, payload: { idempotencyKey: randomUUID(), kind: "frame", items: items([beatIds[0]!]) } })).statusCode).toBe(404);
  });

  it("点数不够:汇总写出还差多少;受理时整批回滚,任务不写、节点也不建", async () => {
    await resetControl(db, { mode: "enforce" });
    // 换到创作池每天只有 1 点的套餐:两拍各 2 张共 1.432 点,前两张放得下,后两张还差 0.716 点
    const small = await app.inject({ method: "POST", url: "/api/admin/ai/plans", headers: admin, payload: { name: `画面与视频小套餐 ${Date.now()}`, discountPermille: 1000,
      reason: "批量点数不够验收", pools: [{ poolTypeId: await poolTypeId(db, "创作池"), pointsMpt: 1000, period: "daily", discountPermille: 1000 }] } });
    const switchTo = (id: string) => app.inject({ method: "PUT", url: "/api/admin/ai/user-plans", headers: admin, payload: { userIds: [userId], planId: id, reason: "批量点数不够验收" } });
    expect((await switchTo(small.json().id)).statusCode).toBe(200);
    const preview = await batch({ idempotencyKey: randomUUID(), kind: "frame", preview: true, items: items(beatIds.slice(0, 2)) });
    expect(preview.json()).toMatchObject({ totalMpt: 1432, shortMpt: 716, pools: [{ name: "创作池", chargeMpt: 716, balanceMpt: 1000 }] });
    expect(preview.json().items.map((i: { pool: { name: string } | null }) => i.pool?.name ?? null)).toEqual(["创作池", null]);
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: items(beatIds.slice(0, 2)) });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "credits", message: expect.stringContaining("整批未受理") });
    expect(await countAssets()).toBe(0);
    expect((await board()).nodes).toHaveLength(1);
    expect((await switchTo(await planId(db, "内测创作者"))).statusCode).toBe(200);
    await resetControl(db);
  });

  it("出首帧受理:空着的首帧口建归属于这一拍的 AI 节点接上,各出一轮;同 key 重发返回首次结果;墙上显示候选", async () => {
    const key = randomUUID();
    const res = await batch({ idempotencyKey: key, kind: "frame", items: items(beatIds) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: "accepted", replayed: false, beats: 2, skipped: [{ beatId: beatIds[2] }] });
    const assetIds = res.json().assetIds as string[];
    expect(assetIds).toHaveLength(4);
    const again = await batch({ idempotencyKey: key, kind: "frame", items: items(beatIds) });
    expect(again.json()).toMatchObject({ status: "accepted", replayed: true, beats: 2, assetIds });
    expect(await countAssets()).toBe(4);

    const b = await board();
    const ai = b.nodes.filter((n) => n.kind === "imageAi");
    expect(ai.map((n) => n.owner)).toEqual([{ beatId: beatIds[0], when: "start" }, { beatId: beatIds[1], when: "start" }]);
    expect(b.beats.find((e) => e.beatId === beatIds[0])!.first).toEqual({ node: ai[0]!.id });
    const rows = await db.select().from(cAssets).where(inArray(cAssets.id, assetIds));
    const second = rows.filter((r) => (r.provenance as { nodeId: string }).nodeId === ai[1]!.id).map((r) => r.provenance as Record<string, unknown>);
    expect(second).toHaveLength(2);
    // 近景、@ 到的人物有定妆照:自动参考带上;一轮两张共用这一批的轮次
    expect(second[0]).toMatchObject({ skill: "shot.beat.frame", shotId, beatId: beatIds[1], batchKey: key, boardBatch: true, batchBeatId: beatIds[1],
      candidates: 2, referenceAssetId: portraitId, referenceAuto: true, width: 1536, height: 1024 });
    expect(second[0]!.prompt).toContain("不能出现任何文字");
    // 每个任务一条队列任务
    const jobs = Array.from(await db.execute(sql`select j.state from c_generation_executions e
      join pgboss.job j on j.name = 'asset.generate' and j.id = e.queue_job_id
      where e.asset_id in (${sql.join(assetIds.map((id) => sql`${id}::uuid`), sql`, `)})`));
    expect(jobs).toHaveLength(4);

    const list = await wall();
    expect(list[0]).toMatchObject({ first: { kind: "ai", nodeId: ai[0]!.id }, frameUrl: null });
    expect(list[0]!.candidates.map((c) => c.status)).toEqual(["pending", "pending"]);
  });

  it("挑图是对节点的操作:墙上的首帧就是挑中的那张;再出一轮时墙上显示新一轮,首帧不变", async () => {
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    const rows = await db.select().from(cAssets).where(and(eq(cAssets.projectId, projectId), eq(cAssets.source, "ai"), eq(cAssets.kind, "image")));
    for (const r of rows) {
      const key = `${projectId}/tmp/${r.id}.png`;
      await storage.put(key, PNG, "image/png");
      await db.update(cAssets).set({ status: "ready", storageKey: key }).where(eq(cAssets.id, r.id));
    }
    let item = (await wall())[0]!;
    const nodeId = item.first.nodeId!;
    const pick = item.candidates[1]!;
    expect(await ops([{ op: "set", target: { kind: "node", node: nodeId }, field: "picked", value: { assetId: pick.id } }])).toEqual([{ status: "applied" }]);
    item = (await wall())[0]!;
    expect(item).toMatchObject({ first: { kind: "ai", nodeId, picked: { assetId: pick.id } }, frameUrl: pick.url });

    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: items([beatIds[0]!]) });
    expect(res.json()).toMatchObject({ status: "accepted", beats: 1 });
    item = (await wall())[0]!;
    expect(item.candidates.map((c) => c.id).sort()).toEqual([...res.json().assetIds].sort());
    expect(item.frameUrl).toBe(pick.url);
    expect((await board()).nodes.filter((n) => n.kind === "imageAi")).toHaveLength(2);
  });

  it("生成视频的汇总分类:有首帧的直接生成;没图的(默认跳过);首尾帧和参考图都接了的必须先选,选择记在拍上", async () => {
    // 第 3 拍换成 Seedance,接上首帧(上传的图)之外再接参考图
    expect(await ops([
      { op: "set", target: { kind: "beatBoard", beat: beatIds[2] }, field: "refs", value: [{ entity: "nemo" }] },
      { op: "set", target: { kind: "beatBoard", beat: beatIds[2] }, field: "gen", value: { modelKey: seedanceKey } },
    ])).toEqual([{ status: "applied" }, { status: "applied" }]);
    // 第 2 拍的首帧节点还没挑图:按首帧空着处理
    const preview = await batch({ idempotencyKey: randomUUID(), kind: "video", preview: true, items: items(beatIds) });
    expect(preview.json()).toMatchObject({
      status: "summary",
      items: [
        // 6 秒 2 元 = 28.572 点;8 秒按 10 秒档 4 元 = 57.143 点
        { beatId: beatIds[0], category: "go", amount: 6, estimateListMpt: 28_572, estimateMpt: 28_572 },
        { beatId: beatIds[1], category: "noImage", amount: 8, estimateListMpt: 57_143, estimateMpt: 57_143 },
        { beatId: beatIds[2], category: "prefer", amount: 6 },
      ],
    });
    // 没选二选一:还是只给汇总,什么都不受理
    const unanswered = await batch({ idempotencyKey: randomUUID(), kind: "video", items: items(beatIds) });
    expect(unanswered.json().status).toBe("summary");
    const before = await countAssets();

    const res = await batch({ idempotencyKey: randomUUID(), kind: "video", items: items(beatIds), answers: { prefer: "frames" } });
    expect(res.json()).toMatchObject({ status: "accepted", beats: 2, skipped: [{ beatId: beatIds[1] }] });
    expect(await countAssets()).toBe(before + 2);
    expect((await board()).beats.find((e) => e.beatId === beatIds[2])!.prefer).toBe("frames");
    const rows = await db.select().from(cAssets).where(inArray(cAssets.id, res.json().assetIds));
    const byBeat = new Map(rows.map((r) => [(r.provenance as { beatId: string }).beatId, r.provenance as Record<string, unknown>]));
    const picked = (await wall())[0]!.first.picked!.assetId;
    expect(byBeat.get(beatIds[0]!)).toMatchObject({ skill: "video.beat", durationSec: 6, firstFrameAssetId: picked, boardBatch: true });
    expect(byBeat.get(beatIds[2]!)).toMatchObject({ modelKey: seedanceKey, firstFrameAssetId: fileId });
    expect(byBeat.get(beatIds[2]!)).not.toHaveProperty("refAssets");

    // 「直接生成」:没图的那一拍也受理,只按提示词
    const go = await batch({ idempotencyKey: randomUUID(), kind: "video", items: items([beatIds[1]!]), answers: { noImage: "go" } });
    expect(go.json()).toMatchObject({ status: "accepted", beats: 1, skipped: [] });
    const [v] = await db.select().from(cAssets).where(eq(cAssets.id, go.json().assetIds[0]));
    expect(v!.provenance).not.toHaveProperty("firstFrameAssetId");
    expect((await wall())[1]!.video?.id).toBe(go.json().assetIds[0]);
  });
  it("小秘书发起的批量(进程内,带来源运行 id,ADR-089):汇总照样给;受理的任务来源记 assistant、记在那一轮名下", async () => {
    const { BoardGenerateService } = await import("../src/modules/assets/board-generate");
    const service = app.get(BoardGenerateService);
    const user = { id: userId, username: "x", roles: ["creator"] } as never;
    const runId = randomUUID();
    const key = `call_${randomUUID().slice(0, 12)}`;
    const preview = await service.batch(user, projectId, { idempotencyKey: key, kind: "video", items: items([beatIds[0]!]), preview: true, originRunId: runId });
    expect(preview).toMatchObject({ status: "summary", items: [{ beatId: beatIds[0], category: "go", amount: 6 }] });
    expect(await db.select().from(cAssets).where(sql`${cAssets.provenance} @> ${JSON.stringify({ originRunId: runId })}::jsonb`)).toHaveLength(0);
    const res = await service.batch(user, projectId, { idempotencyKey: key, kind: "video", items: items([beatIds[0]!]), originRunId: runId });
    expect(res).toMatchObject({ status: "accepted", beats: 1 });
    const assetIds = (res as { assetIds: string[] }).assetIds;
    const [asset] = await db.select().from(cAssets).where(eq(cAssets.id, assetIds[0]!));
    expect(asset!.provenance).toMatchObject({ originRunId: runId, boardBatch: true, batchKey: key });
    const ledger = Array.from(await db.execute(sql`select origin, origin_ref from c_ai_ledger l
      join c_generation_executions e on e.id = l.call_id where e.asset_id = ${assetIds[0]}::uuid`)) as Array<{ origin: string; origin_ref: string }>;
    expect(ledger).toEqual([{ origin: "assistant", origin_ref: runId }]);
  });

  it("整批换一个视频模型(ADR-094):点数不够时汇总给出够做完的最好一档,照它受理只影响这一批;够用时不提", async () => {
    const [good, small] = [cost.clip({ "6s": 1000, "10s": 2000 }), cost.clip({ "6s": 100, "10s": 200 })];
    const goodKey = await createModel(app, admin, { channelId: await createChannel(app, admin, { protocol: "mock" }), upstream: "wall-good", modality: "video", cost: good, scope: "creator" });
    const smallKey = await createModel(app, admin, { channelId: await createChannel(app, admin, { protocol: "mock" }), upstream: "wall-small", modality: "video", cost: small, scope: "creator" });
    await setSkillModels(app, admin, "video.beat", [wallVideo, seedanceKey, smallKey, goodKey]);
    const two = items(beatIds.slice(0, 2));
    const enough = await batch({ idempotencyKey: randomUUID(), kind: "video", preview: true, items: two });
    expect(enough.json()).toMatchObject({ shortMpt: 0, cheaper: null });

    // 换到创作池比今天已经用掉的只多 50 点的套餐:原来要 85.7 点,换成 good 要 42.9 点,small 只要 4.3 点
    const used = 715_000 - enough.json().pools[0].balanceMpt;
    await resetControl(db, { mode: "enforce" });
    const plan = await app.inject({ method: "POST", url: "/api/admin/ai/plans", headers: admin, payload: { name: `换模型小套餐 ${Date.now()}`, discountPermille: 1000,
      reason: "换便宜模型验收", pools: [{ poolTypeId: await poolTypeId(db, "创作池"), pointsMpt: used + 50_000, period: "daily", discountPermille: 1000 }] } });
    const switchTo = (id: string) => app.inject({ method: "PUT", url: "/api/admin/ai/user-plans", headers: admin, payload: { userIds: [userId], planId: id, reason: "换便宜模型验收" } });
    expect((await switchTo(plan.json().id)).statusCode).toBe(200);
    const short = (await batch({ idempotencyKey: randomUUID(), kind: "video", preview: true, items: two })).json();
    expect(short.shortMpt).toBeGreaterThan(0);
    expect(short.cheaper).toMatchObject({ key: goodKey });
    expect(short.cheaper.totalMpt).toBeLessThan(50_000);

    const genOf = async () => (await board()).beats.map((e) => (e as { gen?: unknown }).gen ?? null);
    const before = await genOf();
    const res = await batch({ idempotencyKey: randomUUID(), kind: "video", items: two, answers: { noImage: "go" }, videoModel: { key: short.cheaper.key } });
    expect(res.json(), res.body).toMatchObject({ status: "accepted", beats: 2 });
    const rows = await db.select().from(cAssets).where(inArray(cAssets.id, res.json().assetIds));
    expect(rows.map((r) => (r.provenance as { modelKey: string }).modelKey)).toEqual([goodKey, goodKey]);
    expect(await genOf()).toEqual(before);
    expect((await switchTo(await planId(db, "内测创作者"))).statusCode).toBe(200);
    await resetControl(db);
  });

  it("一批最多 200 拍;出场人物按设定给", async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({ shotId, beatId: `b${i}` }));
    expect((await batch({ idempotencyKey: randomUUID(), kind: "frame", preview: true, items: many })).statusCode).toBe(400);
    const res = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/frame-wall`, headers: creator })).json();
    expect(res.items.map((i: { characters: string[] }) => i.characters)).toEqual([[], ["nemo"], []]);
  });

  it("作品做到哪儿了(ADR-094):进度从内容里算,跳过的步骤和试玩时间记在作品上、不动版本号", async () => {
    const url = `/api/creator/projects/${projectId}/progress`;
    const read = async () => (await app.inject({ method: "GET", url, headers: creator })).json();
    const revision = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: creator })).json().revision;
    const before = await revision();
    const start = await read();
    expect(start).toMatchObject({ characters: [{ slug: "nemo", name: "尼摩", ready: true }], skipped: [], playtest: "never", published: null });
    expect(start.shots).toHaveLength(1);
    expect(start.shots[0].beats.map((b: { beatId: string; canFrame: boolean; busy: string | null }) => [b.beatId, b.canFrame, b.busy])).toEqual([[beatIds[0], true, "video"], [beatIds[1], true, "video"], [beatIds[2], false, "video"]]);
    expect(start.shots[0].beats[2].frameUrl).toBe(fileUrl);

    const mark = (payload: unknown) => app.inject({ method: "POST", url, headers: creator, payload: payload as object });
    expect((await mark({ action: "skip", step: "looks" })).json().skipped).toEqual(["looks"]);
    expect((await mark({ action: "skip", step: "looks" })).json().skipped).toEqual(["looks"]);
    expect((await mark({ action: "playtested" })).json()).toMatchObject({ skipped: ["looks"], playtest: "fresh" });
    expect(await revision()).toBe(before);
    expect((await mark({ action: "skip", step: "publish" })).statusCode).toBe(400);

    // 改了剧本,上次的试玩就不算数了
    const doc = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator })).json();
    expect((await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { title: `${doc.title ?? "鹦鹉螺号"}(改)` } })).statusCode).toBe(200);
    expect((await read()).playtest).toBe("stale");
  });

  it("按剧情顺序排(ADR-094):后建的分镜接在前面就排在前面,结局在分镜后面,没接上的放最后", async () => {
    const shot = async (title: string) => {
      const id = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title } })).json().id as string;
      const beats = [{ id: `beat_${id.slice(-6)}`, description: title, durationMs: 6000, dialogue: [] }];
      expect((await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${id}`, headers: creator, payload: { beats } })).statusCode).toBe(200);
      return id;
    };
    const [loose, ending, opening] = [await shot("没接上"), await shot("结局"), await shot("开场")];
    const graph = {
      nodes: [{ id: "start", kind: "start" }, { id: "n_end", kind: "ending", shot: ending }, { id: "n_nautilus", kind: "shot", shot: shotId }, { id: "n_open", kind: "shot", shot: opening }],
      edges: [{ from: "start", to: "n_open" }, { from: "n_open", to: "n_end" }, { from: "n_open", to: "n_nautilus" }],
    };
    expect((await app.inject({ method: "PUT", url: `/api/creator/projects/${projectId}/graph`, headers: creator, payload: { graph, baseVersion: 0 } })).statusCode).toBe(200);
    const order = [...new Set(((await wall()) as unknown as Array<{ shotId: string }>).map((i) => i.shotId))];
    expect(order).toEqual([opening, shotId, ending, loose]);
  });
});
