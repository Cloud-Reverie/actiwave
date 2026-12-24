import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cProjectVersions } from "@actiwave/db";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { cost, createChannel, createModel, setSkillModels } from "./ai-fixtures";

/**
 * 剧情线画卷背景(ADR-063 C9):设背景(须是本作已采纳、已就绪的图片)、创作端列表与试玩数据带地址、
 * 发布进源快照、素材库删不掉正在用的图、生成按作品画风与本线概要拼提示词建任务。不跑生成。
 * 章节画卷背景的生成(ADR-064 E7)同一条路由,提示词按本章各幕拼。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let userId: string;
let projectId: string;
let wide: string;
let tall: string;
let shotId: string;

const api = (suffix: string) => `/api/creator/projects/${projectId}${suffix}`;
const patchLine = (payload: unknown, slug = "main") => app.inject({ method: "PATCH", url: api(`/storylines/${slug}`), headers: creator, payload });
const playLine = async () => (await app.inject({ method: "GET", url: api("/playdata"), headers: creator })).json().storylines[0];

async function upload(name: string): Promise<string> {
  const boundary = "--backdrop-upload";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await app.inject({ method: "POST", url: api("/assets/upload"), headers: { ...creator, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().files[0].assetId;
}

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`backdrop_${role}`), password: "password123" } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = headers;
    else {
      creator = headers;
      userId = r.json().user.id;
    }
  }
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  await setSkillModels(app, admin, "storyline.backdrop", await createModel(app, admin, { channelId: mock, upstream: `image-${randomUUID()}`, modality: "image", cost: cost.image(200) }));

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "上元灯楼", synopsis: "一封没有署名的信" } })).json().id;
  expect((await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { stylePrompt: "唐代青绿山水,夜色" } }))).statusCode).toBe(200);
  await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "scene", name: "宫门" } });
  const shot = (shotId = (await app.inject({ method: "POST", url: api("/shots"), headers: creator, payload: { title: "宫门夜叩" } })).json().id);
  const beats = [{ id: "beat_a", description: "@宫门 前灯火通明", durationMs: 3000 }];
  expect((await saveShot(app, { url: api(`/shots/${shot}`), headers: creator, payload: { beats, summary: "宫门外收到腰牌" } })).statusCode).toBe(200);
  const graph = { nodes: [{ id: "n_start", kind: "start" }, { id: "n_end", kind: "ending", shot }], edges: [{ from: "n_start", to: "n_end" }] };
  expect((await app.inject(await freshEditRequest(app, { method: "PUT", url: api("/graph?storyline=main"), headers: creator, payload: { graph, baseVersion: 0 } }))).statusCode).toBe(200);
  wide = await upload("wide.png");
  tall = await upload("tall.png");
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("剧情线画卷背景 e2e(ADR-063 C9)", () => {
  it("设横竖两张:修改接口、创作端列表、试玩数据都带上地址", async () => {
    const saved = await patchLine({ backdrop: { landscape: { assetId: wide }, portrait: { assetId: tall } } });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().backdrop).toEqual({ landscape: { assetId: wide, url: expect.any(String) }, portrait: { assetId: tall, url: expect.any(String) } });
    const list = await app.inject({ method: "GET", url: api("/storylines"), headers: creator });
    expect(list.json().storylines[0].backdrop.landscape).toEqual({ assetId: wide, url: expect.any(String) });
    expect((await playLine()).backdrop).toEqual({ landscape: expect.any(String), portrait: expect.any(String) });
  });

  it("不是本作已采纳的图片 → 400;只改名不动背景;null 清除;什么都不带 → 400", async () => {
    const [pending] = await db.insert(cAssets).values({ projectId, kind: "image", status: "ready", adopted: false, createdBy: userId, storageKey: "x.png" }).returning();
    const [video] = await db.insert(cAssets).values({ projectId, kind: "video", status: "ready", adopted: true, createdBy: userId, storageKey: "x.mp4" }).returning();
    for (const assetId of [pending!.id, video!.id, randomUUID()]) expect((await patchLine({ backdrop: { landscape: { assetId } } })).statusCode).toBe(400);
    expect((await patchLine({ backdrop: { landscape: { assetId: wide }, portrait: { assetId: pending!.id } } })).statusCode).toBe(400);
    const renamed = await patchLine({ title: "苏绾线" });
    expect(renamed.json()).toMatchObject({ title: "苏绾线", backdrop: { landscape: { assetId: wide } } });
    expect((await patchLine({ backdrop: null })).json().backdrop).toBeNull();
    expect(await playLine()).not.toHaveProperty("backdrop");
    expect((await patchLine({})).statusCode).toBe(400);
    expect((await patchLine({ title: "x" }, "nope")).statusCode).toBe(404);
  });

  it("发布:源快照带背景,背景资产进源快照文件;素材库删不掉正在用作背景的图", async () => {
    expect((await patchLine({ backdrop: { landscape: { assetId: wide } } })).statusCode).toBe(200);
    const del = await app.inject({ method: "DELETE", url: api(`/assets/${wide}`), headers: creator });
    expect(del.statusCode).toBe(409);
    expect(del.json().message).toContain("画卷背景");
    const pub = await app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });
    expect(pub.statusCode, pub.body).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    expect(version!.sourceSnapshot!.storylines[0]!.backdrop).toEqual({ landscape: { assetId: wide } });
    expect(version!.sourceSnapshot!.files.some((f) => f.assetId === wide)).toBe(true);
    expect((version!.bundle as { storylines: Array<{ backdrop?: { landscape: string } }> }).storylines[0]!.backdrop?.landscape).toEqual(expect.any(String));
  });

  it("生成:按作品画风、本线经过与地点拼提示词,建横版或竖版图片任务", async () => {
    const res = await app.inject({ method: "POST", url: api("/storylines/main/backdrop"), headers: creator, payload: { orientation: "landscape", note: "雪夜" } });
    expect(res.statusCode, res.body).toBe(201);
    const { assetId, prompt } = res.json();
    expect(prompt).toContain("2048×576");
    expect(prompt).toContain("画风:唐代青绿山水,夜色");
    expect(prompt).toContain("宫门外收到腰牌");
    expect(prompt).toContain("主要地点:宫门");
    expect(prompt).toContain("作者补充:雪夜");
    const [row] = await db.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)));
    expect(row).toMatchObject({ kind: "image", status: "pending", provenance: { skill: "storyline.backdrop", width: 2048, height: 576, storyline: "main", orientation: "landscape" } });
    const portrait = await app.inject({ method: "POST", url: api("/storylines/main/backdrop"), headers: creator, payload: { orientation: "portrait" } });
    const [p] = await db.select().from(cAssets).where(eq(cAssets.id, portrait.json().assetId));
    expect(p!.provenance).toMatchObject({ width: 576, height: 2048 });
    expect((await app.inject({ method: "POST", url: api("/storylines/nope/backdrop"), headers: creator, payload: { orientation: "landscape" } })).statusCode).toBe(404);
  });

  it("章节画卷背景(ADR-064 E7):按本章题记、各幕与地点拼提示词建任务,记章节与章名;章节没保存 → 404", async () => {
    const patch = await app.inject(
      await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { chapters: [{ id: "ch_gate", title: "宫门", epigraph: "夜叩宫门。" }] } }),
    );
    expect(patch.statusCode, patch.body).toBe(200);
    const assign = await saveShot(app, { url: api(`/shots/${shotId}`), headers: creator, payload: { chapter: "ch_gate" } });
    expect(assign.statusCode, assign.body).toBe(200);
    const res = await app.inject({ method: "POST", url: api("/chapters/ch_gate/backdrop"), headers: creator, payload: { orientation: "landscape", note: "雪夜" } });
    expect(res.statusCode, res.body).toBe(201);
    const { assetId, prompt } = res.json();
    expect(prompt).toContain("的第 1 章「宫门」画一幅剧情回廊的背景");
    expect(prompt).toContain("本章题记:夜叩宫门。");
    expect(prompt).toContain("这一章的经过:宫门外收到腰牌");
    expect(prompt).toContain("主要地点:宫门");
    expect(prompt).toContain("作者补充:雪夜");
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, assetId));
    expect(row).toMatchObject({ kind: "image", status: "pending", provenance: { skill: "storyline.backdrop", width: 2048, height: 576, chapter: "ch_gate", chapterTitle: "宫门", orientation: "landscape" } });
    expect((await app.inject({ method: "POST", url: api("/chapters/ch_nope/backdrop"), headers: creator, payload: { orientation: "portrait" } })).statusCode).toBe(404);
  });

  it("选路页的地图(ADR-097):按画风与路线上各章的地点拼提示词,建一张 16:9 图片任务", async () => {
    const save = await app.inject({ method: "PUT", url: api("/graph/route"), headers: creator, payload: { route: { on: true, look: "map", stops: [{ chapter: "ch_gate" }], links: [] }, baseVersion: 0 } });
    expect(save.statusCode, save.body).toBe(200);
    const res = await app.inject({ method: "POST", url: api("/storylines/main/route-map"), headers: creator, payload: { note: "北边是山" } });
    expect(res.statusCode, res.body).toBe(201);
    const { assetId, prompt } = res.json();
    expect(prompt).toContain("16:9 横幅(1536×864)");
    expect(prompt).toContain("画风:唐代青绿山水,夜色");
    expect(prompt).toContain("宫门");
    expect(prompt).toContain("作者补充:北边是山");
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, assetId));
    expect(row).toMatchObject({ kind: "image", status: "pending", provenance: { skill: "storyline.backdrop", width: 1536, height: 864, storyline: "main", purpose: "route-map" } });
    expect((await app.inject({ method: "POST", url: api("/storylines/nope/route-map"), headers: creator, payload: {} })).statusCode).toBe(404);
  });

  it("主题自带的位图地址:没接完的故事也能取;没选主题时为空,不是自己的作品取不到", async () => {
    const art = () => app.inject({ method: "GET", url: api("/theme-art"), headers: creator });
    const none = await art();
    expect([none.statusCode, none.body]).toEqual([200, "null"]);
    expect((await app.inject({ method: "GET", url: api("/theme-art"), headers: admin })).statusCode).toBe(404);
  });
});
