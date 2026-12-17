import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cLocalizations, cProjects, cProjectVersions } from "@actiwave/db";
import { l10nKey } from "@actiwave/dsl";
import { localizeBundle, type PlayBundle } from "@actiwave/runtime-core";
import { workListingIn, type WorksListItem } from "@actiwave/api";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";

/**
 * 作品内容多语言(ADR-074 第 1 期):语言设置、译文读写与校验、草稿试玩与发布带语言叠加层、
 * 发布拦没译完的开放语言、素材语言版本(换地址、收进发布文件清单)、原文改了标出、挪动的台词找回、改编复制译文。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PNG2 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let app: NestFastifyApplication;
let creator: Record<string, string>;
let projectId: string;
let lin: string;
let gate: string;
let s1: string;
let s2: string;
let cover: string;
let coverEn: string;

const api = (suffix: string, id = projectId) => `/api/creator/projects/${id}${suffix}`;
const patchProject = async (payload: Record<string, unknown>) => app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload }));
const patchShot = async (shot: string, payload: Record<string, unknown>) =>
  app.inject(await freshEditRequest(app, { method: "PATCH", url: api(`/shots/${shot}`), headers: creator, payload }));
const playdata = async (): Promise<PlayBundle> => (await app.inject({ method: "GET", url: api("/playdata"), headers: creator })).json();
const publish = () => app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });
const getEn = async () => {
  const r = await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { units: Array<{ key: string; source: string; value: string | null; status: string; issues?: unknown[] }>; media: unknown[]; counts: Record<string, number> };
};
const saveEn = (entries: Array<Record<string, unknown>>) => app.inject({ method: "PUT", url: api("/localizations/en"), headers: creator, payload: { entries } });

async function upload(name: string, data = PNG): Promise<string> {
  const boundary = "--l10n-upload";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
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

/** 全部条目的英文:名字按表,其余在原文前加 EN: 并把 @ 引用写成 @{名字} */
const NAMES: Record<string, string> = { 林照: "Lin Zhao", 宫门: "Palace Gate", 灯市: "Lantern Night" };
const english = (key: string, source: string) =>
  NAMES[source] ?? `EN:${source.replace(/@([^\s@，。]+)/g, (_m, t: string) => `@{${t}}`)}`;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  creator = (await register("l10n")).headers;
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "灯市" } })).json().id;
  expect((await patchProject({ visibility: "public" })).statusCode).toBe(200);
  lin = (await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "character", name: "林照", profile: "少卿" } })).json().slug;
  gate = (await app.inject({ method: "POST", url: api("/codex"), headers: creator, payload: { type: "scene", name: "宫门" } })).json().slug;
  s1 = (await app.inject({ method: "POST", url: api("/shots"), headers: creator, payload: { title: "灯下" } })).json().id;
  s2 = (await app.inject({ method: "POST", url: api("/shots"), headers: creator, payload: { title: "天明" } })).json().id;
  expect(
    (await patchShot(s1, {
      beats: [
        { id: "beat_a", description: "@宫门 外，@林照 等在灯下", durationMs: 2000 },
        { id: "beat_b", description: "对话", durationMs: 2000, dialogue: [{ id: "line_t1", speaker: "林照", text: "你来了。" }, { id: "line_t2", speaker: "路人", text: "让一让！" }] },
      ],
    })).statusCode,
  ).toBe(200);
  expect((await patchShot(s2, { beats: [{ id: "beat_c", description: "天亮了", durationMs: 2000 }] })).statusCode).toBe(200);
  const graph = {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_1", kind: "shot", shot: s1 }, { id: "n_2", kind: "ending", shot: s2 }],
    edges: [{ from: "n_start", to: "n_1" }, { from: "n_1", to: "n_2" }],
  };
  expect((await app.inject(await freshEditRequest(app, { method: "PUT", url: api("/graph?storyline=main"), headers: creator, payload: { graph, baseVersion: 0 } }))).statusCode).toBe(200);
  cover = await upload("cover.png");
  coverEn = await upload("cover-en.png", PNG2);
  expect((await patchProject({ coverAssetId: cover })).statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("作品内容多语言 e2e(ADR-074)", () => {
  it("语言设置:缺省只有中文;没加的语言不能读写;不支持的语言 400;加上英文", async () => {
    const detail = (await app.inject({ method: "GET", url: api(""), headers: creator })).json();
    expect(detail.languages).toEqual({ source: "zh", targets: [] });
    expect((await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator })).statusCode).toBe(400);
    expect((await patchProject({ languages: { source: "zh", targets: [{ lang: "fr", live: false }] } })).statusCode).toBe(400);
    expect((await patchProject({ languages: { source: "zh", targets: [{ lang: "zh", live: false }] } })).statusCode).toBe(400);
    const ok = await patchProject({ languages: { source: "zh", targets: [{ lang: "en", live: false }] } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().languages).toEqual({ source: "zh", targets: [{ lang: "en", live: false }] });
    // 只有原文的发布包与以前一样:加了没开放的语言,草稿试玩带叠加层
    const draft = await playdata();
    expect(draft.languages).toEqual({ source: "zh", available: ["zh", "en"] });
  });

  it("条目登记:作品标题、名字、旁白、对白、临时说话人;都还没译", async () => {
    const view = await getEn();
    const keys = view.units.map((u) => u.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        l10nKey.workTitle,
        l10nKey.entity(lin, "name"),
        l10nKey.entity(gate, "name"),
        l10nKey.narration(s1, "beat_a"),
        l10nKey.line(s1, "beat_b", 0),
        l10nKey.line(s1, "beat_b", 1),
        l10nKey.narration(s2, "beat_c"),
        l10nKey.speaker("路人"),
      ]),
    );
    expect(keys).not.toContain(l10nKey.narration(s1, "beat_b")); // 有对白的拍不显示旁白
    expect(view.counts).toMatchObject({ done: 0, stale: 0, missing: view.units.length });
  });

  it("写入:不存在的条目 400;素材不合格 400;译文与素材语言版本存下,@ 引用对不上标出", async () => {
    expect((await saveEn([{ key: "shot/nope/title", value: "x" }])).statusCode).toBe(400);
    expect((await saveEn([{ key: `asset/${cover}`, value: randomUUID() }])).statusCode).toBe(400);
    expect((await saveEn([{ key: `asset/${cover}`, value: cover }])).statusCode).toBe(400);
    const view = await getEn();
    const entries = view.units
      .filter((u) => u.key !== l10nKey.narration(s2, "beat_c")) // 留一条没译
      .map((u) => ({ key: u.key, value: english(u.key, u.source) }));
    const r = await saveEn([...entries, { key: `asset/${cover}`, value: coverEn }]);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ saved: entries.length + 1, removed: 0, counts: { missing: 1 }, issues: [] });
    const bad = await saveEn([{ key: l10nKey.narration(s1, "beat_a"), value: "Lin Zhao waits." }]);
    expect(bad.json().issues).toEqual([expect.objectContaining({ key: l10nKey.narration(s1, "beat_a"), code: "mentions" })]);
    expect((await saveEn([{ key: l10nKey.narration(s1, "beat_a"), value: english("", "@宫门 外，@林照 等在灯下") }])).json().issues).toEqual([]);
    expect((await getEn()).media).toEqual([{ assetId: cover, variantAssetId: coverEn, speech: false }]);
  });

  it("草稿试玩:英文叠加层换上译文与英文封面,没译的显示原文", async () => {
    const draft = await playdata();
    const en = localizeBundle(draft, "en");
    expect(en.meta.title).toBe("Lantern Night");
    expect(en.meta.coverUrl).not.toBe(draft.meta.coverUrl);
    expect(en.codex.find((e) => e.id === lin)).toMatchObject({ name: "Lin Zhao", refNames: ["林照"] });
    expect(en.shots[s1]!.beats[0]!.narration).toBe("EN:Palace Gate 外，Lin Zhao 等在灯下");
    expect(en.shots[s1]!.beats[1]!.dialogue.map((l) => [l.speaker, l.text])).toEqual([
      ["林照", "EN:你来了。"],
      ["EN:路人", "EN:让一让！"],
    ]);
    expect(en.shots[s2]!.beats[0]!.narration).toBeUndefined(); // 没译:引擎用原文
    expect(draft.meta.title).toBe("灯市");
  });

  it("发布:开放的语言没译完 400;译完放行,发布包带叠加层,英文封面进文件清单与源快照", async () => {
    expect((await patchProject({ languages: { source: "zh", targets: [{ lang: "en", live: true }] } })).statusCode).toBe(200);
    const blocked = await publish();
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().message).toContain("英文版还有 1 条文字没翻译");
    expect((await saveEn([{ key: l10nKey.narration(s2, "beat_c"), value: "Dawn breaks." }])).statusCode).toBe(200);
    const pub = await publish();
    expect(pub.statusCode, pub.body).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    const bundle = version!.bundle as PlayBundle;
    expect(bundle.languages).toEqual({ source: "zh", available: ["zh", "en"] });
    expect(bundle.meta.title).toBe("灯市");
    const en = localizeBundle(bundle, "en");
    expect(en.meta.title).toBe("Lantern Night");
    expect(version!.fileManifest!.some((f) => f.url === en.meta.coverUrl)).toBe(true);
    const snap = version!.sourceSnapshot!;
    expect(snap.project.languages).toEqual({ source: "zh", targets: [{ lang: "en", live: true }] });
    expect(snap.localizations!.some((l) => l.kind === "media" && l.value === coverEn)).toBe(true);
    expect(snap.files.some((f) => f.assetId === coverEn)).toBe(true);
  });

  it("作品列表与详情带每种语言的标题、简介、封面;搜英文名也能找到(第 5 期)", async () => {
    const list = await app.inject({ method: "GET", url: "/api/works?q=lantern" });
    expect(list.statusCode).toBe(200);
    const item = (list.json().items as WorksListItem[]).find((w) => w.id === projectId)!;
    expect(item).toBeDefined();
    expect(item.title).toBe("灯市");
    expect(item.languages).toEqual({ source: "zh", available: ["zh", "en"] });
    expect(item.locales.en!.title).toBe("Lantern Night");
    expect(item.locales.en!.coverUrl).toBeTruthy();
    expect(item.locales.en!.coverUrl).not.toBe(item.coverUrl);
    expect(workListingIn(item, "en-US")).toMatchObject({ lang: "en", title: "Lantern Night", coverUrl: item.locales.en!.coverUrl });
    expect(workListingIn(item, "zh")).toMatchObject({ title: "灯市", coverUrl: item.coverUrl });
    const detail = (await app.inject({ method: "GET", url: `/api/works/${projectId}` })).json() as WorksListItem;
    expect(detail.locales).toEqual(item.locales);
    expect((await app.inject({ method: "GET", url: "/api/works?q=title" })).json().items.some((w: WorksListItem) => w.id === projectId)).toBe(false);
  });

  it("原文改了标「原文已改」;前面插一行台词,挪下去的行找回译文", async () => {
    expect(
      (await patchShot(s1, {
        beats: [
          { id: "beat_a", description: "@宫门 外，@林照 等在灯下", durationMs: 2000 },
          { id: "beat_b", description: "对话", durationMs: 2000, dialogue: [{ id: "line_t3", speaker: "路人", text: "新来的一句。" }, { id: "line_t4", speaker: "林照", text: "你来了。" }, { id: "line_t5", speaker: "路人", text: "让开！" }] },
        ],
      })).statusCode,
    ).toBe(200);
    const view = await getEn();
    const byKey = new Map(view.units.map((u) => [u.key, u]));
    // 新插进来的第 0 行:那个位置上的译文跟着「你来了」挪走了,当作没译
    expect(byKey.get(l10nKey.line(s1, "beat_b", 0))).toMatchObject({ status: "missing", value: null });
    expect(byKey.get(l10nKey.line(s1, "beat_b", 1))).toMatchObject({ status: "done", value: "EN:你来了。" });
    // 第 2 行是新位置、原文也改了:没有对得上的译文
    expect(byKey.get(l10nKey.line(s1, "beat_b", 2))).toMatchObject({ status: "missing" });
    // 只改原文、位置不动:原文已改,译文照旧显示
    expect((await patchShot(s2, { beats: [{ id: "beat_c", description: "天快亮了", durationMs: 2000 }] })).statusCode).toBe(200);
    expect(new Map((await getEn()).units.map((u) => [u.key, u])).get(l10nKey.narration(s2, "beat_c"))).toMatchObject({ status: "stale", value: "Dawn breaks." });
  });

  it("有译文后原文语言不能改", async () => {
    const r = await patchProject({ languages: { source: "en", targets: [] } });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain("原文语言不能改");
  });

  it("翻译页视图:原文已改带出旧原文;不再对应条目的旧译文列为无主译文,可删;素材清单列出封面", async () => {
    const view = (await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator })).json() as {
      units: Array<{ key: string; status: string; was?: string }>;
      orphans: Array<{ key: string; value: string; source: string | null }>;
      assets: Array<{ assetId: string; kind: string; url: string | null; where: string[] }>;
    };
    expect(view.units.find((u) => u.key === l10nKey.narration(s2, "beat_c"))).toMatchObject({ status: "stale", was: "天亮了" });
    expect(view.units.find((u) => u.key === l10nKey.narration(s1, "beat_a"))!.was).toBeUndefined();
    // 「让一让！」那行改成了「让开！」又挪了位置:旧译文没人认领
    expect(view.orphans).toEqual([{ key: l10nKey.line(s1, "beat_b", 1), value: "EN:让一让！", source: "让一让！" }]);
    expect(view.assets).toEqual([expect.objectContaining({ assetId: cover, kind: "image", where: ["封面"] })]);
    expect(view.assets[0]!.url).toBeTruthy();
    // 照旧原文译的(译文表格导入):仍是原文已改;不带 source 存 = 照当前原文
    expect((await saveEn([{ key: l10nKey.narration(s2, "beat_c"), value: "Dawn is near.", source: "天亮了" }])).statusCode).toBe(200);
    expect((await getEn()).units.find((u) => u.key === l10nKey.narration(s2, "beat_c"))).toMatchObject({ status: "stale", value: "Dawn is near." });
    expect((await saveEn([{ key: l10nKey.narration(s2, "beat_c"), value: "Dawn is near." }])).statusCode).toBe(200);
    expect((await getEn()).units.find((u) => u.key === l10nKey.narration(s2, "beat_c"))).toMatchObject({ status: "done" });
    // 无主译文一键清掉
    const clean = await saveEn(view.orphans.map((o) => ({ key: o.key, value: null })));
    expect(clean.json()).toMatchObject({ removed: 1 });
    expect(((await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator })).json() as { orphans: unknown[] }).orphans).toEqual([]);
    // 挪下去的「你来了。」在新位置确认:旧位置的那条删掉,新插进来的第 0 行仍是没译(不会把「你来了」当原文已改显示)
    expect((await saveEn([{ key: l10nKey.line(s1, "beat_b", 1), value: "EN:你来了。" }])).json()).toMatchObject({ removed: 1 });
    const after = new Map((await getEn()).units.map((u) => [u.key, u]));
    expect(after.get(l10nKey.line(s1, "beat_b", 0))).toMatchObject({ status: "missing", value: null });
    expect(after.get(l10nKey.line(s1, "beat_b", 1))).toMatchObject({ status: "done", value: "EN:你来了。" });
  });

  it("改编:译文复制过去,条目位置换成新作品的 id,素材语言版本换成复制出的资产", async () => {
    await db.update(cProjects).set({ allowRemix: true }).where(eq(cProjects.id, projectId));
    const other = await register("l10nremix");
    const remix = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/works/${projectId}/remix`, headers: other.headers, payload: {} }));
    expect(remix.statusCode, remix.body).toBe(201);
    const copyId = remix.json().projectId;
    const rows = await db.select().from(cLocalizations).where(eq(cLocalizations.projectId, copyId));
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.some((r) => r.key.includes(s1) || r.key.includes(lin) || r.value === coverEn)).toBe(false);
    const play = (await app.inject({ method: "GET", url: `/api/creator/projects/${copyId}/playdata`, headers: other.headers })).json() as PlayBundle;
    const en = localizeBundle(play, "en");
    expect(en.meta.title).toBe("Lantern Night");
    expect(en.meta.coverUrl).not.toBe(play.meta.coverUrl);
    const shot = Object.values(en.shots).find((s) => s.beats[0]?.narration?.startsWith("EN:"))!;
    expect(shot.beats[0]!.narration).toBe("EN:Palace Gate 外，Lin Zhao 等在灯下");
  });

  it("剧本文件:语言设置与译文随文件往返;新建作品去掉素材语言版本;覆盖导入整体替换译文,旧文件不动译文", async () => {
    const exported = await app.inject({ method: "GET", url: api("/script"), headers: creator });
    expect(exported.statusCode, exported.body).toBe(200);
    const file = exported.json();
    expect(file.project.languages).toEqual({ source: "zh", targets: [{ lang: "en", live: true }] });
    expect(file.localizations).toEqual(expect.arrayContaining([expect.objectContaining({ lang: "en", key: l10nKey.workTitle, value: "Lantern Night", origin: "human", reviewed: true })]));
    expect(file.localizations.some((l: { kind: string }) => l.kind === "media")).toBe(true);

    const created = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: file } });
    expect(created.statusCode, created.body).toBe(201);
    const newId = created.json().id as string;
    expect(created.json().warnings).toEqual(expect.arrayContaining([expect.objectContaining({ path: expect.stringMatching(/^localizations\[\d+\]\.key$/) })]));
    const copy = await db.select().from(cLocalizations).where(eq(cLocalizations.projectId, newId));
    expect(copy.length).toBe(file.localizations.length - 1);
    expect(copy.some((r) => r.kind === "media")).toBe(false);
    const detail = (await app.inject({ method: "GET", url: api("", newId), headers: creator })).json();
    expect(detail.languages).toEqual({ source: "zh", targets: [{ lang: "en", live: true }] });
    const play = localizeBundle((await app.inject({ method: "GET", url: api("/playdata", newId), headers: creator })).json(), "en");
    expect(play.meta.title).toBe("Lantern Night");

    // 覆盖导入:文件里只留作品标题的译文 → 其余译文删掉
    const revision = () => app.inject({ method: "GET", url: api(""), headers: creator }).then((r) => r.json().revision as number);
    const trimmed = { ...file, localizations: file.localizations.filter((l: { key: string }) => l.key === l10nKey.workTitle) };
    const over = await app.inject({ method: "PUT", url: api("/script"), headers: creator, payload: { script: trimmed, baseRevision: await revision() } });
    expect(over.statusCode, over.body).toBe(200);
    expect((await db.select().from(cLocalizations).where(eq(cLocalizations.projectId, projectId))).map((r) => r.key)).toEqual([l10nKey.workTitle]);
    // 旧文件(没有语言与译文段)覆盖导入:语言设置与译文都保留
    const { localizations: _l, ...old } = trimmed;
    const { languages: _langs, ...legacyProject } = old.project;
    const legacy = { ...old, project: legacyProject };
    const again = await app.inject({ method: "PUT", url: api("/script"), headers: creator, payload: { script: legacy, baseRevision: await revision() } });
    expect(again.statusCode, again.body).toBe(200);
    expect((await db.select().from(cLocalizations).where(eq(cLocalizations.projectId, projectId))).length).toBe(1);
    expect((await app.inject({ method: "GET", url: api(""), headers: creator })).json().languages.targets).toEqual([{ lang: "en", live: true }]);
  });
});
