import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cCodexEntities } from "@actiwave/db";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { WAIST_UP_FRAME_HINT } from "../src/modules/assets/frame-prompt";

/**
 * 定妆照(整改计划 2.2,ADR-056):候选生成 → 挑一张采纳写入 visual.anchor;
 * 从图组某一张设为定妆照;有定妆照时全套图组与近景首帧以它为参考,远景首帧不带。
 * 生成后端为 mock,不跑 agent,产物直接落库模拟完成。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: Record<string, string>;
let projectId: string;
let slug: string;
let sceneSlug: string;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const IMAGESET_SKILL = "codex.entity.character.imageset.generate";

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`anchor_${role}`), password: "password123" } });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = headers;
    else creator = headers;
  }
  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const m = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: `anchor-image-${randomUUID()}`, modality: "image" } });
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${m.json().id}/pricing`, headers: admin, payload: { pricePerImageMilli: 25 } });
  for (const skill of [IMAGESET_SKILL, "shot.beat.frame"]) {
    await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill, modelId: m.json().id } });
  }

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "定妆照验收" } })).json().id;
  const ned = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type: "character", name: "尼德·兰" } });
  slug = ned.json().slug;
  const sea = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type: "scene", name: "海面" } });
  sceneSlug = sea.json().slug;
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

const imageset = (payload: unknown) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/imageset`, headers: creator, payload });
const readAsset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;
const readCard = async () =>
  (await db.select().from(cCodexEntities).where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug))))[0]!.doc as {
    visual: { slots: { slot: string }[]; anchor?: { assetId: string; variant?: string } };
  };
const codexEntity = async () =>
  (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers: creator })).json().entities.find((e: { slug: string }) => e.slug === slug);

/** 模拟 agent 完成:按槽位写文件并标 ready */
async function complete(assetId: string, slots: string[]) {
  const key = `${projectId}/tmp/${assetId}`;
  for (const slot of slots) await storage.put(`${key}/${slot}.png`, PNG);
  const row = await readAsset(assetId);
  const items = (row.provenance as { items: { slot: string }[] }).items.map((i) => ({ ...i, ext: "png" }));
  await db.update(cAssets).set({ status: "ready", storageKey: key, provenance: { ...(row.provenance as object), items } }).where(eq(cAssets.id, assetId));
}

describe("定妆照 e2e(ADR-056)", () => {
  let candidateId: string;
  let setId: string;

  it("生成定妆照:一次 2 张候选,不带参考;场景卡拒绝", async () => {
    const res = await imageset({ entitySlug: slug, target: "anchor" });
    expect(res.statusCode).toBe(201);
    expect(res.json().slots).toEqual(["anchor_a", "anchor_b"]);
    candidateId = res.json().id;
    const p = (await readAsset(candidateId)).provenance as Record<string, unknown>;
    expect(p).toMatchObject({ target: "anchor", entitySlug: slug });
    expect(p.referenceAssetId).toBeUndefined();
    expect((p.items as { prompt: string }[])[0]!.prompt).toContain("腰部以下(腿、脚)不入画");
    // 半身像用 4:5,不用全身槽位的 2:3(真实验收时 2:3 两张都出成全身)
    expect((p.items as { width: number; height: number }[])[0]).toMatchObject({ width: 1024, height: 1280 });

    const scene = await imageset({ entitySlug: sceneSlug, target: "anchor" });
    expect(scene.statusCode).toBe(400);
    // 还没挑:设定集列表带回这次候选,面板重开能接着挑
    expect((await codexEntity()).anchorCandidates).toMatchObject({ assetId: candidateId });
  });

  it("采纳第二张候选 → 写入 visual.anchor,不动槽位;设定集返回定妆照地址", async () => {
    await complete(candidateId, ["anchor_a", "anchor_b"]);
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${candidateId}/adopt`, headers: creator, payload: { variant: "anchor_b" } });
    expect(res.statusCode).toBe(200);
    const card = await readCard();
    expect(card.visual.anchor).toEqual({ assetId: candidateId, variant: "anchor_b" });
    expect(card.visual.slots).toEqual([]);
    expect((await codexEntity()).media.anchor).toMatchObject({ assetId: candidateId, variant: "anchor_b", url: expect.stringMatching(/anchor_b\.png$/) });
    expect((await codexEntity()).anchorCandidates).toBeNull();

    const bad = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${candidateId}/adopt`, headers: creator, payload: { variant: "nope" } });
    expect(bad.statusCode).toBe(400);
  });

  it("有定妆照时,生成全套的每个槽位都以它为参考,并要求与参考图同一人", async () => {
    const res = await imageset({ entitySlug: slug });
    expect(res.statusCode).toBe(201);
    setId = res.json().id;
    const p = (await readAsset(setId)).provenance as Record<string, unknown>;
    expect(p).toMatchObject({ referenceAssetId: candidateId, referenceVariant: "anchor_b" });
    expect(p.target).toBeUndefined();
    for (const item of p.items as { prompt: string }[]) expect(item.prompt).toContain("与参考图是同一个人");
  });

  it("把图组的某一张设为定妆照;不存在的槽位 400;清空后为 null", async () => {
    await complete(setId, ["portrait", "full_front", "full_back", "full_left", "full_right"]);
    await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${setId}/adopt`, headers: creator });
    const put = (payload: Record<string, unknown>) =>
      freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/codex/${slug}/anchor`, headers: creator, payload });
    const ok = await app.inject(await put({ assetId: setId, variant: "full_front" }));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().media.anchor).toMatchObject({ assetId: setId, variant: "full_front", url: expect.stringMatching(/full_front\.png$/) });
    // 槽位也带上文件槽位,前端作参考时原样回传
    expect(ok.json().media.slots.find((s: { slot: string }) => s.slot === "full_left")).toMatchObject({ assetId: setId, variant: "full_left" });

    const bad = await app.inject(await put({ assetId: setId, variant: "nope" }));
    expect(bad.statusCode).toBe(400);

    const cleared = await app.inject(await put({ assetId: null }));
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().media.anchor).toBeNull();
    expect((await readCard()).visual.anchor).toBeUndefined();

    await app.inject(await put({ assetId: setId, variant: "full_front" }));
  });

  it("首帧批量:近景带定妆照并追加腰部以上约束,远景不带参考", async () => {
    const shot = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "甲板" } });
    const shotId = shot.json().id;
    const vp = { shotPrompt: "@尼德·兰 握着鱼叉", motionPrompt: "抬手", origin: "template", edited: false };
    const beats = [
      { id: "beat_close", description: "@尼德·兰 握紧鱼叉", shotSize: "近景", durationMs: 6000, videoprompt: vp },
      { id: "beat_wide", description: "@尼德·兰 站在船头", shotSize: "全景", durationMs: 6000, videoprompt: vp },
    ];
    const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats } }));
    expect(save.statusCode).toBe(200);
    // 首帧口空着:批量为每拍建一个归属于它的 AI 图片节点,自动参考按景别决定(第 2A 期,画布板口径)
    const res = await app.inject({
      method: "POST", url: `/api/creator/projects/${projectId}/board/batch`, headers: creator,
      payload: { idempotencyKey: randomUUID(), kind: "frame", items: beats.map((b) => ({ shotId, beatId: b.id })) },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: "accepted", beats: 2 });
    const byBeat = new Map<string, Record<string, unknown>>();
    for (const id of res.json().assetIds) {
      const p = (await readAsset(id)).provenance as Record<string, unknown>;
      byBeat.set(p.beatId as string, p);
    }
    expect(byBeat.get("beat_close")).toMatchObject({ referenceAssetId: setId, referenceVariant: "full_front" });
    expect(byBeat.get("beat_close")!.prompt).toContain(WAIST_UP_FRAME_HINT);
    expect(byBeat.get("beat_wide")!.referenceAssetId).toBeUndefined();
    expect(byBeat.get("beat_wide")!.prompt).not.toContain(WAIST_UP_FRAME_HINT);
  });

  it("外观描述(visual.prompt):可经编辑接口改;填了图组只用它不带简介,清空回落到简介", async () => {
    const before = await codexEntity();
    const patch = (payload: Record<string, unknown>, rev: number) =>
      app.inject({ method: "PATCH", url: `/api/creator/projects/${projectId}/codex/${slug}`, headers: creator, payload: { baseRevision: rev, ...payload } });
    const r1 = await patch({ profile: "《海底两万里》里的捕鲸手,常说「看我的鱼叉」", visualPrompt: "  四十岁,红胡子,粗布水手服  " }, before.revision);
    expect(r1.statusCode).toBe(200);
    expect(r1.json().visualPrompt).toBe("四十岁,红胡子,粗布水手服");
    const promptOf = async () => {
      const res = await imageset({ entitySlug: slug, slots: ["portrait"] });
      expect(res.statusCode).toBe(201);
      return ((await readAsset(res.json().id)).provenance as { items: { prompt: string }[] }).items[0]!.prompt;
    };
    const withVisual = await promptOf();
    expect(withVisual).toContain("红胡子");
    expect(withVisual).not.toContain("海底两万里");

    const r2 = await patch({ visualPrompt: "" }, r1.json().revision);
    expect(r2.json().visualPrompt).toBe("");
    expect(await promptOf()).toContain("看我的鱼叉");
  });
});
