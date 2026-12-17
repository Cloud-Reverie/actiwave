import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cBudgetControl, cLlmBudgets } from "@actiwave/db";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 首帧墙与批量受理(整改计划 1.2,ADR-054):
 * 逐拍校验不过整批 400;预算不足整批回滚;同一 idempotencyKey 重放返回首次结果;
 * 视频批量取该拍最新可用首帧。生成后端为 mock,不产生真实费用。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let userId: string;
let projectId: string;
let shotId: string;
let beatIds: string[] = [];

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const vp = (n: number) => ({ shotPrompt: `第 ${n} 拍画面`, motionPrompt: `第 ${n} 拍运动`, origin: "template", edited: false });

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
  // mock 渠道 + 定价:批量受理要做预算预留,未定价的路由会拒绝受理
  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  for (const [modality, skill, pricing] of [
    ["image", "shot.beat.frame", { pricePerImageMilli: 25 }],
    ["video", "video.beat", { priceVideo6Milli: 2000, priceVideo10Milli: 4000 }],
  ] as const) {
    const m = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: `wall-${modality}`, modality } });
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${m.json().id}/pricing`, headers: admin, payload: pricing });
    await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill, modelId: m.json().id } });
  }

  const p = await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "首帧墙验收" } });
  projectId = p.json().id;
  const shot = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "鹦鹉螺号" } });
  shotId = shot.json().id;
  const beats = [
    { id: "beat_wall01", description: "舷窗外的海", durationMs: 6000, videoprompt: vp(1) },
    { id: "beat_wall02", description: "尼摩转身", durationMs: 8000, videoprompt: vp(2) },
    { id: "beat_wall03", description: "没有提示词的一拍", durationMs: 6000 },
  ];
  const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats } }));
  expect(save.statusCode).toBe(200);
  beatIds = beats.map((b) => b.id);
});

afterAll(async () => {
  await db.update(cBudgetControl).set({ mode: "shadow", inflightLimitMilli: 50_000 });
  await app.close();
  await db.$client.end();
});

const wall = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/frame-wall`, headers: creator })).json().items;
const batch = (payload: unknown) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/batch`, headers: creator, payload });
const countAssets = async () => (await db.select().from(cAssets).where(eq(cAssets.projectId, projectId))).length;

describe("首帧墙与批量受理 e2e(ADR-054)", () => {
  it("首帧墙列出全部拍,带提示词,尚无任务", async () => {
    const items = await wall();
    expect(items.map((i: { beatId: string }) => i.beatId)).toEqual(beatIds);
    expect(items[0]).toMatchObject({ shotId, beatIndex: 0, shotPrompt: "第 1 拍画面", frame: null, video: null });
    expect(items[2].shotPrompt).toBeNull();
  });

  it("有一拍缺提示词 → 整批 400,一条资产都不写", async () => {
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: beatIds.map((beatId) => ({ shotId, beatId })) });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("第 3 拍缺分镜提示词");
    expect(await countAssets()).toBe(0);
  });

  it("同一拍重复 → 400;拍不存在 → 400", async () => {
    const dup = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: [{ shotId, beatId: beatIds[0] }, { shotId, beatId: beatIds[0] }] });
    expect(dup.statusCode).toBe(400);
    const missing = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: [{ shotId, beatId: "beat_nope" }] });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toContain("不存在");
  });

  it("预算不足 → 整批回滚,一条资产都不写", async () => {
    await app.inject({ method: "PUT", url: "/api/admin/llm/budget-control", headers: admin, payload: { mode: "enforce", inflightLimitMilli: 100_000 } });
    // 个人日额度 30 毫元:第 1 张(25)够,第 2 张不够 → 整批拒绝
    await db.insert(cLlmBudgets).values({ scope: "user", scopeKey: userId, period: "daily", limitMilli: 30 });
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", items: beatIds.slice(0, 2).map((beatId) => ({ shotId, beatId })) });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toContain("整批未受理");
    expect(await countAssets()).toBe(0);
    await db.delete(cLlmBudgets).where(and(eq(cLlmBudgets.scope, "user"), eq(cLlmBudgets.scopeKey, userId)));
    await db.update(cBudgetControl).set({ mode: "shadow" });
  });

  it("首帧批量受理 → 201;同 key 重放返回首次结果;首帧墙显示任务", async () => {
    const key = randomUUID();
    const items = beatIds.slice(0, 2).map((beatId) => ({ shotId, beatId }));
    const first = await batch({ idempotencyKey: key, kind: "frame", items });
    expect(first.statusCode).toBe(201);
    expect(first.json().replayed).toBe(false);
    expect(first.json().accepted).toHaveLength(2);
    const again = await batch({ idempotencyKey: key, kind: "frame", items });
    expect(again.json()).toEqual({ replayed: true, accepted: first.json().accepted });
    expect(await countAssets()).toBe(2);
    // 每拍一条队列任务,任务号记在执行记录上,恢复扫描凭它判断是否还在排队(P-114)
    const jobs = Array.from(await db.execute(sql`select j.state from c_generation_executions e
      join pgboss.job j on j.name = 'asset.generate' and j.id = e.queue_job_id
      where e.asset_id in (${sql.join(first.json().accepted.map((a: { assetId: string }) => sql`${a.assetId}::uuid`), sql`, `)})`));
    expect(jobs).toEqual([{ state: "created" }, { state: "created" }]);

    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, first.json().accepted[0].assetId));
    expect(row!.provenance).toMatchObject({ skill: "shot.beat.frame", shotId, beatId: beatIds[0], width: 1536, height: 1024 });
    expect((row!.provenance as { prompt: string }).prompt).toContain("不能出现任何文字");

    const listed = await wall();
    expect(listed[0].frame?.id).toBe(first.json().accepted[0].assetId);
    expect(listed[2].frame).toBeNull();

    // 任务列表带排队位置(整改计划阶段 4);测试库没有完成过的任务,只给位置不给时间
    const tasks = await app.inject({ method: "GET", url: "/api/creator/tasks?limit=50", headers: creator });
    const queued = (tasks.json().items as Array<{ assetTask: { id: string; queue: { ahead: number; etaSec: number | null } | null } | null }>)
      .filter((t) => first.json().accepted.some((a: { assetId: string }) => a.assetId === t.assetTask?.id));
    expect(queued.map((t) => t.assetTask!.queue!.ahead).sort()).toEqual([0, 1]);
    expect(queued.every((t) => t.assetTask!.queue!.etaSec === null)).toBe(true);
  });

  it("视频批量:没有首帧时看路由模型能不能只用提示词生成;首帧就绪后 → 201,取最新就绪首帧,时长按模型取整", async () => {
    // 路由指向不能文生的模型(S2V-01)时,没有首帧整批 400
    const mm = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "minimax", baseUrl: "https://minimax.invalid/v1", apiKey: "not-used" } });
    const s2v = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: mm.json().id, model: "S2V-01", modality: "video" } });
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${s2v.json().id}/pricing`, headers: admin, payload: { priceVideo6Milli: 2000 } });
    const routes = (await app.inject({ method: "GET", url: "/api/admin/llm/routes", headers: admin })).json() as { items: Array<{ skill: string; modelId: string }> };
    const mockVideo = routes.items.find((r) => r.skill === "video.beat")!.modelId;
    await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "video.beat", modelId: s2v.json().id } });
    const noFrame = await batch({ idempotencyKey: randomUUID(), kind: "video", items: [{ shotId, beatId: beatIds[0] }] });
    expect(noFrame.statusCode).toBe(400);
    expect(noFrame.json().message).toContain("还没有可用的首帧");
    await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "video.beat", modelId: mockVideo } });

    // 能只用提示词生成的模型(mock):不带首帧照常受理(ADR-078)
    const textOnly = await batch({ idempotencyKey: randomUUID(), kind: "video", items: [{ shotId, beatId: beatIds[0] }] });
    expect(textOnly.statusCode).toBe(201);
    const [t2v] = await db.select().from(cAssets).where(eq(cAssets.id, textOnly.json().accepted[0].assetId));
    expect(t2v!.provenance).toMatchObject({ skill: "video.beat", durationSec: 6, prompt: "第 1 拍运动" });
    expect(t2v!.provenance).not.toHaveProperty("firstFrameAssetId");

    // 模拟 agent 完成首帧(mock 渠道不在测试里跑 worker)
    await db.update(cAssets).set({ status: "ready", storageKey: `${projectId}/tmp/frame.png` })
      .where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"), sql`${cAssets.provenance} ? 'beatId'`));
    const frames = await db.select().from(cAssets).where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image")));
    const frameOf = (beatId: string) => frames.find((f) => (f.provenance as { beatId: string }).beatId === beatId)!.id;

    const res = await batch({ idempotencyKey: randomUUID(), kind: "video", items: beatIds.slice(0, 2).map((beatId) => ({ shotId, beatId })) });
    expect(res.statusCode).toBe(201);
    const videos = (await db.select().from(cAssets).where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "video"))))
      .filter((v) => v.id !== t2v!.id);
    const byBeat = new Map(videos.map((v) => [(v.provenance as { beatId: string }).beatId, v.provenance as Record<string, unknown>]));
    expect(byBeat.get(beatIds[0])).toMatchObject({ skill: "video.beat", durationSec: 6, firstFrameAssetId: frameOf(beatIds[0]!), prompt: "第 1 拍运动" });
    // mock 不声明时长档,8 秒的拍按整秒提交;声明了档位的模型由 snapVideoDuration 取整(单测覆盖)
    expect(byBeat.get(beatIds[1])).toMatchObject({ durationSec: 8, firstFrameAssetId: frameOf(beatIds[1]!) });
  });

  it("多候选(整改计划 3.3):一拍出 2 张成为一轮;挑一张即采纳,视频与分镜页都用它;可以改挑", async () => {
    const beatId = beatIds[0]!;
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", candidates: 2, items: [{ shotId, beatId }] });
    expect(res.statusCode).toBe(201);
    const ids = (res.json().accepted as Array<{ assetId: string }>).map((a) => a.assetId);
    expect(ids).toHaveLength(2);
    const rows = await db.select().from(cAssets).where(inArray(cAssets.id, ids));
    expect(rows.map((r) => (r.provenance as { candidate: number }).candidate).sort()).toEqual([1, 2]);
    const previous = (await wall())[0].chosenFrame.id as string;

    // 模拟 agent 出图:文件真实存在,采纳时才能通过文件校验
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    for (const id of ids) {
      const key = `${projectId}/tmp/${id}.png`;
      await storage.put(key, PNG, "image/png");
      await db.update(cAssets).set({ status: "ready", storageKey: key }).where(eq(cAssets.id, id));
    }
    let item = (await wall())[0];
    expect(item.candidates.map((c: { id: string }) => c.id).sort()).toEqual([...ids].sort());
    expect(item.candidates.every((c: { adopted: boolean }) => c.adopted === false)).toBe(true);
    // 还没挑:不自动顶替之前那张单张首帧
    expect(item.chosenFrame.id).toBe(previous);

    const pickFrame = (id: string) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${id}/adopt`, headers: creator, payload: {} });
    expect((await pickFrame(ids[1]!)).statusCode).toBe(200);
    item = (await wall())[0];
    expect(item.chosenFrame.id).toBe(ids[1]);
    const beatAssets = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/beat-assets?shotId=${shotId}&beatId=${beatId}`, headers: creator });
    expect(beatAssets.json().chosenFrameId).toBe(ids[1]);

    await new Promise((r) => setTimeout(r, 5));
    expect((await pickFrame(ids[0]!)).statusCode).toBe(200);
    expect((await wall())[0].chosenFrame.id).toBe(ids[0]);
    // 改挑回已采纳过的那张也生效
    await new Promise((r) => setTimeout(r, 5));
    expect((await pickFrame(ids[1]!)).statusCode).toBe(200);
    expect((await wall())[0].chosenFrame.id).toBe(ids[1]);

    const video = await batch({ idempotencyKey: randomUUID(), kind: "video", items: [{ shotId, beatId }] });
    expect(video.statusCode).toBe(201);
    const [v] = await db.select().from(cAssets).where(eq(cAssets.id, video.json().accepted[0].assetId));
    expect((v!.provenance as { firstFrameAssetId: string }).firstFrameAssetId).toBe(ids[1]);
  });

  it("候选数超出 1～4 → 400", async () => {
    const res = await batch({ idempotencyKey: randomUUID(), kind: "frame", candidates: 5, items: [{ shotId, beatId: beatIds[1] }] });
    expect(res.statusCode).toBe(400);
  });

  it("他人作品 → 404", async () => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("wall_other"), password: "password123" } });
    const other = { authorization: `Bearer ${r.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: other });
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/frame-wall`, headers: other });
    expect(res.statusCode).toBe(404);
  });
});
