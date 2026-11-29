import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { encryptSecret } from "@actiwave/llm";
import { FakeStorage } from "@actiwave/storage";
import type { QueueAdapter } from "@actiwave/queue";
import { createDb } from "@actiwave/db/node";
import { processVideoJob } from "../../agent/src/jobs/asset-video";

/**
 * 视频生成 e2e(ADR-027):
 * ① 创建端点(归属 404 / 首帧校验 400 / 参数校验 / 落库+入队);
 * ② worker 状态机(直接调 processVideoJob + FakeStorage + 记录型队列):
 *    pending→submit→generating(vendorTaskId 落库+延迟再投递)→poll 多次→ready 转存;
 *    无视频路由 → failed 且文案指向配置入口;submit 网络失败 → failed 可重试;
 *    已建渠道任务的 retry 续传(不重复 submit)。
 * 路由用 type=mock 的 provider(密钥加解密链路同生产;resolveVideoGenerator 落 MockVideoGenerator),
 * 产物是 Mock 的 mp4 data URL,worker 下载转存路径完整走通。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
  const providerId = randomUUID(), modelId = randomUUID();
  await pg`insert into c_llm_providers (id,name,type,base_url,api_key_enc) values (${providerId},'w3-video-seed','mock','https://mock.local',${encryptSecret('mock', process.env.APP_SECRET!)}) on conflict(name) do nothing`;
  const [provider] = await pg`select id from c_llm_providers where name='w3-video-seed'`;
  await pg`update c_llm_providers set enabled=true where id=${provider!.id}`;
  await pg`insert into c_llm_models (id,provider_id,model,modality,price_per_call_milli) values (${modelId},${provider!.id},'seed-video','video',0) on conflict(provider_id,model) do nothing`;
  const [model] = await pg`select id from c_llm_models where provider_id=${provider!.id} and model='seed-video'`;
  await pg`insert into c_llm_routes(skill,model_id) values ('video.beat',${model!.id}) on conflict(skill) do update set model_id=excluded.model_id`;

});

afterAll(async () => {
  await app.close();
  await pg.end();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function multipart(parts: Array<{ name: string; filename: string; type: string; data: Buffer }>) {
  const boundary = "----actiwaveBoundary7d1a2c";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\ncontent-disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\ncontent-type: ${p.type}\r\n\r\n`,
      ),
    );
    chunks.push(p.data);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

/** 记录型队列:send 全记录不投递(worker 直接调 processVideoJob 驱动) */
function recordingQueue() {
  const sent: Array<{ name: string; assetId: string; delaySec?: number }> = [];
  const queue: QueueAdapter = {
    start: async () => {},
    stop: async () => {},
    ensure: async () => {},
    send: async (spec, data, opts) => {
      sent.push({ name: spec.name, assetId: (data as { assetId: string }).assetId, delaySec: opts?.delaySec });
      return `job-${sent.length}`;
    },
    on: async () => {},
    fetch: async () => [],
    jobState: async () => null,
    complete: async () => {},
  };
  return { queue, sent };
}

describe("视频生成 e2e(ADR-027)", () => {
  const maker = uniqueUsername("vmaker");
  const intruder = uniqueUsername("vintruder");
  let token: string;
  let intruderToken: string;
  let projectId: string;
  let frameAssetId: string;

  it("前置:创作者×2 + 作品 + 上传首帧图", async () => {
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: maker, password: "password123" } });
    token = reg.json().accessToken;
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${token}` } });
    const reg2 = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: intruder, password: "password123" } });
    intruderToken = reg2.json().accessToken;
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${intruderToken}` } });

    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: { authorization: `Bearer ${token}` },
      payload: { title: "视频测试作品" },
    });
    projectId = created.json().id;

    const { payload, headers } = multipart([{ name: "files", filename: "首帧.png", type: "image/png", data: PNG }]);
    const up = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/upload`,
      headers: { authorization: `Bearer ${token}`, ...headers },
      payload,
    });
    expect(up.statusCode).toBe(201);
    frameAssetId = up.json().files[0].assetId;
  });

  // ---------- ① 创建端点 ----------

  it("视频任务创建 → 201 + kind=video pending;任务列表带 shotId/beatId/durationSec", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/video`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        prompt: "镜头缓缓推近,夜巷霓虹闪烁",
        firstFrameAssetId: frameAssetId,
        durationSec: 6,
        shotId: "s1_night_alley",
        beatId: "beat-1",
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().status).toBe("pending");
    // 受理与入队同事务,任务号记在执行记录上(P-114)
    const queued = await pg`select j.state from c_generation_executions e
      join pgboss.job j on j.name = 'asset.video' and j.id = e.queue_job_id where e.asset_id = ${res.json().id}`;
    expect(queued.map((r) => r.state)).toEqual(["created"]);

    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/${res.json().id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().kind).toBe("video");

    const tasks = await app.inject({
      method: "GET",
      url: "/api/creator/tasks?limit=10",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(tasks.statusCode).toBe(200);
    const t = tasks.json().items.find((x: { id: string }) => x.id === res.json().id);
    expect(t.kind).toBe("asset");
    expect(t.assetTask).toMatchObject({ kind: "video", status: "pending", shotId: "s1_night_alley", beatId: "beat-1", durationSec: 6 });
  });

  it("首帧资产不存在 → 404;跨项目首帧 → 404;prompt>2000 → 400", async () => {
    const r1 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/video`,
      headers: { authorization: `Bearer ${token}` },
      payload: { prompt: "x", firstFrameAssetId: randomUUID() },
    });
    expect(r1.statusCode).toBe(404);

    // intruder 的作品 + 他自己的首帧;maker 拿别人的项目 id 建视频 → 404(归属)
    const p2 = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: { authorization: `Bearer ${intruderToken}` },
      payload: { title: "他人作品" },
    });
    const r2 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${p2.json().id}/assets/video`,
      headers: { authorization: `Bearer ${token}` },
      payload: { prompt: "x", firstFrameAssetId: frameAssetId },
    });
    expect(r2.statusCode).toBe(404);

    const r3 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/video`,
      headers: { authorization: `Bearer ${token}` },
      payload: { prompt: "x".repeat(2001), firstFrameAssetId: frameAssetId },
    });
    expect(r3.statusCode).toBe(400);
  });

  // ---------- ② worker 状态机(processVideoJob 直接驱动) ----------

  const appSecret = process.env.APP_SECRET ?? "test-app-secret";
  let videoAssetId: string;

  it("受理需有效路由;受理后渠道禁用在调用前失败并释放预占", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/video`,
      headers: { authorization: `Bearer ${token}` },
      payload: { prompt: "镜头推近", firstFrameAssetId: frameAssetId, skill: "video.beat" },
    });
    expect(res.statusCode).toBe(201);
    const missing = await app.inject({ method: 'POST', url: `/api/creator/projects/${projectId}/assets/video`, headers: { authorization: `Bearer ${token}` }, payload: { prompt: 'p', firstFrameAssetId: frameAssetId, skill: 'video.missing' } });
    expect(missing.statusCode).toBe(503);
    videoAssetId = res.json().id;
    await pg`update c_llm_providers set enabled=false where name='w3-video-seed'`;

    // server 存储落 local-disk(dev 共享目录),worker 用同款根推导 FakeStorage 不行——用真实 storage 目录。
    // 但 e2e 里 server 上传走 storage infra(local-disk),processVideoJob 的 storage 必须读得到首帧:
    // 用 LocalDiskStorage 同一默认目录(cwd=apps/server → code/var/storage)。
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    const db = createDb(process.env.DATABASE_URL!, 1);
    const { queue } = recordingQueue();
    await processVideoJob(videoAssetId, { db, queue, appSecret, storage, pollDelaySec: 1 });
    const rows = await pg`select status, meta from c_assets where id = ${videoAssetId}`;
    expect(rows[0]!.status).toBe("failed");
    expect((rows[0]!.meta as { error?: string })?.error).toMatch(/渠道已禁用/);
    await db.$client.end({ timeout: 2 });
  });

  it("worker:配 video.beat 路由(type=mock)→ submit→poll→ready 转存;不重复提交", async () => {
    // 路由:type=mock provider + modality=video model + video.beat route
    const enc = encryptSecret("sk-mock", appSecret);
    await pg`
      insert into c_llm_providers (id, name, type, base_url, api_key_enc, enabled)
      values (${randomUUID()}::uuid, 'video-mock', 'mock', 'https://mock.local', ${enc}, true)
      on conflict (name) do nothing
    `;
    const provider = await pg`select id from c_llm_providers where name = 'video-mock'`;
    await pg`
      insert into c_llm_models (id, provider_id, model, modality, enabled, price_per_call_milli)
      values (${randomUUID()}::uuid, ${provider[0]!.id}::uuid, 'mock-video-1', 'video', true, 0)
      on conflict (provider_id, model) do nothing
    `;
    const model = await pg`select id from c_llm_models where provider_id = ${provider[0]!.id}::uuid and model = 'mock-video-1'`;
    await pg`
      insert into c_llm_routes (skill, model_id) values ('video.beat', ${model[0]!.id}::uuid)
      on conflict (skill) do update set model_id = excluded.model_id
    `;

    // 重试刚才 failed 的任务(未建渠道任务 → 置回 pending 重走 submit)
    const retry = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${videoAssetId}/retry`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(retry.statusCode).toBe(200);

    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    const db = createDb(process.env.DATABASE_URL!, 1);
    const { queue, sent } = recordingQueue();

    // submit:pending → generating + vendorTaskId + 延迟再投递
    await processVideoJob(videoAssetId, { db, queue, appSecret, storage, pollDelaySec: 7 });
    let rows = await pg`select status, provenance from c_assets where id = ${videoAssetId}`;
    expect(rows[0]!.status).toBe("generating");
    const prov = rows[0]!.provenance as { vendorTaskId?: string; model?: string };
    expect(prov.vendorTaskId).toMatch(/^mock-/);
    expect(prov.model).toBe("mock-video-1");
    expect(sent.some((s) => s.assetId === videoAssetId && s.delaySec === 7)).toBe(true);

    // poll:Mock 立即 succeeded → ready + tmp 转存
    await processVideoJob(videoAssetId, { db, queue, appSecret, storage, pollDelaySec: 7 });
    rows = await pg`select status, storage_key from c_assets where id = ${videoAssetId}`;
    expect(rows[0]!.status).toBe("ready");
    expect(String(rows[0]!.storage_key)).toMatch(/^blobs\/[a-f0-9-]+\.mp4$/);
    // ready 后再投递是幂等空操作,不会重复 submit
    await processVideoJob(videoAssetId, { db, queue, appSecret, storage, pollDelaySec: 7 });
    rows = await pg`select status from c_assets where id = ${videoAssetId}`;
    expect(rows[0]!.status).toBe("ready");
    await db.$client.end({ timeout: 2 });

    // 详情轮询:url 可直出
    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/${videoAssetId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detail.json().status).toBe("ready");
    expect(detail.json().url).toMatch(/^\/api\/files\//);
    const fileRes = await app.inject({ method: "GET", url: detail.json().url });
    expect(fileRes.statusCode).toBe(200);
  });

  it("retry:generating + vendorTaskId 的在途任务允许续传(不重置状态)", async () => {
    // 手工造一条「generating 且已建渠道任务」的行(模拟轮询 job 丢失的在途任务)
    const id = randomUUID();
    await pg`
      insert into c_assets (id, project_id, kind, status, provenance, source, created_by)
      values (${id}::uuid, ${projectId}::uuid, 'video', 'generating',
        ${JSON.stringify({ prompt: "x", skill: "video.beat", durationSec: 6, firstFrameAssetId: frameAssetId, vendorTaskId: "mock-lost", submittedAt: new Date(Date.now() - 60 * 60_000).toISOString() })}::jsonb,
        'ai', (select id from users where username = ${maker} limit 1))
    `;
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${id}/retry`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const queued = await pg`select j.state from c_generation_executions e
      join pgboss.job j on j.name = 'asset.video' and j.id = e.queue_job_id where e.asset_id = ${id}`;
    expect(queued.map((r) => r.state)).toEqual(["created"]);
    const rows = await pg`select status, provenance from c_assets where id = ${id}`;
    expect(rows[0]!.status).toBe("generating");
    expect(Date.parse(rows[0]!.provenance.submittedAt)).toBeLessThan(Date.now() - 50 * 60_000);
    expect(Date.parse(rows[0]!.provenance.pollStartedAt)).toBeGreaterThan(Date.now() - 10_000);
    // worker poll:Mock 立即 succeeded → ready(续传链路完整)
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    const db = createDb(process.env.DATABASE_URL!, 1);
    await processVideoJob(id, { db, queue: recordingQueue().queue, appSecret, storage, pollDelaySec: 1 });
    const after = await pg`select status from c_assets where id = ${id}`;
    expect(after[0]!.status).toBe("ready");
    await db.$client.end({ timeout: 2 });
  });

  it("retry:超时 failed 视频刷新续查窗口,仍沿用原渠道任务", async () => {
    const id = randomUUID();
    const submittedAt = new Date(Date.now() - 60 * 60_000).toISOString();
    await pg`insert into c_assets (id, project_id, kind, status, provenance, source, created_by)
      values (${id}::uuid, ${projectId}::uuid, 'video', 'failed',
        ${JSON.stringify({ prompt: "x", skill: "video.beat", durationSec: 6, vendorTaskId: "mock-timed-out", submittedAt })}::jsonb,
        'ai', (select id from users where username = ${maker} limit 1))`;
    const retry = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${id}/retry`, headers: { authorization: `Bearer ${token}` } });
    expect(retry.statusCode).toBe(200);
    const db = createDb(process.env.DATABASE_URL!, 1);
    try {
      const { createStorage } = await import("@actiwave/storage");
      // 没有首帧参数;若误走 submit 会失败,只有 query 既有任务才能成功。
      await processVideoJob(id, { db, queue: recordingQueue().queue, appSecret, storage: createStorage() });
      const [row] = await pg`select status, provenance from c_assets where id = ${id}`;
      expect(row!.status).toBe("ready");
      expect(row!.provenance.vendorTaskId).toBe("mock-timed-out");
      expect(row!.provenance.submittedAt).toBe(submittedAt);
    } finally {
      await db.$client.end({ timeout: 2 });
    }
  });

  let originalVideoUrl: string;
  it("adopt:视频任务转正进 AI 根目录,显示名带拍号", async () => {
    originalVideoUrl = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/assets/${videoAssetId}`, headers: { authorization: `Bearer ${token}` } })).json().url;
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${videoAssetId}/adopt`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toBe(originalVideoUrl);
    const lib = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/files?kind=video`,
      headers: { authorization: `Bearer ${token}` },
    });
    const file = lib.json().files.find((f: { assetId: string }) => f.assetId === videoAssetId);
    expect(file).toBeTruthy();
    expect(file.kind).toBe("video");
    expect(file.path).toMatch(/^AI\//);
    expect((await app.inject({ method: "GET", url: originalVideoUrl })).statusCode).toBe(200);
  });

  it("adopt 幂等:已转正资产再 adopt 直接返回现址(不重复 move)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${videoAssetId}/adopt`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toBe(originalVideoUrl);
  });

  it("tasks.adopted:未采纳(tmp)false,采纳后 true——队列按钮状态服务端判定", async () => {
    // 造一条 ready 但仍在 tmp 的图任务(SQL 直插;storage 补一个真实文件供 move)
    const id = randomUUID();
    const key = `${projectId}/tmp/${id}.png`;
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    await storage.put(key, PNG, "image/png");
    await pg`
      insert into c_assets (id, project_id, kind, status, storage_key, provenance, source, created_by)
      values (${id}::uuid, ${projectId}::uuid, 'image', 'ready', ${key},
        ${{ prompt: "p", skill: "shot.beat.frame", shotId: "s1_night_alley", beatId: "beat-1", slot: "front" }},
        'ai', (select id from users where username = ${maker} limit 1))
    `;
    const before = await app.inject({
      method: "GET",
      url: "/api/creator/tasks?limit=50",
      headers: { authorization: `Bearer ${token}` },
    });
    const rowBefore = before.json().items.find((t: { id: string }) => t.id === id);
    expect(rowBefore).toBeTruthy();
    expect(rowBefore.assetTask.adopted).toBe(false);
    // 已转正的 videoAssetId → true
    const rowVideo = before.json().items.find((t: { id: string }) => t.id === videoAssetId);
    expect(rowVideo.assetTask.adopted).toBe(true);

    const adopt = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${id}/adopt`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(adopt.statusCode).toBe(200);
    const after = await app.inject({
      method: "GET",
      url: "/api/creator/tasks?limit=50",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(after.json().items.find((t: { id: string }) => t.id === id).assetTask.adopted).toBe(true);
  });

  it("beat-assets:按 shotId+beatId 恢复该拍产物(弹层重开不丢);过滤不匹配为空;他人 404", async () => {
    const hit = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/beat-assets?shotId=s1_night_alley&beatId=beat-1`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(hit.statusCode).toBe(200);
    const assets = hit.json().assets as Array<{ kind: string; provenance: { shotId?: string; beatId?: string } }>;
    // 创建用例里带溯源的任务 + 上面直插的 image 任务都命中;返回行必须全部匹配该拍
    expect(assets.some((a) => a.kind === "video")).toBe(true);
    expect(assets.some((a) => a.kind === "image")).toBe(true);
    expect(assets.every((a) => a.provenance?.shotId === "s1_night_alley" && a.provenance?.beatId === "beat-1")).toBe(true);

    const miss = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/beat-assets?shotId=s1_night_alley&beatId=beat-other`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(miss.statusCode).toBe(200);
    expect(miss.json().assets).toEqual([]);

    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/creator/projects/${projectId}/beat-assets?shotId=s1_night_alley&beatId=beat-1`,
          headers: { authorization: `Bearer ${intruderToken}` },
        })
      ).statusCode,
    ).toBe(404);
  });
});
