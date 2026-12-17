import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cCodexEntities, cLlmModels } from "@actiwave/db";
import { EntityCard } from "@actiwave/dsl";
import { MockVideoGenerator, type VideoSubmitRequest } from "@actiwave/generation";
import type { QueueAdapter } from "@actiwave/queue";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { processVideoJob } from "../../agent/src/jobs/asset-video";

/**
 * 画布板上的生成(第 2A 期):服务端按版本号读剧本和画布板组装请求,生成前的检查要确认的先返回问题。
 * 渠道用 type=mock(能力全开、能只用提示词)和 type=minimax 的海螺 2.3(不收尾帧和参考图)两个视频模型;
 * 只受理、入队,不产生真实费用。最后用记录型的生成器跑一次 agent,核对多张参考图一路传到了提交的请求里。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let projectId: string;
let slug: string;
let hailuoId: string;
let mockVideoId: string;
let frameId: string;
let refId: string;
let portraitId: string;

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function multipart(name: string) {
  const boundary = "----actiwaveBoardGen";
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
  return res.json().files[0].assetId as string;
};

const getShot = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${slug}`, headers: creator })).json();
const ops = async (list: unknown[]) => {
  const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/ops`, headers: creator, payload: { batchId: randomUUID(), ops: list } });
  expect(res.statusCode).toBe(200);
  for (const o of res.json().outcomes) expect(o).toEqual({ status: "applied" });
  return res.json().revision as number;
};
const video = async (beatId: string, body: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/beats/${beatId}/video`, headers: creator, payload: { revision: (await getShot()).revision, ...body } });
const nodeImage = async (nodeId: string, body: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/nodes/${nodeId}/image`, headers: creator, payload: { revision: (await getShot()).revision, ...body } });
const provenanceOf = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!.provenance as Record<string, unknown>;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`board_${role}`), password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = { authorization: `Bearer ${r.json().accessToken}` };
    else creator = { authorization: `Bearer ${r.json().accessToken}` };
  }
  const mock = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const minimax = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "minimax", baseUrl: "https://minimax.invalid", apiKey: "not-a-real-key" } });
  const model = async (providerId: string, name: string, modality: "image" | "video", pricing: Record<string, number>, skill?: string) => {
    const m = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId, model: name, modality } });
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${m.json().id}/pricing`, headers: admin, payload: pricing });
    if (skill) await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill, modelId: m.json().id } });
    return m.json().id as string;
  };
  await model(mock.json().id, "board-image", "image", { pricePerImageMilli: 25 }, "shot.beat.frame");
  mockVideoId = await model(mock.json().id, "board-video", "video", { priceVideo6Milli: 2000, priceVideo10Milli: 4000 }, "video.beat");
  hailuoId = await model(minimax.json().id, "MiniMax-Hailuo-2.3", "video", { priceVideo6Milli: 2000, priceVideo10Milli: 4000 });

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "画布板生成验收" } })).json().id;
  slug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "雾巷" } })).json().id;
  const beats = [
    { id: "beat_g1", description: "@阿青 推门进屋", shotSize: "近景", durationMs: 5000, dialogue: [] },
    { id: "beat_g2", description: "灯亮了", shotSize: "全景", durationMs: 4000, dialogue: [] },
  ];
  frameId = await upload("首帧.png");
  refId = await upload("参考.png");
  portraitId = await upload("定妆照.png");
  const card = EntityCard.parse({ id: "aqing", type: "character", name: "阿青", profile: "十九岁", visual: { prompt: "短发,蓝布衫", anchor: { assetId: portraitId } } });
  await db.insert(cCodexEntities).values({ projectId, type: "character", slug: "aqing", name: "阿青", doc: card });
  const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${slug}`, headers: creator, payload: { beats } }));
  expect(save.statusCode, save.body).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("画布板上的生成 e2e(第 2A 期)", () => {
  it("版本号对不上 409,带上现在的版本号;别人的作品 404", async () => {
    const stale = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/beats/beat_g1/video`, headers: creator, payload: { revision: 999 } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().currentRevision).toBe((await getShot()).revision);
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("board_other"), password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, "creator");
    await app.get(CasbinService).reload();
    const foreign = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${slug}/beats/beat_g1/video`, headers: { authorization: `Bearer ${r.json().accessToken}` }, payload: { revision: 1 } });
    expect(foreign.statusCode).toBe(404);
  });

  it("一张图都不带:先确认;回答「直接生成」后受理,提示词跟随剧本现拼,模型和时长在受理时定下", async () => {
    const asked = await video("beat_g1");
    expect(asked.statusCode).toBe(200);
    expect(asked.json()).toMatchObject({ status: "confirm", questions: [{ kind: "noImage" }] });
    const go = await video("beat_g1", { answers: { noImage: "go" } });
    expect(go.json()).toMatchObject({ status: "accepted", notices: [] });
    const p = await provenanceOf(go.json().assetIds[0]);
    expect(p).toMatchObject({ skill: "video.beat", shotId: slug, beatId: "beat_g1", modelId: mockVideoId, durationSec: 5, revision: (await getShot()).revision });
    expect(p.prompt).toContain("阿青(");
    expect(p).not.toHaveProperty("firstFrameAssetId");
  });

  it("接了首帧和两张参考图(一张设定、一张图片节点):按接的顺序带上", async () => {
    await ops([
      { op: "insert", list: { kind: "nodes" }, item: { id: "node_frame", kind: "image", asset: { assetId: frameId } }, after: null },
      { op: "insert", list: { kind: "nodes" }, item: { id: "node_ref", kind: "image", asset: { assetId: refId } }, after: "node_frame" },
      { op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "first", value: { node: "node_frame" } },
      { op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "refs", value: [{ entity: "aqing" }, { node: "node_ref" }] },
    ]);
    const res = await video("beat_g1");
    expect(res.json()).toMatchObject({ status: "accepted" });
    const p = await provenanceOf(res.json().assetIds[0]);
    expect(p).toMatchObject({ firstFrameAssetId: frameId, refAssets: [{ assetId: portraitId }, { assetId: refId }] });
  });

  it("这一拍单独选了海螺 2.3:尾帧和参考图用不上,先问;「这次不带它」后只带首帧,时长按模型取整", async () => {
    await ops([
      { op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "last", value: { node: "node_ref" } },
      { op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "gen", value: { modelId: hailuoId } },
    ]);
    const asked = await video("beat_g1");
    expect(asked.json()).toMatchObject({ status: "confirm", questions: [{ kind: "unusable", items: [{ port: "last" }, { port: "refs" }] }] });
    const drop = await video("beat_g1", { answers: { unusable: "drop" } });
    expect(drop.json()).toMatchObject({ status: "accepted" });
    const p = await provenanceOf(drop.json().assetIds[0]);
    expect(p).toMatchObject({ modelId: hailuoId, firstFrameAssetId: frameId, durationSec: 6 });
    expect(p).not.toHaveProperty("lastFrameAssetId");
    expect(p).not.toHaveProperty("refAssets");
    // 线留在画布上
    expect((await getShot()).board.beats[0]).toMatchObject({ last: { node: "node_ref" }, refs: [{ entity: "aqing" }, { node: "node_ref" }] });
  });

  it("接的图不能用了(这里把它改成失败的任务):按没接处理并提示", async () => {
    await ops([{ op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "gen", old: { modelId: hailuoId }, value: undefined }]);
    const [before] = await db.select().from(cAssets).where(eq(cAssets.id, refId));
    await db.update(cAssets).set({ status: "failed", adopted: false }).where(eq(cAssets.id, refId));
    const res = await video("beat_g1");
    expect(res.json()).toMatchObject({ status: "accepted", notices: expect.arrayContaining([expect.stringContaining("尾帧")]) });
    const p = await provenanceOf(res.json().assetIds[0]);
    expect(p).toMatchObject({ firstFrameAssetId: frameId, refAssets: [{ assetId: portraitId }] });
    expect(p).not.toHaveProperty("lastFrameAssetId");
    await db.update(cAssets).set({ status: before!.status, adopted: before!.adopted }).where(eq(cAssets.id, refId));
  });

  it("AI 图片节点出一轮两张:跟随归属的近景拍,自动带上人物定妆照和腰部以上的构图约束;各轮候选按节点找回", async () => {
    await ops([{ op: "insert", list: { kind: "nodes" }, item: { id: "node_ai", kind: "imageAi", owner: { beatId: "beat_g1", when: "start" } }, after: "node_ref" }]);
    const res = await nodeImage("node_ai");
    expect(res.json()).toMatchObject({ status: "accepted" });
    expect(res.json().assetIds).toHaveLength(2);
    const [a, b] = await Promise.all(res.json().assetIds.map((id: string) => provenanceOf(id)));
    expect(a).toMatchObject({ skill: "shot.beat.frame", nodeId: "node_ai", shotId: slug, beatId: "beat_g1", width: 1536, height: 1024,
      candidate: 1, candidates: 2, referenceAssetId: portraitId, referenceAuto: true });
    expect(b!.batchKey).toBe(a!.batchKey);
    expect(a!.prompt).toContain("腰部以上");
    expect(a!.prompt).toContain("不能出现任何文字");

    const rounds = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${slug}/node-rounds`, headers: creator });
    expect(rounds.statusCode).toBe(200);
    expect(rounds.json().nodes).toHaveLength(1);
    expect(rounds.json().nodes[0].nodeId).toBe("node_ai");
    expect(rounds.json().nodes[0].rounds[0].candidates.map((c: { id: string }) => c.id)).toEqual(res.json().assetIds);
  });

  it("没有归属、也没写提示词的 AI 图片节点:不能出图,说明原因", async () => {
    await ops([{ op: "insert", list: { kind: "nodes" }, item: { id: "node_free", kind: "imageAi" }, after: "node_ai" }]);
    const res = await nodeImage("node_free");
    expect(res.json()).toMatchObject({ status: "blocked", reason: expect.stringContaining("先写画面提示词") });
  });

  it("作品生成默认(第 2B 期):没单独选的拍用作品默认的模型和档;默认的模型停用后回退到后台的并提示;写入时校验", async () => {
    const patch = async (genDefaults: unknown) => {
      const detail = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: creator })).json();
      return app.inject({ method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { baseRevision: detail.revision, genDefaults } });
    };
    expect((await patch({ videoModelId: randomUUID() })).statusCode).toBe(400);
    const noTier = await patch({ videoModelId: hailuoId, resolution: "4k" });
    expect(noTier.statusCode).toBe(400);
    expect(noTier.json().message).toContain("没有 4k 这一档");
    const ok = await patch({ videoModelId: hailuoId, resolution: "1080P" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().genDefaults).toEqual({ videoModelId: hailuoId, resolution: "1080p" });

    const go = await video("beat_g2", { answers: { noImage: "go" } });
    expect(go.json(), go.body).toMatchObject({ status: "accepted" });
    expect(await provenanceOf(go.json().assetIds[0])).toMatchObject({ modelId: hailuoId, resolution: "1080p", durationSec: 6 });

    await db.update(cLlmModels).set({ enabled: false }).where(eq(cLlmModels.id, hailuoId));
    try {
      const back = await video("beat_g2", { answers: { noImage: "go" } });
      expect(back.json(), back.body).toMatchObject({ status: "accepted" });
      expect(back.json().notices).toContain("作品默认的视频模型「Hailuo 2.3」已经不能用,这次用后台默认的模型");
      expect(await provenanceOf(back.json().assetIds[0])).toMatchObject({ modelId: mockVideoId });
    } finally {
      await db.update(cLlmModels).set({ enabled: true }).where(eq(cLlmModels.id, hailuoId));
      expect((await patch({})).json().genDefaults).toEqual({});
    }
  });

  it("agent:多张参考图一路传到提交给渠道的请求里", async () => {
    await ops([{ op: "set", target: { kind: "beatBoard", beat: "beat_g1" }, field: "last", old: { node: "node_ref" }, value: undefined }]);
    const res = await video("beat_g1");
    const assetId = res.json().assetIds[0] as string;
    const submitted: VideoSubmitRequest[] = [];
    class Recording extends MockVideoGenerator {
      override async submit(req: VideoSubmitRequest) {
        submitted.push(req);
        return super.submit(req);
      }
    }
    const queue: QueueAdapter = {
      start: async () => {}, stop: async () => {}, ensure: async () => {}, send: async () => "job", on: async () => {},
      fetch: async () => [], jobState: async () => null, complete: async () => {},
    };
    const { createStorage } = await import("@actiwave/storage");
    const worker = createDb(process.env.DATABASE_URL!, 1);
    await processVideoJob(assetId, { db: worker, queue, appSecret: process.env.APP_SECRET!, storage: createStorage(), pollDelaySec: 1, videoFactory: () => new Recording() });
    await worker.$client.end({ timeout: 2 });
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.firstFrameImage).toMatch(/^data:image\/png;base64,/);
    expect(submitted[0]!.refImages).toHaveLength(2);
  });
});
