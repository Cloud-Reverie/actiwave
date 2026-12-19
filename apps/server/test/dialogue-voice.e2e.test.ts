import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cProjects, cProjectVersions, cShots } from "@actiwave/db";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot, opsProblems } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { cost, createChannel, createModel, setSkillModels } from "./ai-fixtures";

/**
 * 对白配音(整改计划 2.4,ADR-058):音色设置、逐句受理(缺音色整批拒绝)、
 * 配音挂到对白行后进入试玩数据,台词改过的行不播。生成后端为 mock,不跑 agent。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let projectId: string;
let shotId: string;
let slug: string;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`voice_${role}`), password: "password123" } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = headers;
    else creator = headers;
  }
  // 每千字符 300 毫元
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  await setSkillModels(app, admin, "tts.dialogue", await createModel(app, admin, { channelId: mock, upstream: `voice-${randomUUID()}`, modality: "audio", cost: cost.kchar(300) }));

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "配音验收" } })).json().id;
  slug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type: "character", name: "尼摩" } })).json().slug;
  shotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "舰桥" } })).json().id;
  const beats = [{ id: "beat_v1", description: "@尼摩 转身", durationMs: 4000, dialogue: [
    { id: "line_t1", speaker: "@尼摩", text: "欢迎登上鹦鹉螺号。" },
    { id: "line_t2", speaker: "旁白", text: "海水在舷窗外缓缓流动。" },
  ] }];
  const save = await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats } });
  expect(save.statusCode).toBe(200);
  // 试玩数据要一条剧情流:开始 → 以本镜结局
  const graph = { nodes: [{ id: "n_start", kind: "start" }, { id: "n_end", kind: "ending", shot: shotId }], edges: [{ from: "n_start", to: "n_end" }] };
  const g = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: creator, payload: { graph, baseVersion: 0 } }));
  expect(g.statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

const voices = (lines: Array<{ beatId: string; lineId: string }>) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/voices`, headers: creator, payload: { lines } });
const both = [{ beatId: "beat_v1", lineId: "line_t1" }, { beatId: "beat_v1", lineId: "line_t2" }];

describe("对白配音 e2e(ADR-058)", () => {
  it("没设音色 → 整批 400 并逐句说明,一条资产都不写", async () => {
    const res = await voices(both);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("「尼摩」还没设音色");
    expect(res.json().message).toContain("旁白音色");
    expect(await db.select().from(cAssets).where(eq(cAssets.projectId, projectId))).toHaveLength(0);
  });

  it("音色格式校验;旧的描述文字不算音色", async () => {
    const bad = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/codex/${slug}`, headers: creator, payload: { voice: "低沉的男声" } }));
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/codex/${slug}`, headers: creator, payload: { voice: "minimax:male-qn-jingying" } }));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().voice).toBe("minimax:male-qn-jingying");
    const project = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: creator });
    const narrator = await app.inject({ method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator,
      payload: { baseRevision: project.json().revision, narratorVoice: "minimax:Chinese (Mandarin)_Male_Announcer" } });
    expect(narrator.statusCode).toBe(200);
    expect(narrator.json().narratorVoice).toBe("minimax:Chinese (Mandarin)_Male_Announcer");
  });

  it("逐句受理:每句一个音频任务,带台词原文与音色;不存在的句子 400", async () => {
    const res = await voices(both);
    expect(res.statusCode).toBe(201);
    const accepted = res.json().accepted as Array<{ beatId: string; lineId: string; text: string; assetId: string }>;
    expect(accepted.map((a) => a.text)).toEqual(["欢迎登上鹦鹉螺号。", "海水在舷窗外缓缓流动。"]);
    const rows = await Promise.all(accepted.map(async (a) => (await db.select().from(cAssets).where(eq(cAssets.id, a.assetId)))[0]!));
    expect(rows.every((r) => r.kind === "audio")).toBe(true);
    expect(rows[0]!.provenance).toMatchObject({ skill: "tts.dialogue", voice: "minimax:male-qn-jingying", speaker: "尼摩", shotId, beatId: "beat_v1", lineId: "line_t1" });
    expect(rows[1]!.provenance).toMatchObject({ voice: "minimax:Chinese (Mandarin)_Male_Announcer", lineId: "line_t2" });
    expect(accepted.map((a) => a.lineId)).toEqual(["line_t1", "line_t2"]);

    const missing = await voices([{ beatId: "beat_v1", lineId: "line_nope" }]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toContain("line_nope");
  });

  it("小秘书发起(进程内,ADR-089):计划逐句给溯源或原因;带来源运行 id 受理的任务来源记 assistant、记在那一轮名下", async () => {
    const { AssetsService } = await import("../src/modules/assets/assets.service");
    const service = app.get(AssetsService);
    const [owner] = await db.select({ ownerId: cProjects.ownerId }).from(cProjects).where(eq(cProjects.id, projectId));
    const user = { id: owner!.ownerId, username: "x", roles: ["creator"] } as never;
    const plans = await service.planVoices(user, projectId, shotId, [...both, { beatId: "beat_v1", lineId: "line_nope" }]);
    expect(plans.map((p) => [p.lineId, p.label, !!p.provenance, p.problem ?? null])).toEqual([
      ["line_t1", "第 1 拍第 1 句", true, null],
      ["line_t2", "第 1 拍第 2 句", true, null],
      ["line_nope", "第 1 拍的台词 line_nope", false, expect.stringContaining("不存在")],
    ]);
    const runId = randomUUID();
    const res = await service.generateVoices(user, projectId, shotId, [both[0]!], { originRunId: runId });
    const [asset] = await db.select().from(cAssets).where(eq(cAssets.id, res.accepted[0]!.assetId));
    expect(asset!.provenance).toMatchObject({ originRunId: runId, lineId: "line_t1" });
    const ledger = Array.from(await db.execute(sql`select origin, origin_ref from c_ai_ledger l
      join c_generation_executions e on e.id = l.call_id where e.asset_id = ${asset!.id}::uuid`)) as Array<{ origin: string; origin_ref: string }>;
    expect(ledger).toEqual([{ origin: "assistant", origin_ref: runId }]);
  });

  it("按台词 id 认句子:前面插了一句,配的还是原来那句(ADR-080)", async () => {
    const insert = await app.inject({
      method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/ops`, headers: creator,
      payload: { batchId: randomUUID(), ops: [{ op: "insert", list: { kind: "lines", beat: "beat_v1" }, item: { id: "line_t0", speaker: "旁白", text: "潜艇缓缓下沉。" }, after: null }] },
    });
    expect(insert.statusCode).toBe(200);
    expect(insert.json().outcomes).toEqual([{ status: "applied" }]);
    const res = await voices([{ beatId: "beat_v1", lineId: "line_t2" }]);
    expect(res.statusCode).toBe(201);
    expect(res.json().accepted).toEqual([expect.objectContaining({ lineId: "line_t2", text: "海水在舷窗外缓缓流动。" })]);
  });

  it("配音挂到对白行后进入试玩数据;台词改过的行不播", async () => {
    const [first] = (await voices([{ beatId: "beat_v1", lineId: "line_t1" }])).json().accepted;
    // 模拟 agent 完成并采纳
    const key = `${projectId}/tmp/${first.assetId}.mp3`;
    await storage.put(key, new Uint8Array([0xff, 0xfb, 0x90, 0x64]));
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, first.assetId));
    await db.update(cAssets).set({ status: "ready", storageKey: key, provenance: { ...(row!.provenance as object), durationMs: 1800 } }).where(eq(cAssets.id, first.assetId));
    const adopt = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${first.assetId}/adopt`, headers: creator });
    expect(adopt.statusCode).toBe(200);

    const voice = { asset: { assetId: first.assetId }, text: "欢迎登上鹦鹉螺号。" };
    const beatsWith = (text: string) => [{ id: "beat_v1", description: "@尼摩 转身", durationMs: 4000, dialogue: [
      { id: "line_t3", speaker: "@尼摩", text, voice },
      { id: "line_t4", speaker: "旁白", text: "海水在舷窗外缓缓流动。" },
    ] }];
    const patch = async (text: string) =>
      saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats: beatsWith(text) } });
    const playBeat = async () => {
      const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
      expect(res.statusCode).toBe(200);
      return Object.values(res.json().shots as Record<string, { beats: Array<{ voices?: unknown }> }>).flatMap((s) => s.beats)[0]!;
    };

    const saved = await patch("欢迎登上鹦鹉螺号。");
    expect(saved.statusCode).toBe(200);
    const beat = await playBeat();
    expect(beat.voices).toEqual([{ url: expect.stringContaining(first.assetId), ms: 1800 }, null]);

    // 发布:配音文件进作品文件清单(导出 App 据此打包),改编快照保留时长
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: creator, payload: {} }));
    expect(pub.statusCode).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId));
    expect((version!.fileManifest as Array<{ storageKey: string }>).some((f) => f.storageKey.includes(first.assetId))).toBe(true);
    const snap = version!.sourceSnapshot as { assets: Array<{ id: string; provenance: unknown }> };
    expect(snap.assets.find((a) => a.id === first.assetId)?.provenance).toEqual({ durationMs: 1800 });

    expect((await patch("欢迎来到鹦鹉螺号。")).statusCode).toBe(200);
    expect((await playBeat()).voices).toBeUndefined();
  });

  it("试听:同一条路由,固定台词", async () => {
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/voice-preview`, headers: creator, payload: { voice: "minimax:female-shaonv" } });
    expect(res.statusCode).toBe(201);
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, res.json().id));
    expect(row!.provenance).toMatchObject({ skill: "tts.dialogue", voice: "minimax:female-shaonv", purpose: "preview" });
    const bad = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/voice-preview`, headers: creator, payload: { voice: "女声" } });
    expect(bad.statusCode).toBe(400);
  });
});

describe("回响配音(ADR-063 C7)", () => {
  const patchEchoes = async (echoes: unknown, opts?: { strict?: boolean }) =>
    saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { echoes } }, opts);
  const echoVoices = (echoes: number[]) =>
    app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/echo-voices`, headers: creator, payload: { echoes } });
  const playEchoes = async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
    expect(res.statusCode).toBe(200);
    return (res.json().shots as Record<string, { echoes?: unknown }>)[shotId]!.echoes;
  };

  it("说话人不是人物、@ 找不到:能存,试玩时拦下;四条以上形状不对被拒;null 清除", async () => {
    const hall = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type: "scene", name: "舰桥厅" } })).json().slug;
    // 内容没写完整不拦保存(第 2B 期起只走操作),试玩和发布时统一检查
    const cases: Array<[unknown, string]> = [
      [[{ speaker: hall, text: "……" }], "回响只能由人物来说"],
      [[{ speaker: "ent_missing", text: "……" }], '回响的说话人 "ent_missing" 不在设定集中'],
      [[{ speaker: slug, text: "我在 @无名 那里" }], "无名"],
    ];
    for (const [echoes, message] of cases) {
      expect((await patchEchoes(echoes)).statusCode).toBe(200);
      const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
      expect(play.statusCode).toBe(400);
      expect(play.json().message).toContain(message);
    }
    const four = Array.from({ length: 4 }, () => ({ speaker: slug, text: "嗯" }));
    expect(opsProblems(await patchEchoes(four, { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "shape" })]);
    expect((await patchEchoes([{ speaker: slug, text: "我会记得你。" }])).statusCode).toBe(200);
    expect(await playEchoes()).toEqual([{ speaker: slug, text: "我会记得你。" }]);
    expect((await patchEchoes(null)).statusCode).toBe(200);
    const [row] = await db.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId)));
    expect((row!.doc as { echoes?: unknown }).echoes).toBeUndefined();
  });

  it("逐条受理(同对白配音的路由与音色);配音挂上后进试玩数据与发布清单;台词改过就不播", async () => {
    expect((await patchEchoes([{ speaker: slug, text: "我会记得你。" }])).statusCode).toBe(200);
    expect((await echoVoices([1])).statusCode).toBe(400);
    const res = await echoVoices([0]);
    expect(res.statusCode, res.body).toBe(201);
    const [accepted] = res.json().accepted as Array<{ echo: number; text: string; assetId: string }>;
    expect(accepted).toMatchObject({ echo: 0, text: "我会记得你。" });
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, accepted!.assetId));
    expect(row!.kind).toBe("audio");
    expect(row!.provenance).toMatchObject({ skill: "tts.dialogue", voice: "minimax:male-qn-jingying", speaker: "尼摩", shotId, echo: 0 });

    // 模拟 agent 完成并采纳
    const key = `${projectId}/tmp/${accepted!.assetId}.mp3`;
    await storage.put(key, new Uint8Array([0xff, 0xfb, 0x90, 0x64]));
    await db.update(cAssets).set({ status: "ready", storageKey: key, provenance: { ...(row!.provenance as object), durationMs: 2100 } }).where(eq(cAssets.id, accepted!.assetId));
    expect((await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${accepted!.assetId}/adopt`, headers: creator })).statusCode).toBe(200);

    const voice = { asset: { assetId: accepted!.assetId }, text: "我会记得你。" };
    expect((await patchEchoes([{ speaker: slug, text: "我会记得你。", voice }])).statusCode).toBe(200);
    expect(await playEchoes()).toEqual([{ speaker: slug, text: "我会记得你。", voice: { url: expect.stringContaining(accepted!.assetId), ms: 2100 } }]);

    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: creator, payload: {} }));
    expect(pub.statusCode).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    expect((version!.fileManifest as Array<{ storageKey: string }>).some((f) => f.storageKey.includes(accepted!.assetId))).toBe(true);
    expect((version!.bundle as { shots: Record<string, { echoes?: Array<{ voice?: unknown }> }> }).shots[shotId]!.echoes![0]!.voice).toBeTruthy();

    expect((await patchEchoes([{ speaker: slug, text: "我会一直记得你。", voice }])).statusCode).toBe(200);
    expect(await playEchoes()).toEqual([{ speaker: slug, text: "我会一直记得你。" }]);
  });
});

describe("章节结算评语配音 e2e(ADR-064 E3)", () => {
  const recapVoices = (chapterId: string, quotes: number[]) =>
    app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/chapters/${chapterId}/recap-voices`, headers: creator, payload: { quotes } });
  const patchChapters = async (chapters: unknown) =>
    app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { chapters } }));

  it("按已保存的章节逐条受理(同回响的路由与音色);章节或评语不存在、说话人没音色整批拒绝", async () => {
    const mute = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type: "character", name: "康塞尔" } })).json().slug;
    const saved = await patchChapters([
      { id: "ch_bridge", title: "舰桥", recap: { event: "登上了鹦鹉螺号", quotes: [{ speaker: slug, text: "欢迎你。" }, { speaker: mute, text: "先生,我们走吧。" }] } },
    ]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await recapVoices("ch_none", [0])).statusCode).toBe(404);
    expect((await recapVoices("ch_bridge", [2])).statusCode).toBe(400);
    const muted = await recapVoices("ch_bridge", [0, 1]);
    expect(muted.statusCode).toBe(400);
    expect(muted.json().message).toContain("「康塞尔」还没设音色");
    expect((await recapVoices("ch_bridge", [0, 0])).statusCode).toBe(400);

    const res = await recapVoices("ch_bridge", [0]);
    expect(res.statusCode, res.body).toBe(201);
    const [accepted] = res.json().accepted as Array<{ quote: number; text: string; assetId: string }>;
    expect(accepted).toMatchObject({ quote: 0, text: "欢迎你。" });
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, accepted!.assetId));
    expect(row!.kind).toBe("audio");
    expect(row!.provenance).toMatchObject({ skill: "tts.dialogue", voice: "minimax:male-qn-jingying", speaker: "尼摩", chapter: "ch_bridge", quote: 0 });

    const key = `${projectId}/tmp/${accepted!.assetId}.mp3`;
    await storage.put(key, new Uint8Array([0xff, 0xfb, 0x90, 0x64]));
    await db.update(cAssets).set({ status: "ready", storageKey: key, provenance: { ...(row!.provenance as object), durationMs: 1500 } }).where(eq(cAssets.id, accepted!.assetId));
    expect((await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${accepted!.assetId}/adopt`, headers: creator })).statusCode).toBe(200);
    const voiced = await patchChapters([
      { id: "ch_bridge", title: "舰桥", recap: { event: "登上了鹦鹉螺号", quotes: [{ speaker: slug, text: "欢迎你。", voice: { asset: { assetId: accepted!.assetId }, text: "欢迎你。" } }] } },
    ]);
    expect(voiced.statusCode, voiced.body).toBe(200);
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
    const quotes = (play.json().chapters as Array<{ recap?: { quotes: Array<{ voice?: { url: string } }> } }>)[0]!.recap!.quotes;
    expect(quotes[0]!.voice!.url).toContain(accepted!.assetId);
    expect((await patchChapters(null)).statusCode).toBe(200);
  });
});
