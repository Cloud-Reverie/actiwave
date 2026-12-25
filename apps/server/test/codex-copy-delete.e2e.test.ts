import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cCodexEntities, cProjects } from "@actiwave/db";
import { createTestApp } from "./app";
import { freshEditRequest, saveShot, truncateUsers, uniqueUsername } from "./helpers";
import { storage } from "../src/infra/storage";

/** 「人物与场景」⋯ 菜单里的复制和删除(ADR-098):复制带上设定和正在用的图;还有地方用着的条目不能删,说清楚在哪 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let creator: Record<string, string>, other: Record<string, string>;
let projectId: string;

const url = (path: string) => `/api/creator/projects/${projectId}/${path}`;
const call = (method: "GET" | "POST" | "DELETE" | "PATCH", path: string, payload?: Record<string, unknown>, headers = creator) =>
  app.inject({ method, url: url(path), headers, ...(payload ? { payload } : {}) });
const add = async (name: string, type = "character") => (await call("POST", "codex", { type, name })).json().slug as string;
const listed = async () => (await call("GET", "codex")).json().entities as Array<Record<string, any>>;
const one = async (slug: string) => (await listed()).find((e) => e.slug === slug);
const patch = async (slug: string, payload: Record<string, unknown>) => {
  const r = await call("PATCH", `codex/${slug}`, { baseRevision: (await one(slug))!.revision, ...payload });
  expect(r.statusCode, r.body).toBe(200);
};

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async () => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("copy"), password: "password123" } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers });
    return headers;
  };
  creator = await register();
  other = await register();
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "零点包裹" } })).json().id;
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("复制和删除设定条目", () => {
  it("复制:设定、图鉴资料、出图设置和正在用的图都带上,各改各的", async () => {
    const chen = await add("陈默");
    const assetId = randomUUID(), key = `${projectId}/tmp/${assetId}.png`;
    await storage.put(key, new Uint8Array([1, 2, 3]));
    await db.insert(cAssets).values({ id: assetId, projectId, kind: "image", status: "ready", storageKey: key, provenance: {} });
    await patch(chen, { profile: "夜间快递员", text: { identity: "快递员" }, player: { title: "送零点包裹的人" }, gen: { anchor: { count: 3 } } });
    const set = await app.inject(await freshEditRequest(app, { method: "PUT", url: url(`codex/${chen}/slots`), headers: creator, payload: { slot: "anchor", assetId } }));
    expect(set.statusCode, set.body).toBe(200);

    const copy = await call("POST", `codex/${chen}/copy`);
    expect(copy.statusCode, copy.body).toBe(201);
    expect(copy.json()).toMatchObject({ name: "陈默 副本", profile: "夜间快递员", text: { identity: "快递员" }, player: { title: "送零点包裹的人" }, media: { anchor: { assetId } } });
    expect(copy.json().media.anchor.url).toBeTruthy();
    expect(copy.json().slug).not.toBe(chen);
    await patch(copy.json().slug, { profile: "另一个人" });
    expect((await one(chen))!.profile).toBe("夜间快递员");
    const [row] = await db.select().from(cCodexEntities).where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, copy.json().slug)));
    expect((row!.doc as { visual: { gen: unknown } }).visual.gen).toEqual({ anchor: { count: 3 } });
    expect((await call("POST", `codex/${chen}/copy`, undefined, other)).statusCode).toBe(404);
  });

  it("没有地方用着就能删;别的条目「相关条目」里的它一起去掉", async () => {
    const zhou = await add("周叔"), lin = await add("林小满");
    await patch(lin, { player: { title: "便利店店员", related: [zhou] } });
    expect((await call("DELETE", `codex/${zhou}`, undefined, other)).statusCode).toBe(404);
    const r = await call("DELETE", `codex/${zhou}`);
    expect(r.statusCode, r.body).toBe(200);
    expect(await one(zhou)).toBeUndefined();
    expect((await one(lin))!.player).toEqual({ title: "便利店店员" });
    expect((await call("DELETE", `codex/${zhou}`)).statusCode).toBe(404);
  });

  it("还在分镜里、是主角人选时不能删,说清楚在哪", async () => {
    const ned = await add("尼德"), bag = await add("零点包裹箱", "item");
    const shotId = (await call("POST", "shots", { title: "甲板" })).json().id;
    expect((await saveShot(app, { url: url(`shots/${shotId}`), headers: creator, payload: { beats: [{ id: "beat_1", description: "@尼德 抱着 @零点包裹箱", durationMs: 6000 }] } })).statusCode).toBe(200);
    for (const [slug, name] of [[ned, "尼德"], [bag, "零点包裹箱"]] as const) {
      const r = await call("DELETE", `codex/${slug}`);
      expect(r.statusCode).toBe(409);
      expect(r.json().message).toContain(`${name}还在 1 个分镜里（「甲板」）`);
    }
    expect((await saveShot(app, { url: url(`shots/${shotId}`), headers: creator, payload: { beats: [{ id: "beat_1", description: "空镜", durationMs: 6000 }] } })).statusCode).toBe(200);
    expect((await call("DELETE", `codex/${bag}`)).statusCode).toBe(200);

    const [project] = await db.select({ revision: cProjects.revision }).from(cProjects).where(eq(cProjects.id, projectId));
    const cast = await call("POST", "cast", { baseRevision: project!.revision, candidates: [{ character: ned }] });
    expect(cast.statusCode, cast.body).toBe(200);
    const r = await call("DELETE", `codex/${ned}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().message).toMatch(/尼德/);
    expect(await one(ned)).toBeDefined();
  });
});
