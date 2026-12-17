import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cLocalizations, cProjects, cProjectVersions } from "@actiwave/db";
import { l10nKey } from "@actiwave/dsl";
import { localizeBundle, type PlayBundle } from "@actiwave/runtime-core";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 多语言配音(ADR-074 第 4 期):每种语言的音色表、按句生成译文配音(缺音色整批拒绝)、
 * 生成好后收进作品、草稿试玩与发布带配音层(跟随语言 / 原声)、译文改了不播、剧本文件与改编带上配音。
 * 生成后端为 mock,不跑 agent:用直接改库模拟生成完成。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let projectId: string;
let nemo: string;
let shotId: string;

const api = (suffix: string, id = projectId) => `/api/creator/projects/${id}${suffix}`;
const line = (i: number) => l10nKey.line(shotId, "beat_v1", i);
const getEn = async () => {
  const r = await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as {
    units: Array<{ key: string; who?: string | null; voice?: { assetId: string; status: string; matches: boolean; url: string | null; ms?: number } }>;
    speakers: Array<{ who: string; name: string; sourceVoice: string | null; lines: number }>;
    voices: Record<string, string>;
    unsettled: number;
  };
};
const saveEn = (entries: Array<Record<string, unknown>>) => app.inject({ method: "PUT", url: api("/localizations/en"), headers: creator, payload: { entries } });
const generate = (keys: string[]) => app.inject({ method: "POST", url: api("/localizations/en/voices"), headers: creator, payload: { keys } });
const playdata = async (): Promise<PlayBundle> => (await app.inject({ method: "GET", url: api("/playdata"), headers: creator })).json();
const beatOf = (b: PlayBundle) => b.shots[shotId]!.beats[0]!;

/** 模拟 agent 合成完成:写一个文件,资产转 ready 并记下时长 */
async function finish(assetId: string, ms: number) {
  const key = `${projectId}/tmp/${assetId}.mp3`;
  await storage.put(key, new Uint8Array([0xff, 0xfb, 0x90, 0x64, ms & 0xff]));
  const [row] = await db.select().from(cAssets).where(eq(cAssets.id, assetId));
  await db.update(cAssets).set({ status: "ready", storageKey: key, provenance: { ...(row!.provenance as object), durationMs: ms } }).where(eq(cAssets.id, assetId));
}

async function register(prefix: string, role?: "admin" | "creator"): Promise<Record<string, string>> {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(prefix), password: "password123" } });
  const headers = { authorization: `Bearer ${r.json().accessToken}` };
  if (role) {
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
  } else {
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers });
  }
  return headers;
}

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  admin = await register("tv_admin", "admin");
  creator = await register("tv_creator", "creator");
  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const m = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: `voice-${randomUUID()}`, modality: "audio" } });
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${m.json().id}/pricing`, headers: admin, payload: { pricePromptMilli: 300 } });
  await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "tts.dialogue", modelId: m.json().id } });

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "海底" } })).json().id;
  nemo = (await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "character", name: "尼摩" } })).json().slug;
  expect((await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(`/codex/${nemo}`), headers: creator, payload: { voice: "minimax:male-qn-jingying" } }))).statusCode).toBe(200);
  shotId = (await app.inject({ method: "POST", url: api("/shots"), headers: creator, payload: { title: "舰桥" } })).json().id;
  const beats = [{ id: "beat_v1", description: "@尼摩 转身", durationMs: 4000, dialogue: [
    { id: "line_t1", speaker: "@尼摩", text: "欢迎登上鹦鹉螺号,@尼摩 在此。" },
    { id: "line_t2", speaker: "旁白", text: "海水在舷窗外缓缓流动。" },
    { id: "line_t3", speaker: "路人", text: "让一让!" },
  ] }];
  expect((await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(`/shots/${shotId}`), headers: creator, payload: { beats } }))).statusCode).toBe(200);
  const graph = { nodes: [{ id: "n_start", kind: "start" }, { id: "n_end", kind: "ending", shot: shotId }], edges: [{ from: "n_start", to: "n_end" }] };
  expect((await app.inject(await freshEditRequest(app, { method: "PUT", url: api("/graph?storyline=main"), headers: creator, payload: { graph, baseVersion: 0 } }))).statusCode).toBe(200);
  expect((await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { languages: { source: "zh", targets: [{ lang: "en", live: false }] } } }))).statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("多语言配音 e2e(ADR-074 第 4 期)", () => {
  it("音色表:有台词的人物与旁白各一行,临时说话人不算;音色与人物校验", async () => {
    const view = await getEn();
    expect(view.speakers).toEqual([
      { who: nemo, name: "尼摩", sourceVoice: "minimax:male-qn-jingying", lines: 1 },
      { who: "narrator", name: "旁白", sourceVoice: null, lines: 1 },
    ]);
    expect(view.voices).toEqual({});
    expect(view.units.find((u) => u.key === line(2))!.who).toBeNull();
    expect((await saveEn([{ key: `voice/${nemo}`, value: "低沉的男声" }])).statusCode).toBe(400);
    expect((await saveEn([{ key: "voice/nobody", value: "minimax:English_Trustworth_Man" }])).statusCode).toBe(400);
  });

  it("没译、没选音色、临时说话人:整批 400 并逐句说明,一条资产都不写", async () => {
    const res = await generate([line(0), line(1), line(2)]);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("还没有英文译文");
    expect(await db.select().from(cAssets).where(eq(cAssets.projectId, projectId))).toHaveLength(0);

    expect((await saveEn([
      { key: l10nKey.entity(nemo, "name"), value: "Nemo" },
      { key: line(0), value: "Welcome aboard the Nautilus, @{Nemo} speaking." },
      { key: line(1), value: "Seawater drifts past the porthole." },
      { key: line(2), value: "Make way!" },
    ])).statusCode).toBe(200);
    const again = await generate([line(0), line(2)]);
    expect(again.statusCode).toBe(400);
    expect(again.json().message).toContain("「尼摩」还没选英文音色");
    expect(again.json().message).toContain("「路人」不是设定集里的人物");
  });

  it("按句生成:念当前译文(@ 引用念英文名),配音立刻记在译文上,生成中", async () => {
    expect((await saveEn([
      { key: `voice/${nemo}`, value: "minimax:English_Trustworth_Man" },
      { key: "voice/narrator", value: "minimax:English_expressive_narrator" },
    ])).statusCode).toBe(200);
    expect((await getEn()).voices).toEqual({ [nemo]: "minimax:English_Trustworth_Man", narrator: "minimax:English_expressive_narrator" });

    const res = await generate([line(0), line(1)]);
    expect(res.statusCode, res.body).toBe(200);
    const accepted = res.json().accepted as Array<{ key: string; assetId: string }>;
    expect(accepted.map((a) => a.key)).toEqual([line(0), line(1)]);
    const [a0] = await db.select().from(cAssets).where(eq(cAssets.id, accepted[0]!.assetId));
    expect(a0!.provenance).toMatchObject({ skill: "tts.dialogue", text: "Welcome aboard the Nautilus, Nemo speaking.", voice: "minimax:English_Trustworth_Man", speaker: "尼摩", lang: "en", l10nKey: line(0) });
    const [row] = await db.select().from(cLocalizations).where(and(eq(cLocalizations.projectId, projectId), eq(cLocalizations.key, line(0))));
    expect(row!.voice).toEqual({ asset: { assetId: accepted[0]!.assetId }, text: "Welcome aboard the Nautilus, @{Nemo} speaking." });
    const view = await getEn();
    expect(view.units.find((u) => u.key === line(0))!.voice).toMatchObject({ status: "pending", matches: true, url: null });
    expect(view.unsettled).toBe(0);
  });

  it("生成好后收进作品;跟随语言播英文配音,原声播原文的(这里原文没配),没配的句子不播", async () => {
    const view = await getEn();
    const ids = [line(0), line(1)].map((k) => view.units.find((u) => u.key === k)!.voice!.assetId);
    await finish(ids[0]!, 2100);
    await finish(ids[1]!, 1900);
    expect((await getEn()).unsettled).toBe(2);
    const settle = await app.inject({ method: "POST", url: api("/localizations/en/voices/settle"), headers: creator, payload: {} });
    expect(settle.statusCode, settle.body).toBe(200);
    expect(settle.json()).toEqual({ adopted: 2 });
    const after = await getEn();
    expect(after.unsettled).toBe(0);
    expect(after.units.find((u) => u.key === line(0))!.voice).toMatchObject({ status: "ready", matches: true, ms: 2100, url: expect.stringContaining(ids[0]!) });

    const bundle = await playdata();
    expect(bundle.locales!.en!.voice?.length).toBeGreaterThan(0);
    expect(beatOf(localizeBundle(bundle, "en")).voices).toEqual([
      { url: expect.stringContaining(ids[0]!), ms: 2100 },
      { url: expect.stringContaining(ids[1]!), ms: 1900 },
      null,
    ]);
    const original = localizeBundle(bundle, "en", "original");
    expect(beatOf(original).dialogue[0]!.text).toBe("Welcome aboard the Nautilus, Nemo speaking.");
    expect(beatOf(original).voices).toBeUndefined();
  });

  it("译文改了:配音标对不上,玩家那边不播;改回来又能播", async () => {
    expect((await saveEn([{ key: line(1), value: "The sea drifts past the porthole." }])).statusCode).toBe(200);
    const view = await getEn();
    expect(view.units.find((u) => u.key === line(1))!.voice).toMatchObject({ status: "ready", matches: false });
    expect(beatOf(localizeBundle(await playdata(), "en")).voices?.[1]).toBeNull();
    expect((await saveEn([{ key: line(1), value: "Seawater drifts past the porthole." }])).statusCode).toBe(200);
    expect(beatOf(localizeBundle(await playdata(), "en")).voices?.[1]).not.toBeNull();
  });

  it("剧本文件带音色表与配音;发布把英文配音收进文件清单与源快照;改编换成复制出的资产与新 id", async () => {
    const script = (await app.inject({ method: "GET", url: api("/script"), headers: creator })).json() as { localizations: Array<{ key: string; kind: string; voice?: unknown }> };
    expect(script.localizations.find((l) => l.key === `voice/${nemo}`)).toMatchObject({ kind: "voice" });
    expect(script.localizations.find((l) => l.key === line(0))!.voice).toMatchObject({ text: "Welcome aboard the Nautilus, @{Nemo} speaking." });

    const view = await getEn();
    const voiceId = view.units.find((u) => u.key === line(0))!.voice!.assetId;
    // 开放的语言要译完才能发布:剩下的(标题、旁白……)补上
    const rest = (view.units as Array<{ key: string; source: string; value: string | null }>).filter((u) => !u.value);
    expect((await saveEn(rest.map((u) => ({ key: u.key, value: `EN:${u.source.replace(/@([^\s@,，。]+)/g, (_m, t: string) => `@{${t}}`)}` })))).statusCode).toBe(200);
    expect((await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { visibility: "public", languages: { source: "zh", targets: [{ lang: "en", live: true }] } } }))).statusCode).toBe(200);
    const pub = await app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });
    expect(pub.statusCode, pub.body).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    expect((version!.fileManifest as Array<{ storageKey: string }>).some((f) => f.storageKey.includes(voiceId))).toBe(true);
    const snap = version!.sourceSnapshot as { assets: Array<{ id: string }>; localizations: Array<{ key: string; kind: string; voice?: unknown }> };
    expect(snap.assets.some((a) => a.id === voiceId)).toBe(true);
    expect(snap.localizations.find((l) => l.key === line(0))!.voice).toEqual({ asset: { assetId: voiceId }, text: "Welcome aboard the Nautilus, @{Nemo} speaking." });
    expect(snap.localizations.some((l) => l.kind === "voice")).toBe(true);

    await db.update(cProjects).set({ allowRemix: true }).where(eq(cProjects.id, projectId));
    const other = await register("tv_remix");
    const remix = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/works/${projectId}/remix`, headers: other, payload: {} }));
    expect(remix.statusCode, remix.body).toBe(201);
    const copyId = remix.json().projectId as string;
    const rows = await db.select().from(cLocalizations).where(eq(cLocalizations.projectId, copyId));
    const voiceRows = rows.filter((r) => r.kind === "voice");
    expect(voiceRows.length).toBe(2);
    expect(voiceRows.some((r) => r.key.includes(nemo))).toBe(false);
    const voiced = rows.find((r) => (r.voice as { asset?: { assetId?: string } } | null)?.asset?.assetId);
    expect((voiced!.voice as { asset: { assetId: string } }).asset.assetId).not.toBe(voiceId);
    const play = (await app.inject({ method: "GET", url: `/api/creator/projects/${copyId}/playdata`, headers: other })).json() as PlayBundle;
    const en = localizeBundle(play, "en");
    const beat = Object.values(en.shots)[0]!.beats[0]!;
    expect(beat.voices?.[0]).toMatchObject({ ms: 2100 });
  });
});
