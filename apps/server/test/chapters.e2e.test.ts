import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cProjectVersions, cProjects, cShots } from "@actiwave/db";
import type { PlayBundle } from "@actiwave/runtime-core";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot, opsProblems } from "./helpers";

/**
 * 章节(ADR-064 E1):整体写入与校验、分镜归章、删章清空、草稿试玩不拦而发布拦未分章、
 * 发布包与源快照带章节、素材库删不掉章节在用的图、剧本往返、改编重映射。不跑生成。
 * 卷首图与画卷背景(E7):试玩数据与发布包带地址、源快照带资产、改编换成新作品的资产、素材库删不掉。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let app: NestFastifyApplication;
let creator: Record<string, string>;
let projectId: string;
let su: string; // 人物 苏绾
let gate: string; // 场景 宫门
let shots: string[]; // 开场 → 夜宴 → 结局
let cover: string;
let wide: string; // 第二章画卷背景横版
let tall: string; // 第二章画卷背景竖版
let voice: string;

const api = (suffix: string, id = projectId) => `/api/creator/projects/${id}${suffix}`;
const patchProject = async (payload: Record<string, unknown>) => app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload }));
const patchShot = async (shot: string, payload: Record<string, unknown>, opts?: { strict?: boolean }) =>
  saveShot(app, { url: api(`/shots/${shot}`), headers: creator, payload }, opts);
const playdata = async (): Promise<PlayBundle> => (await app.inject({ method: "GET", url: api("/playdata"), headers: creator })).json();
const publish = () => app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });

/** 两章:一章「灯起」(开场),二章「夜宴」(夜宴、结局),二章写了结算 */
const twoChapters = () => [
  { id: "ch_lamp", title: "灯起", epigraph: "上元夜,长安不眠。", cover: { assetId: cover } },
  {
    id: "ch_feast",
    title: "夜宴",
    backdrop: { landscape: { assetId: wide }, portrait: { assetId: tall } },
    recap: {
      event: "你在夜宴上认出了写信的人",
      quotes: [
        { speaker: su, text: "你终究还是来了。", condition: { var: "trust", op: "gte" as const, value: 1 }, voice: { asset: { assetId: voice }, text: "你终究还是来了。" } },
        { speaker: su, text: "灯会散的。" },
      ],
    },
  },
];

const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64)]);

async function upload(name: string, type = "image/png", data = PNG): Promise<string> {
  const boundary = "--chapter-upload";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await app.inject({ method: "POST", url: api("/assets/upload"), headers: { ...creator, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().files[0].assetId;
}

async function register(prefix: string): Promise<{ headers: Record<string, string>; id: string }> {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(prefix), password: "password123" } });
  const headers = { authorization: `Bearer ${r.json().accessToken}` };
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers });
  return { headers, id: r.json().user.id };
}

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const me = await register("chapters");
  creator = me.headers;
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "上元灯楼" } })).json().id;
  expect((await patchProject({ variables: [{ key: "trust", type: "number", initial: 0 }], visibility: "public" })).statusCode).toBe(200);
  su = (await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "character", name: "苏绾", profile: "写信的人" } })).json().slug;
  gate = (await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "scene", name: "宫门" } })).json().slug;
  shots = [];
  for (const title of ["开场", "夜宴", "灯散"]) {
    const id = (await app.inject({ method: "POST", url: api("/shots"), headers: creator, payload: { title } })).json().id;
    expect((await patchShot(id, { beats: [{ id: `beat_${shots.length}`, description: `@宫门 ${title}`, durationMs: 2000 }] })).statusCode).toBe(200);
    shots.push(id);
  }
  const graph = {
    nodes: [
      { id: "n_start", kind: "start" },
      { id: "n_open", kind: "shot", shot: shots[0] },
      { id: "n_feast", kind: "shot", shot: shots[1] },
      { id: "n_end", kind: "ending", shot: shots[2] },
    ],
    edges: [
      { from: "n_start", to: "n_open" },
      { from: "n_open", to: "n_feast" },
      { from: "n_feast", to: "n_end" },
    ],
  };
  expect((await app.inject(await freshEditRequest(app, { method: "PUT", url: api("/graph?storyline=main"), headers: creator, payload: { graph, baseVersion: 0 } }))).statusCode).toBe(200);
  cover = await upload("cover.png");
  wide = await upload("wide.png");
  tall = await upload("tall.png");
  // 评语配音:上传一段音频当作已采纳的配音,时长写进来源信息(生成的配音也这样记)
  voice = await upload("voice.mp3", "audio/mpeg", MP3);
  await db.update(cAssets).set({ provenance: { durationMs: 1200 } }).where(eq(cAssets.id, voice));
  void gate;
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("章节 e2e(ADR-064 E1)", () => {
  it("没有章节的作品:详情 chapters 为 null,试玩数据不带章节,分镜不带 chapter", async () => {
    const detail = await app.inject({ method: "GET", url: api(""), headers: creator });
    expect(detail.json().chapters).toBeNull();
    const bundle = await playdata();
    expect(bundle).not.toHaveProperty("chapters");
    for (const s of Object.values(bundle.shots)) expect(s).not.toHaveProperty("chapter");
  });

  it("整体写入:合法章节 200 并回显;评语说话人不是人物、条件变量未声明、图片不属于本作、id 重复 → 400", async () => {
    const ok = await patchProject({ chapters: twoChapters() });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().chapters).toEqual(twoChapters());
    const bad = (mutate: (c: ReturnType<typeof twoChapters>) => void) => {
      const c = twoChapters();
      mutate(c);
      return patchProject({ chapters: c });
    };
    const scene = await bad((c) => (c[1]!.recap!.quotes[1]!.speaker = gate));
    expect(scene.statusCode).toBe(400);
    expect(scene.json().message).toContain("评语只能由人物来说");
    const unknownVar = await bad((c) => (c[1]!.recap!.quotes[0]!.condition = { var: "nope", op: "gte", value: 1 }));
    expect(unknownVar.statusCode).toBe(400);
    expect(unknownVar.json().message).toContain("未声明的变量");
    const foreign = await bad((c) => (c[0]!.cover = { assetId: randomUUID() }));
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().message).toContain("卷首图或画卷背景");
    const badVoice = await bad((c) => (c[1]!.recap!.quotes[0]!.voice = { asset: { assetId: cover }, text: "你终究还是来了。" }));
    expect(badVoice.statusCode).toBe(400);
    expect(badVoice.json().message).toContain("评语配音");
    expect((await bad((c) => (c[1]!.id = "ch_lamp"))).statusCode).toBe(400);
    const many = Array.from({ length: 31 }, (_, i) => ({ id: `ch_${i + 10}`, title: `第${i}章` }));
    expect((await patchProject({ chapters: many })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: api(""), headers: creator })).json().chapters).toEqual(twoChapters());
  });

  it("分镜归章:指向不存在的章 → 这个操作被拒;null 设为未分章", async () => {
    const wrong = await patchShot(shots[0]!, { chapter: "ch_nope" }, { strict: false });
    expect(wrong.statusCode).toBe(200);
    expect(opsProblems(wrong)).toEqual([expect.objectContaining({ status: "rejected", rule: "chapter-missing", message: expect.stringContaining("ch_nope") })]);
    expect((await patchShot(shots[0]!, { chapter: "ch_lamp" })).statusCode).toBe(200);
    expect((await patchShot(shots[1]!, { chapter: "ch_feast" })).statusCode).toBe(200);
    const detail = await app.inject({ method: "GET", url: api(`/shots/${shots[0]}`), headers: creator });
    expect(detail.json().shot.chapter).toBe("ch_lamp");
    expect((await patchShot(shots[0]!, { chapter: null })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: api(`/shots/${shots[0]}`), headers: creator })).json().shot).not.toHaveProperty("chapter");
    const back = await patchShot(shots[0]!, { chapter: "ch_lamp" });
    expect(back.json().shot).toMatchObject({ chapter: "ch_lamp" });
    // 分支图接口的分镜表带所属章节(E2 画布着色用),未分章的不带
    const graph = (await app.inject({ method: "GET", url: api("/graph?storyline=main"), headers: creator })).json();
    const byId = new Map(graph.shots.map((s: { id: string; chapter?: string }) => [s.id, s]));
    expect(byId.get(shots[0])).toMatchObject({ chapter: "ch_lamp" });
    expect(byId.get(shots[2])).not.toHaveProperty("chapter");
  });

  it("草稿试玩不拦未分章;发布拦未分章,归章后放行;发布包与源快照带章节", async () => {
    const draft = await playdata();
    expect(draft.chapters?.map((c) => c.id)).toEqual(["ch_lamp", "ch_feast"]);
    expect(draft.chapters![0]).toEqual({ id: "ch_lamp", title: "灯起", epigraph: "上元夜,长安不眠。", coverUrl: expect.any(String) });
    expect(draft.chapters![1]!.backdrop).toEqual({ landscape: expect.stringMatching(/^\/api\/files\//), portrait: expect.stringMatching(/^\/api\/files\//) });
    expect(draft.chapters![1]!.recap).toEqual({
      event: "你在夜宴上认出了写信的人",
      quotes: [
        { speaker: su, text: "你终究还是来了。", condition: { var: "trust", op: "gte", value: 1 }, voice: { url: expect.any(String), ms: 1200 } },
        { speaker: su, text: "灯会散的。" },
      ],
    });
    expect(draft.shots[shots[0]!]!.chapter).toBe("ch_lamp");
    expect(draft.shots[shots[2]!]).not.toHaveProperty("chapter");

    const blocked = await publish();
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().message).toContain("还没有分章");

    expect((await patchShot(shots[2]!, { chapter: "ch_feast", ending: { recap: false } })).statusCode).toBe(200);
    const pub = await publish();
    expect(pub.statusCode, pub.body).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    expect(version!.sourceSnapshot!.project.chapters).toEqual(twoChapters());
    for (const id of [cover, wide, tall]) expect(version!.sourceSnapshot!.files.some((f) => f.assetId === id)).toBe(true);
    const bundle = version!.bundle as PlayBundle;
    expect(bundle.chapters?.map((c) => c.title)).toEqual(["灯起", "夜宴"]);
    expect(bundle.chapters![1]!.backdrop).toEqual({ landscape: expect.any(String), portrait: expect.any(String) });
    expect(bundle.shots[shots[2]!]).toMatchObject({ chapter: "ch_feast", ending: { recap: false } });
  });

  it("配音台词改过:试玩数据不带那句的配音(同回响)", async () => {
    const c = twoChapters();
    c[1]!.recap!.quotes[0]!.text = "你还是来了。";
    expect((await patchProject({ chapters: c })).statusCode).toBe(200);
    expect((await playdata()).chapters![1]!.recap!.quotes[0]).not.toHaveProperty("voice");
    expect((await patchProject({ chapters: twoChapters() })).statusCode).toBe(200);
  });

  it("素材库删不掉章节在用的卷首图与画卷背景(横竖版都算)", async () => {
    const del = await app.inject({ method: "DELETE", url: api(`/assets/${cover}`), headers: creator });
    expect(del.statusCode).toBe(409);
    expect(del.json().message).toContain("章节「灯起」的卷首图");
    for (const id of [wide, tall]) {
      const bd = await app.inject({ method: "DELETE", url: api(`/assets/${id}`), headers: creator });
      expect(bd.statusCode).toBe(409);
      expect(bd.json().message).toContain("章节「夜宴」的画卷背景");
    }
  });

  it("剧本导出带章节(说话人写名称),导入新建后章节与分镜归章都在", async () => {
    const file = (await app.inject({ method: "GET", url: api("/script"), headers: creator })).json();
    expect(file.project.chapters.map((c: { id: string }) => c.id)).toEqual(["ch_lamp", "ch_feast"]);
    expect(file.project.chapters[1].recap.quotes[0].speaker).toBe("苏绾");
    const imported = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: file } });
    expect(imported.statusCode, imported.body).toBe(201);
    const copyId = imported.json().id;
    // 新作品没有资产:卷首图与配音引用去掉并警告
    expect(imported.json().warnings.map((w: { path: string }) => w.path)).toEqual(
      expect.arrayContaining(["project.chapters[0].cover", "project.chapters[1].backdrop.landscape", "project.chapters[1].recap.quotes[0].voice"]),
    );
    const detail = (await app.inject({ method: "GET", url: api("", copyId), headers: creator })).json();
    expect(detail.chapters.map((c: { title: string }) => c.title)).toEqual(["灯起", "夜宴"]);
    expect(detail.chapters[1].recap.quotes[0].speaker).toBe(su);
    const copyShots = await db.select({ doc: cShots.doc }).from(cShots).where(eq(cShots.projectId, copyId));
    expect(copyShots.map((s) => (s.doc as { chapter?: string }).chapter).sort()).toEqual(["ch_feast", "ch_feast", "ch_lamp"]);
  });

  it("改编:章节 id、分镜 chapter、评语说话人与资产都换成新作品的", async () => {
    await db.update(cProjects).set({ allowRemix: true }).where(eq(cProjects.id, projectId));
    const other = await register("remixer");
    const remix = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/works/${projectId}/remix`, headers: other.headers, payload: {} }));
    expect(remix.statusCode, remix.body).toBe(201);
    const copyId = remix.json().projectId;
    const [copy] = await db.select({ chapters: cProjects.chapters }).from(cProjects).where(eq(cProjects.id, copyId));
    const chapters = copy!.chapters as ReturnType<typeof twoChapters>;
    expect(chapters.map((c) => c.title)).toEqual(["灯起", "夜宴"]);
    expect(chapters[0]!.id).not.toBe("ch_lamp");
    expect(chapters[0]!.cover!.assetId).not.toBe(cover);
    expect(chapters[1]!.backdrop!.landscape.assetId).not.toBe(wide);
    expect(chapters[1]!.backdrop!.portrait!.assetId).not.toBe(tall);
    expect(chapters[1]!.recap!.quotes[0]!.speaker).not.toBe(su);
    const ids = new Set(chapters.map((c) => c.id));
    const copyShots = await db.select({ doc: cShots.doc }).from(cShots).where(eq(cShots.projectId, copyId));
    for (const s of copyShots) expect(ids.has((s.doc as { chapter: string }).chapter)).toBe(true);
    const play = (await app.inject({ method: "GET", url: `/api/creator/projects/${copyId}/playdata`, headers: other.headers })).json() as PlayBundle;
    expect(play.chapters![0]!.coverUrl).toEqual(expect.any(String));
    expect(play.chapters![1]!.backdrop).toEqual({ landscape: expect.any(String), portrait: expect.any(String) });
    expect(play.chapters![1]!.recap!.quotes[0]!.voice).toEqual({ url: expect.any(String), ms: 1200 });
  });

  it("删章:归它的分镜同一事务变成未分章(revision 加一);null 去掉全部章节", async () => {
    const before = await db.select({ slug: cShots.slug, revision: cShots.revision }).from(cShots).where(eq(cShots.projectId, projectId));
    expect((await patchProject({ chapters: [twoChapters()[0]!] })).statusCode).toBe(200);
    const after = await db.select({ slug: cShots.slug, doc: cShots.doc, revision: cShots.revision }).from(cShots).where(eq(cShots.projectId, projectId));
    const rev = (slug: string) => before.find((b) => b.slug === slug)!.revision;
    for (const s of after) {
      const chapter = (s.doc as { chapter?: string }).chapter;
      if (s.slug === shots[0]) {
        expect(chapter).toBe("ch_lamp");
        expect(s.revision).toBe(rev(s.slug));
      } else {
        expect(chapter).toBeUndefined();
        expect(s.revision).toBe(rev(s.slug) + 1);
      }
    }
    expect((await patchProject({ chapters: null })).json().chapters).toBeNull();
    const cleared = await db.select({ doc: cShots.doc }).from(cShots).where(eq(cShots.projectId, projectId));
    expect(cleared.every((s) => (s.doc as { chapter?: string }).chapter === undefined)).toBe(true);
    expect(await playdata()).not.toHaveProperty("chapters");
  });
});
