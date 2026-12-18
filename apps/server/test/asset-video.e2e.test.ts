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
 * ① 受理(第 2B 期起只有按画布板生成这一个入口,`POST …/shots/:slug/beats/:beatId/video`;
 *    生成前的检查、归属和版本号见 board-generate.e2e.test.ts):落库 + 入队,任务列表带拍;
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
  // 渠道 + 每秒 0 元的视频模型(ADR-082)
  await pg`insert into c_ai_channels (id,name,protocol,base_url,api_key_enc) values (${randomUUID()},'w3-video-seed','mock','https://mock.local',${encryptSecret('mock', process.env.APP_SECRET!)}) on conflict(name) do nothing`;
  const [channel] = await pg`select id from c_ai_channels where name='w3-video-seed'`;
  await pg`update c_ai_channels set enabled=true where id=${channel!.id}`;
  await pg`insert into c_ai_models (key,name,modality,channel_id,upstream,cost,cost_version) values ('w3-seed-video','seed-video','video',${channel!.id},'seed-video',${pg.json([{ unit: 'second', price: 0 }])},'v0') on conflict(key) do nothing`;
  // 技能「生成视频」只用这个模型(ADR-083)
  await pg`insert into c_ai_skill_settings(skill,default_model) values ('video.beat','w3-seed-video') on conflict(skill) do update set default_model=excluded.default_model`;
  await pg`delete from c_ai_skill_models where skill='video.beat'`;
  await pg`insert into c_ai_skill_models(skill,model_key,position) values ('video.beat','w3-seed-video',0)`;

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
  let shotSlug: string;
  const BEAT = "beat_1";
  const auth = () => ({ authorization: `Bearer ${token}` });
  const shotOps = async (list: unknown[]) => {
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotSlug}/ops`, headers: auth(), payload: { batchId: randomUUID(), ops: list } });
    expect(res.statusCode, res.body).toBe(200);
    for (const o of res.json().outcomes) expect(o).toEqual({ status: "applied" });
  };
  /** 这一拍按画布板生成视频(首帧口接着上传的图),受理后返回资产 id */
  const generateVideo = async () => {
    const shot = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth() })).json();
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${BEAT}/video`, headers: auth(), payload: { revision: shot.revision } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: "accepted" });
    return res.json().assetIds[0] as string;
  };

  it("前置:创作者×2 + 作品 + 上传首帧图 + 一镜一拍,首帧口接上这张图", async () => {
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

    shotSlug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth(), payload: { title: "夜巷" } })).json().id;
    await shotOps([
      { op: "insert", list: { kind: "beats" }, item: { id: BEAT, description: "镜头缓缓推近,夜巷霓虹闪烁", durationMs: 6000, dialogue: [] }, after: null },
      { op: "insert", list: { kind: "nodes" }, item: { id: "node_frame", kind: "image", asset: { assetId: frameAssetId } }, after: null },
      { op: "set", target: { kind: "beatBoard", beat: BEAT }, field: "first", value: { node: "node_frame" } },
    ]);
  });

  // ---------- ① 创建端点 ----------

  it("视频任务受理 → kind=video pending;任务列表带 shotId/beatId/durationSec", async () => {
    const id = await generateVideo();
    // 受理与入队同事务,任务号记在执行记录上(P-114)
    const queued = await pg`select j.state from c_generation_executions e
      join pgboss.job j on j.name = 'asset.video' and j.id = e.queue_job_id where e.asset_id = ${id}`;
    expect(queued.map((r) => r.state)).toEqual(["created"]);

    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/${id}`,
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
    const t = tasks.json().items.find((x: { id: string }) => x.id === id);
    expect(t.kind).toBe("asset");
    expect(t.assetTask).toMatchObject({ kind: "video", status: "pending", shotId: shotSlug, beatId: BEAT, durationSec: 6 });
  });

  // ---------- ② worker 状态机(processVideoJob 直接驱动) ----------

  const appSecret = process.env.APP_SECRET ?? "test-app-secret";
  let videoAssetId: string;

  it("受理后渠道禁用:在调用前失败并释放预占", async () => {
    videoAssetId = await generateVideo();
    await pg`update c_ai_channels set enabled=false where name='w3-video-seed'`;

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
    expect((rows[0]!.meta as { error?: string })?.error).toMatch(/渠道已停用/);
    await db.$client.end({ timeout: 2 });
  });

  it("worker:渠道恢复启用后重试(type=mock)→ submit→poll→ready 转存;不重复提交", async () => {
    // 受理时就定下了模型(溯源 modelKey,ADR-078/082);渠道恢复启用后,重试沿用这个模型
    await pg`update c_ai_channels set enabled=true where name='w3-video-seed'`;

    // 重试刚才 failed 的任务(未建渠道任务 → 置回 pending 重走 submit)
    const retry = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/${videoAssetId}/retry`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(retry.statusCode, retry.body).toBe(200);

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
    expect(prov.model).toBe("seed-video");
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
        ${{ prompt: "p", skill: "shot.beat.frame", shotId: shotSlug, beatId: BEAT, slot: "front" }},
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
      url: `/api/creator/projects/${projectId}/beat-assets?shotId=${shotSlug}&beatId=${BEAT}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(hit.statusCode).toBe(200);
    const assets = hit.json().assets as Array<{ kind: string; provenance: { shotId?: string; beatId?: string } }>;
    // 创建用例里带溯源的任务 + 上面直插的 image 任务都命中;返回行必须全部匹配该拍
    expect(assets.some((a) => a.kind === "video")).toBe(true);
    expect(assets.some((a) => a.kind === "image")).toBe(true);
    expect(assets.every((a) => a.provenance?.shotId === shotSlug && a.provenance?.beatId === BEAT)).toBe(true);

    const miss = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/beat-assets?shotId=${shotSlug}&beatId=beat_other`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(miss.statusCode).toBe(200);
    expect(miss.json().assets).toEqual([]);

    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/creator/projects/${projectId}/beat-assets?shotId=${shotSlug}&beatId=${BEAT}`,
          headers: { authorization: `Bearer ${intruderToken}` },
        })
      ).statusCode,
    ).toBe(404);
  });
});
