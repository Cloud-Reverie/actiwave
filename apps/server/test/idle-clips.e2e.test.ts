import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cProjectVersions } from "@actiwave/db";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot, opsProblems } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 选择时的待机画面(ADR-063 C8):片段引用本幕的拍或本作视频资产;试玩数据里解析成地址放在 idles,
 * 选择卡不带原始引用;引用未采纳的资产或不在本幕的拍拦保存;发布清单带上片段资产。不跑生成。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let creator: Record<string, string>;
let userId: string;
let projectId: string;
let shotId: string;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("idle"), password: "password123" } });
  creator = { authorization: `Bearer ${r.json().accessToken}` };
  userId = r.json().user.id;
  await app.get(UsersRepository).grantRole(userId, "creator");
  await app.get(CasbinService).reload();
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "待机画面" } })).json().id;
  shotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "对峙" } })).json().id;
  const graph = { nodes: [{ id: "n_start", kind: "start" }, { id: "n_end", kind: "ending", shot: shotId }], edges: [{ from: "n_start", to: "n_end" }] };
  const g = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: creator, payload: { graph, baseVersion: 0 } }));
  expect(g.statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

/** 一段已就绪的视频资产;adopt=false 时只就绪、不采纳 */
async function video(adopt = true): Promise<string> {
  const [row] = await db.insert(cAssets).values({ projectId, kind: "video", status: "ready", createdBy: userId, provenance: { durationSec: 6 } }).returning();
  const key = `${projectId}/tmp/${row!.id}.mp4`;
  await storage.put(key, new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, Math.floor(Math.random() * 255)]));
  await db.update(cAssets).set({ storageKey: key }).where(eq(cAssets.id, row!.id));
  if (adopt) expect((await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${row!.id}/adopt`, headers: creator })).statusCode).toBe(200);
  return row!.id;
}

const card = (idle: unknown) => ({ id: "card_1", anchorBeat: "beat_b", narration: "", options: [{ id: "o1", label: "拔刀", effects: [] }, { id: "o2", label: "退后", effects: [] }], idle });
const patch = async (payload: Record<string, unknown>, opts?: { strict?: boolean }) =>
  saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload }, opts);

describe("待机画面 e2e(ADR-063 C8)", () => {
  it("片段解析成地址进试玩数据;拍没有视频的片段丢掉;选择卡里不带原始引用;发布清单带上片段资产", async () => {
    const beatVideo = await video();
    const clipVideo = await video();
    const beats = [
      { id: "beat_a", description: "两人对视", durationMs: 3000, video: { assetId: beatVideo } },
      { id: "beat_b", description: "风吹过", durationMs: 3000 },
    ];
    const idle = { clips: [{ src: { beat: "beat_a" }, from: 1, to: 3 }, { src: { asset: { assetId: clipVideo } } }, { src: { beat: "beat_b" } }] };
    const saved = await patch({ beats, choices: [card(idle)] });
    expect(saved.statusCode, saved.body).toBe(200);

    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
    expect(play.statusCode).toBe(200);
    const shot = play.json().shots[shotId];
    expect(shot.idles).toEqual({
      card_1: { clips: [{ url: expect.stringContaining(beatVideo), from: 1, to: 3 }, { url: expect.stringContaining(clipVideo) }] },
    });
    expect(shot.choices[0]).not.toHaveProperty("idle");

    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: creator, payload: {} }));
    expect(pub.statusCode, pub.body).toBe(201);
    const [version] = await db.select().from(cProjectVersions).where(eq(cProjectVersions.projectId, projectId)).orderBy(desc(cProjectVersions.version)).limit(1);
    expect((version!.fileManifest as Array<{ storageKey: string }>).some((f) => f.storageKey.includes(clipVideo))).toBe(true);
  });

  it("引用未采纳的视频、别的作品的资产、太短的片段 → 这个操作被拒;不在本幕的拍能存,试玩时拦下", async () => {
    const pending = await video(false);
    for (const assetId of [pending, randomUUID()]) {
      const res = await patch({ choices: [card({ clips: [{ src: { asset: { assetId } } }] })] }, { strict: false });
      expect(opsProblems(res)).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    }
    const short = await patch({ choices: [card({ clips: [{ src: { beat: "beat_a" }, from: 2, to: 2.2 }] })] }, { strict: false });
    expect(opsProblems(short)).toEqual([expect.objectContaining({ status: "rejected", rule: "shape", message: expect.stringContaining("至少 1 秒") })]);
    expect((await patch({ choices: [card({ clips: [{ src: { beat: "beat_x" } }] })] })).statusCode).toBe(200);
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: creator });
    expect(play.statusCode, play.body).toBe(400);
  });
});
