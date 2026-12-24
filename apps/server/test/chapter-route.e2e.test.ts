import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cProjectVersions, type PublicationSource } from "@actiwave/db";
import type { ProjectGraph } from "@actiwave/api";
import type { ChapterRoute } from "@actiwave/dsl";
import { analyzePaths, type PlayBundle } from "@actiwave/runtime-core";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";

/**
 * 章节路线(ADR-097):保存与乐观锁、随画布数据读出、试玩与发布包、发布检查、删章之后自己收拾、
 * 剧本往返、已发布版本导出、改编换 id、变量引用计数、选路页的图删不掉。不跑生成。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let app: NestFastifyApplication;
let creator: Record<string, string>;
let id: string;

const api = (suffix = "", project = id) => `/api/creator/projects/${project}${suffix}`;
const get = async <T>(url: string): Promise<T> => {
  const r = await app.inject({ method: "GET", url, headers: creator });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as T;
};
const graphOf = (project = id) => get<ProjectGraph>(api("/graph", project));
const save = async (route: ChapterRoute | null, baseVersion?: number) =>
  app.inject({ method: "PUT", url: api("/graph/route"), headers: creator, payload: { route, baseVersion: baseVersion ?? (await graphOf()).routeVersion } });
const publish = () => app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });
const patch = async (payload: Record<string, unknown>) => app.inject(await freshEditRequest(app, { method: "PATCH", url: api(), headers: creator, payload }));

/** 登船 →(森林 → 沉船 | 采珠 | 藏书室,要信任 ≥ need)→ 南极。各章之间没有连线,全靠路线 */
const routeOf = (need = 1): ChapterRoute => ({
  on: true,
  title: "接下来去哪片海",
  stops: [
    { chapter: "ch_board" },
    { chapter: "ch_forest", teaser: "跟尼摩去打猎" },
    { chapter: "ch_wreck" },
    { chapter: "ch_pearl" },
    { chapter: "ch_library", condition: { var: "trust", entity: "nemo", op: "gte", value: need }, lockedHint: "他还不信任你" },
    { chapter: "ch_pole" },
  ],
  links: [
    ["ch_board", "ch_forest"], ["ch_forest", "ch_wreck"], ["ch_board", "ch_pearl"], ["ch_board", "ch_library"],
    ["ch_wreck", "ch_pole"], ["ch_pearl", "ch_pole"], ["ch_library", "ch_pole"],
  ].map(([from, to]) => ({ from: from!, to: to! })),
});

const script = () => {
  const ask = (shot: string) => ({
    id: shot, title: shot, chapter: `ch_${shot}`, beats: [{ id: `${shot}_b`, description: shot }],
    choices: [{ id: `${shot}_c`, anchorBeat: `${shot}_b`, narration: "", options: [
      { id: `${shot}_y`, label: "帮他", effects: [{ key: "trust", entity: "nemo", op: "add", value: 1 }] },
      { id: `${shot}_n`, label: "不帮", effects: [] },
    ] }],
  });
  const plain = (shot: string) => ({ id: shot, title: shot, chapter: `ch_${shot}`, beats: [{ id: `${shot}_b`, description: shot }] });
  return {
    format: "actiwave.script",
    schemaVersion: 2,
    project: {
      title: "自己选航线", premise: "", stylePrompt: "",
      variables: [{ key: "trust", entity: "nemo", type: "number", initial: 0, description: "尼摩的信任" }],
      chapters: [["ch_board", "登船"], ["ch_forest", "海底森林"], ["ch_wreck", "沉船"], ["ch_pearl", "采珠场"], ["ch_library", "图书室"], ["ch_pole", "南极"]].map(([cid, title]) => ({ id: cid, title })),
    },
    codex: [{ id: "nemo", type: "character", name: "尼摩", visual: { prompt: "", slots: [] } }],
    storylines: [{
      id: "main", title: "主线", route: routeOf(),
      graph: {
        nodes: [{ id: "start", kind: "start" }, ...["board", "forest", "wreck", "pearl", "library"].map((s) => ({ id: `n_${s}`, kind: "shot", shot: s })), { id: "n_pole", kind: "ending", shot: "pole" }],
        edges: [{ from: "start", to: "n_board" }],
      },
    }],
    shots: [plain("board"), ask("forest"), ask("wreck"), ask("pearl"), plain("library"), plain("pole")],
  };
};

async function register(prefix: string): Promise<Record<string, string>> {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(prefix), password: "password123" } });
  const headers = { authorization: `Bearer ${r.json().accessToken}` };
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers });
  return headers;
}

async function upload(name: string): Promise<string> {
  const boundary = "--route-upload";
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
  creator = await register("route");
  const r = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: script() } });
  expect(r.statusCode, r.body).toBe(201);
  expect(r.json().warnings).toEqual([]);
  id = r.json().id;
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("章节路线 e2e(ADR-097)", () => {
  it("随画布数据读出:路线、自己的版本号、选择卡骨架;试玩数据里定好每章从哪一幕开始", async () => {
    const g = await graphOf();
    expect(g.route).toEqual(routeOf());
    expect(g.routeVersion).toBe(0);
    expect(g.shots.find((s) => s.id === "forest")!.cards).toEqual([{ options: [{}, {}] }]);
    const bundle = await get<PlayBundle>(api("/playdata"));
    const route = bundle.storylines[0]!.route!;
    expect(route.title).toBe("接下来去哪片海");
    expect(route.stops.map((s) => s.entry)).toEqual(["board", "forest", "wreck", "pearl", "library", "pole"]);
    const report = analyzePaths(bundle);
    expect(report.outcomes.ending).toBe(report.ways);
    expect(report.rows.length).toBeGreaterThan(5);
  });

  it("保存:版本对得上才写,画布的版本号不动;条件用到没有的变量、图不可用时拦下", async () => {
    const before = await graphOf();
    const ok = await save({ ...routeOf(), title: "去哪" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ routeVersion: 1, route: { title: "去哪" } });
    const after = await graphOf();
    expect([after.version, after.routeVersion]).toEqual([before.version, 1]);

    const stale = await save(routeOf(), 0);
    expect(stale.statusCode).toBe(409);

    const bad = routeOf();
    bad.stops[4]!.condition = { var: "gone", op: "gte", value: 1 };
    const refused = await save(bad);
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toContain("「图书室」的开启条件用到了一个还没有的变量");

    const picture = routeOf();
    picture.stops[1]!.picture = { assetId: randomUUID() };
    expect((await save(picture)).statusCode).toBe(400);

    const other = await register("stranger");
    expect((await app.inject({ method: "PUT", url: api("/graph/route"), headers: other, payload: { route: null, baseVersion: 1 } })).statusCode).toBe(404);
  });

  it("变量引用计数带上开启条件", async () => {
    const { usage } = await get<{ usage: Record<string, number> }>(api("/variables/usage"));
    expect(usage["nemo.trust"]).toBe(4);
  });

  it("选路页的图:试玩与发布包带地址,画布数据给出地址;在用时素材库删不掉", async () => {
    const assetId = await upload("forest.png");
    const chartId = await upload("chart.png");
    const route = routeOf();
    route.stops[1]!.picture = { assetId };
    route.stops[1]!.spot = { x: 0.9, y: 0.3 };
    route.map = { picture: { assetId: chartId }, here: " 鹦鹉螺号在这里 ", legs: [{ from: "ch_board", to: "ch_forest", via: [{ x: 0.8, y: 0.2 }] }] };
    // 配好了地图但选着卡片:玩家拿不到地图的东西
    expect((await save({ ...route, look: "cards" })).statusCode).toBe(200);
    const cards = (await get<PlayBundle>(api("/playdata"))).storylines[0]!.route!;
    expect(cards).not.toHaveProperty("map");
    expect(cards.stops[1]).not.toHaveProperty("spot");
    expect((await save({ ...route, look: "map", warn: false })).statusCode).toBe(200);
    const pictures = (await graphOf()).pictures;
    expect(pictures[assetId]).toMatch(/^\/api\/files\/|^http/);
    expect(pictures[chartId]).toBeTruthy();
    const played = (await get<PlayBundle>(api("/playdata"))).storylines[0]!.route!;
    expect(played.stops[1]).toMatchObject({ chapter: "ch_forest", pictureUrl: expect.any(String), spot: { x: 0.9, y: 0.3 } });
    expect(played.stops[1]).not.toHaveProperty("picture");
    expect(played).toMatchObject({ warn: false, map: { pictureUrl: expect.any(String), here: "鹦鹉螺号在这里", legs: [{ from: "ch_board", to: "ch_forest" }] } });
    expect(played.map).not.toHaveProperty("picture");
    for (const used of [assetId, chartId]) {
      const del = await app.inject({ method: "DELETE", url: api(`/assets/${used}`), headers: creator });
      expect(del.statusCode).toBe(409);
      expect(del.json().message).toContain("选路页");
    }
  });

  it("发布检查:够不到的条件、没有下一章都拦下,说清哪里、点过去改哪里;草稿照样能试玩", async () => {
    const current = (await graphOf()).route!;
    const far = structuredClone(current);
    far.stops[4]!.condition = { var: "trust", entity: "nemo", op: "gte", value: 4 };
    expect((await save(far)).statusCode).toBe(200);
    const never = await publish();
    expect(never.statusCode).toBe(400);
    expect(never.json().problems).toEqual([{ title: "「图书室」永远打不开", detail: "要尼摩的信任 ≥ 4，玩家走到这里最多只能拿到 3。", action: "去改条件", target: { kind: "route", storyline: "main", chapter: "ch_library" } }]);

    const loose = structuredClone(current);
    loose.links = loose.links.filter((l) => l.from !== "ch_pearl");
    expect((await save(loose)).statusCode).toBe(200);
    const stuck = await publish();
    expect(stuck.statusCode).toBe(400);
    expect(stuck.json().problems).toEqual([expect.objectContaining({ title: "「采珠场」没有下一章", action: "去接线" })]);
    expect((await app.inject({ method: "GET", url: api("/playdata"), headers: creator })).statusCode).toBe(200);
    expect((await save(current)).statusCode).toBe(200);
  });

  it("发布 → 导出那一版 → 再导入,路线一致;改编换成新作品的章、幕、人物和图", async () => {
    expect((await patch({ visibility: "public", allowRemix: true })).statusCode).toBe(200);
    const done = await publish();
    expect(done.statusCode, done.body).toBe(201);
    const [row] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, id)).orderBy(desc(cProjectVersions.version)).limit(1);
    const source = row!.sourceSnapshot as PublicationSource;
    expect(source.storylines[0]!.route).toMatchObject({ on: true });
    expect((row!.bundle as PlayBundle).storylines[0]!.route!.stops).toHaveLength(6);

    const file = await get<{ storylines: Array<{ route?: ChapterRoute }> }>(api("/script?version=1"));
    expect(file.storylines[0]!.route!.links).toHaveLength(7);
    const again = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: file } });
    expect(again.statusCode, again.body).toBe(201);
    // 新作品没有资产:图去掉并提醒,其余照旧
    expect(again.json().warnings.map((w: { path: string }) => w.path).sort()).toEqual(["storylines[0].route.map.picture", "storylines[0].route.stops[1].picture"]);
    expect((await graphOf(again.json().id)).route!.map).toMatchObject({ here: " 鹦鹉螺号在这里 ", legs: [{ from: "ch_board", to: "ch_forest" }] });
    expect((await graphOf(again.json().id)).route!.stops[4]!.condition).toMatchObject({ var: "trust", op: "gte", value: 1 });

    const other = await register("remixer");
    const remix = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/works/${id}/remix`, headers: other, payload: {} }));
    expect(remix.statusCode, remix.body).toBe(201);
    const copy = (await app.inject({ method: "GET", url: api("/graph", remix.json().projectId), headers: other })).json() as ProjectGraph;
    expect(copy.route!.stops).toHaveLength(6);
    expect(copy.route!.stops[0]!.chapter).not.toBe("ch_board");
    expect(copy.route!.links[0]!.from).toBe(copy.route!.stops[0]!.chapter);
    expect(copy.route!.stops[1]!.picture!.assetId).not.toBe(source.assets[0]?.id);
    expect(copy.route!.map!.legs).toEqual([{ from: copy.route!.stops[0]!.chapter, to: copy.route!.stops[1]!.chapter, via: [{ x: 0.8, y: 0.2 }] }]);
    expect(Object.keys(copy.pictures).sort()).toEqual([copy.route!.stops[1]!.picture!.assetId, copy.route!.map!.picture!.assetId].sort());
    const played = (await app.inject({ method: "GET", url: api("/playdata", remix.json().projectId), headers: other })).json() as PlayBundle;
    expect(played.storylines[0]!.route!.stops.every((s) => s.entry && played.shots[s.entry])).toBe(true);
    expect(analyzePaths(played).ways).toBe(analyzePaths(row!.bundle as PlayBundle).ways);
  });

  it("删掉一章:路线上的那一站和它的连线一起没了;关掉路线后试玩包不带它,接好的线还在", async () => {
    const project = await get<{ chapters: Array<{ id: string; title: string }> }>(api());
    expect((await patch({ chapters: project.chapters.filter((c) => c.id !== "ch_wreck") })).statusCode).toBe(200);
    const g = await graphOf();
    expect(g.route!.stops.map((s) => s.chapter)).not.toContain("ch_wreck");
    expect(g.route!.links.some((l) => l.from === "ch_wreck" || l.to === "ch_wreck")).toBe(false);
    expect((await save({ ...g.route!, on: false })).statusCode).toBe(200);
    expect((await get<PlayBundle>(api("/playdata"))).storylines[0]).not.toHaveProperty("route");
    expect((await graphOf()).route!.links.length).toBeGreaterThan(3);
  });
});
