import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssets, cCodexEntities, cGenerationExecutions } from "@actiwave/db";
import { createStorage } from "@actiwave/storage";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { AssetInfoSchema, CodexGenerateResultSchema, CodexImagesSchema, type CodexGenerateInput } from "@actiwave/api";
import { createTestApp } from "./app";
import { freshEditRequest, saveShot, truncateUsers, uniqueUsername } from "./helpers";
import { finishImage } from "./finish-image";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";
import { WAIST_UP_FRAME_HINT } from "../src/modules/assets/frame-prompt";
import { cost, createChannel, createModel, setSkillModels } from "./ai-fixtures";

/**
 * 设定图(ADR-098):出一轮、补角度、一次给多个人物定长相是同一个接口,先出好的自动用上,换哪张当场生效;
 * 其他角度照着定妆照画,近景首帧也带它;每一格有自己的提示词、模型和张数。出图任务不跑 agent,测试里直接走完成的那一步。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let projectId: string;
let ned: string, conseil: string, sea: string;
let image: string, pickable: string, hidden: string;
const CHARACTER = "codex.entity.character.imageset.generate";
/** 写提示词的假模型收到的请求和要回的话 */
let asked = "";
let reply = "";
let beforeReply: () => Promise<void> = async () => {};
class Writer extends MockProvider {
  override async chat(req: ChatRequest) {
    asked = messageText(req.messages.find((m) => m.role === "user")!.content);
    await beforeReply();
    return { content: reply, usage: { promptTokens: 10, completionTokens: 10 } };
  }
}

const url = (path: string) => `/api/creator/projects/${projectId}/${path}`;
const generate = (payload: Partial<CodexGenerateInput>, headers = creator) =>
  app.inject({ method: "POST", url: url("codex/images"), headers, payload: { idempotencyKey: randomUUID(), ...payload } });
/** 受理并返回素材 id */
async function accept(items: Array<{ entity: string; slot: string }>, extra: Partial<CodexGenerateInput> = {}): Promise<string[]> {
  const r = await generate({ items, ...extra });
  expect(r.statusCode, r.body).toBe(200);
  const res = CodexGenerateResultSchema.parse(r.json());
  if (res.status !== "accepted") throw new Error("没有受理");
  return res.assetIds;
}
const images = async (slug: string) => {
  const r = await app.inject({ method: "GET", url: url(`codex/${slug}/images`), headers: creator });
  expect(r.statusCode, r.body).toBe(200);
  return CodexImagesSchema.parse(r.json());
};
const slotOf = async (slug: string, slot: string) => (await images(slug)).slots.find((s) => s.slot === slot)!;
const listed = async (slug: string) => (await app.inject({ method: "GET", url: url("codex"), headers: creator })).json().entities.find((e: { slug: string }) => e.slug === slug);
const visualOf = async (slug: string) =>
  ((await db.select().from(cCodexEntities).where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug))))[0]!.doc as
    { visual: { anchor?: { assetId: string; variant?: string }; slots: Array<{ slot: string; asset: { assetId: string; variant?: string } }>; gen?: Record<string, unknown> } }).visual;
const asset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;
const provenance = async (id: string) => (await asset(id)).provenance as Record<string, any>;
const patch = async (slug: string, payload: Record<string, unknown>) =>
  app.inject({ method: "PATCH", url: url(`codex/${slug}`), headers: creator, payload: { baseRevision: (await listed(slug)).revision, ...payload } });
const setSlot = async (slug: string, payload: Record<string, unknown>) => app.inject(await freshEditRequest(app, { method: "PUT", url: url(`codex/${slug}/slots`), headers: creator, payload }));

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async (role: "admin" | "creator") => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`look_${role}`), password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    return { authorization: `Bearer ${r.json().accessToken}` };
  };
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  await app.get(CasbinService).reload();
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const model = (name: string, scope: "creator" | "internal") => createModel(app, admin, { channelId: mock, upstream: `${name}-${randomUUID()}`, name, modality: "image", cost: cost.image(25), scope });
  image = await model("默认出图", "internal");
  pickable = await model("细节更好", "creator");
  hidden = await model("没开放", "internal");
  await setSkillModels(app, admin, CHARACTER, [image, pickable, hidden]);
  for (const skill of ["codex.entity.scene.imageset.generate", "shot.beat.frame"]) await setSkillModels(app, admin, skill, image);
  const chat = await createModel(app, admin, { channelId: mock, upstream: "look-chat", modality: "chat", cost: cost.chat(1, 1) });
  await setSkillModels(app, admin, "codex.entity.imageprompt", chat);
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(() => new Writer());

  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "海底" } })).json().id;
  const add = async (type: string, name: string) => (await app.inject({ method: "POST", url: url("codex"), headers: creator, payload: { type, name } })).json().slug as string;
  ned = await add("character", "尼德·兰");
  conseil = await add("character", "康塞尔");
  sea = await add("scene", "海面");
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

describe("设定图(ADR-098)", () => {
  let first: string[];

  it("先要汇总:每个人物两张,估点数;出不了的写明原因,不受理", async () => {
    const r = await generate({ preview: true, items: [{ entity: ned, slot: "anchor" }, { entity: conseil, slot: "anchor" }, { entity: ned, slot: "full_front" }, { entity: sea, slot: "establishing" }] });
    expect(r.statusCode, r.body).toBe(200);
    const sum = CodexGenerateResultSchema.parse(r.json());
    if (sum.status !== "summary") throw new Error("不是汇总");
    expect(sum.items.map((i) => [i.name, i.slot, i.amount, i.problem ?? null])).toEqual([
      ["尼德·兰", "anchor", 2, null], ["康塞尔", "anchor", 2, null], ["尼德·兰", "full_front", 0, "先定好长相，再出其他角度"], ["海面", "establishing", 2, null],
    ]);
    expect(sum.items[0]!.estimateMpt).toBeGreaterThan(0);
    expect(sum.items[2]!.estimateMpt).toBeNull();
    expect(sum.totalMpt).toBe(sum.items.reduce((n, i) => n + (i.estimateMpt ?? 0), 0));
    expect(await db.select().from(cAssets).where(eq(cAssets.projectId, projectId))).toHaveLength(0);
  });

  it("受理:一张图一个任务,半身 4:5、不带参考;同一个键重发不重复受理;列表说正在出", async () => {
    const key = randomUUID();
    first = await accept([{ entity: ned, slot: "anchor" }, { entity: sea, slot: "establishing" }], { idempotencyKey: key });
    expect(first).toHaveLength(4);
    const again = await generate({ idempotencyKey: key, items: [{ entity: ned, slot: "anchor" }, { entity: sea, slot: "establishing" }] });
    expect(again.json()).toMatchObject({ status: "accepted", replayed: true, assetIds: expect.arrayContaining(first) });
    expect(again.json().assetIds).toHaveLength(4);
    const p = await provenance(first[0]!);
    expect(p).toMatchObject({ entitySlug: ned, slot: "anchor", width: 1024, height: 1280, candidate: 1, candidates: 2, skill: CHARACTER });
    expect(p.prompt).toContain("腰部以下(腿、脚)不入画");
    expect(p.referenceAssetId).toBeUndefined();
    expect((await listed(ned)).drawing).toEqual(["anchor"]);
    expect((await listed(conseil)).drawing ?? []).toEqual([]);
    expect(await db.select().from(cAiLedger).where(inArray(cAiLedger.callId, (await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.projectId, projectId))).map((r) => r.id)))).toHaveLength(4);
  });

  it("先出好的那张自动用上、进素材库;后出好的不抢;玩家看到的人物图就是它", async () => {
    const before = (await listed(ned)).revision;
    await finishImage(db, storage, first[1]!);
    expect((await visualOf(ned)).anchor).toEqual({ assetId: first[1] });
    expect((await listed(ned)).revision).toBe(before + 1);
    expect(await asset(first[1]!)).toMatchObject({ adopted: true, displayName: "定妆照·尼德·兰" });
    await finishImage(db, storage, first[0]!);
    expect((await visualOf(ned)).anchor).toEqual({ assetId: first[1] });
    expect((await asset(first[0]!)).adopted).toBe(false);
    await finishImage(db, storage, first[2]!, "内容审核没通过");
    await finishImage(db, storage, first[3]!);
    expect((await visualOf(sea)).slots).toEqual([{ slot: "establishing", asset: { assetId: first[3] } }]);

    const slot = await slotOf(ned, "anchor");
    expect(slot.rounds).toHaveLength(1);
    expect(slot.rounds[0]!.candidates.map((c) => [c.assetId, c.variant, c.status, Boolean(c.url)])).toEqual([[first[0], null, "ready", true], [first[1], null, "ready", true]]);
    expect((await slotOf(sea, "establishing")).rounds[0]!.candidates[0]).toMatchObject({ status: "failed", error: expect.stringContaining("内容审核没通过") });
    const play = (await app.inject({ method: "GET", url: url("playdata"), headers: creator })).json();
    expect(play.codex.find((e: { id: string }) => e.id === ned)).toMatchObject({ portraitUrl: expect.any(String), fullFrontUrl: expect.any(String) });
  });

  it("点另一张:当场换上、进素材库;老的采纳接口不管设定图;不存在的格子 400;清空后为 null", async () => {
    const r = await setSlot(ned, { slot: "anchor", assetId: first[0] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().media.anchor).toMatchObject({ assetId: first[0], variant: null, url: expect.any(String) });
    expect((await asset(first[0]!)).adopted).toBe(true);
    const adopt = await app.inject({ method: "POST", url: url(`assets/${first[1]}/adopt`), headers: creator });
    expect(adopt.statusCode).toBe(400);
    expect(adopt.json().message).toContain("人物与场景");
    expect((await setSlot(ned, { slot: "establishing", assetId: first[0] })).statusCode).toBe(400);
    expect((await setSlot(ned, { slot: "anchor", assetId: randomUUID() })).statusCode).toBe(400);
    const cleared = await setSlot(ned, { slot: "anchor", assetId: null });
    expect(cleared.json().media.anchor).toBeNull();
    expect((await setSlot(ned, { slot: "anchor", assetId: first[0] })).statusCode).toBe(200);
  });

  it("有定妆照后补其他角度:每个角度一张,照着它画;没定长相的人物整批里跳过,全都出不了时 400", async () => {
    const r = await generate({ items: [{ entity: ned, slot: "full_front" }, { entity: ned, slot: "full_left" }, { entity: conseil, slot: "portrait" }] });
    expect(r.json()).toMatchObject({ status: "accepted", skipped: [{ entity: conseil, slot: "portrait", reason: "先定好长相，再出其他角度" }] });
    const ids = r.json().assetIds as string[];
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      const p = await provenance(id);
      expect(p).toMatchObject({ referenceAssetId: first[0], width: 1024, height: 1536 });
      expect(p.prompt).toContain("与参考图是同一个人");
      await finishImage(db, storage, id);
    }
    expect((await visualOf(ned)).slots.map((s) => s.slot).sort()).toEqual(["full_front", "full_left"]);
    const none = await generate({ items: [{ entity: conseil, slot: "portrait" }] });
    expect(none.statusCode).toBe(400);
    expect(none.json().message).toBe("先定好长相，再出其他角度");
    for (const items of [[{ entity: "nobody", slot: "anchor" }], [{ entity: sea, slot: "anchor" }], [{ entity: ned, slot: "anchor" }, { entity: ned, slot: "anchor" }]])
      expect((await generate({ items })).statusCode).toBe(400);
    expect((await generate({ items: [{ entity: ned, slot: "anchor" }] }, other)).statusCode).toBe(404);
  });

  it("用在哪里:近景的拍带定妆照出首帧,远景不带;弹框列出来的就是这些拍", async () => {
    const shotId = (await app.inject({ method: "POST", url: url("shots"), headers: creator, payload: { title: "甲板" } })).json().id;
    const beats = [
      { id: "beat_close", description: "@尼德·兰 握紧鱼叉", shotSize: "近景", durationMs: 6000 },
      { id: "beat_wide", description: "@尼德·兰 站在船头", shotSize: "全景", durationMs: 6000 },
    ];
    expect((await saveShot(app, { url: url(`shots/${shotId}`), headers: creator, payload: { beats } })).statusCode).toBe(200);
    expect((await images(ned)).uses).toEqual([{ slot: "anchor", shotId, title: "甲板", beats: 1, firstBeatId: "beat_close" }]);
    const res = await app.inject({ method: "POST", url: url("board/batch"), headers: creator, payload: { idempotencyKey: randomUUID(), kind: "frame", items: beats.map((b) => ({ shotId, beatId: b.id })) } });
    expect(res.json(), res.body).toMatchObject({ status: "accepted", beats: 2 });
    const byBeat = new Map<string, Record<string, any>>();
    for (const id of res.json().assetIds) { const p = await provenance(id); byBeat.set(p.beatId, p); }
    expect(byBeat.get("beat_close")).toMatchObject({ referenceAssetId: first[0] });
    expect(byBeat.get("beat_close")!.prompt).toContain(WAIST_UP_FRAME_HINT);
    expect(byBeat.get("beat_wide")!.referenceAssetId).toBeUndefined();
    expect(byBeat.get("beat_wide")!.prompt).not.toContain(WAIST_UP_FRAME_HINT);
  });

  it("提示词跟随档案:填了外观只用它,不带简介;清空后回落到简介", async () => {
    expect((await patch(ned, { profile: "《海底两万里》里的捕鲸手,常说「看我的鱼叉」", visualPrompt: "  四十岁,红胡子,粗布水手服  " })).statusCode).toBe(200);
    const withLook = (await slotOf(ned, "anchor")).followText;
    expect(withLook).toContain("红胡子");
    expect(withLook).not.toContain("海底两万里");
    const [id] = await accept([{ entity: ned, slot: "anchor" }], { count: 1 });
    expect((await provenance(id!)).prompt).toBe(withLook);
    expect((await patch(ned, { visualPrompt: "" })).statusCode).toBe(200);
    expect((await slotOf(ned, "anchor")).followText).toContain("看我的鱼叉");
  });

  it("每一格自己的设置:改过的提示词原样发、补上同一个人;点名的模型要开放;一轮几张;清掉回到跟随", async () => {
    const mine = { src: "mine" as const, text: "侧身回头,海风吹起衣角", writtenAt: new Date().toISOString() };
    const r = await patch(ned, { gen: { full_right: { prompt: mine, modelKey: pickable, count: 3 } } });
    expect(r.statusCode, r.body).toBe(200);
    expect(await slotOf(ned, "full_right")).toMatchObject({ prompt: mine, modelKey: pickable, count: 3 });
    const ids = await accept([{ entity: ned, slot: "full_right" }]);
    expect(ids).toHaveLength(3);
    const p = await provenance(ids[0]!);
    expect(p).toMatchObject({ modelKey: pickable });
    expect(p.prompt.startsWith("侧身回头,海风吹起衣角")).toBe(true);
    expect(p.prompt).toContain("与参考图是同一个人");

    await patch(ned, { gen: { full_right: { modelKey: hidden } } });
    const bad = await generate({ items: [{ entity: ned, slot: "full_right" }] });
    expect(bad.statusCode).toBe(400);
    expect((await slotOf(ned, "full_right")).prompt).toBeNull();
    await patch(ned, { gen: { full_right: null } });
    expect((await visualOf(ned)).gen).toBeUndefined();
    const models = (await app.inject({ method: "GET", url: "/api/creator/image-models?type=character", headers: creator })).json().items as Array<{ key: string }>;
    expect(models.map((m) => m.key)).toEqual(expect.arrayContaining([image, pickable]));
    expect(models.map((m) => m.key)).not.toContain(hidden);
  });

  it("AI 写提示词:读档案,写好存到这一格并记下档案的指纹;等的时候被改过就不覆盖", async () => {
    await patch(ned, { visualPrompt: "四十岁,红胡子" });
    const write = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: url(`codex/${ned}/prompt-write`), headers: creator, payload: { writeId: randomUUID(), slot: "anchor", mode: "write", ...payload } });
    expect((await write({ mode: "polish" })).statusCode).toBe(400);
    reply = "一位红胡子的水手,半身,纯白色背景";
    const r = await write({});
    expect(r.json(), r.body).toMatchObject({ status: "applied", text: reply });
    expect(asked).toContain("四十岁,红胡子");
    const slot = await slotOf(ned, "anchor");
    expect(slot.prompt).toMatchObject({ src: "ai", text: reply, basis: slot.basis });
    await patch(ned, { visualPrompt: "四十岁,红胡子,左脸有疤" });
    const changed = await slotOf(ned, "anchor");
    expect(changed.prompt!.src === "ai" && changed.prompt!.basis).not.toBe(changed.basis);

    beforeReply = async () => { await patch(ned, { gen: { anchor: { prompt: { src: "mine", text: "我自己写的", writtenAt: new Date().toISOString() } } } }); };
    const late = await write({});
    beforeReply = async () => {};
    expect(late.json()).toEqual({ status: "conflict", text: reply });
    expect((await slotOf(ned, "anchor")).prompt).toMatchObject({ src: "mine", text: "我自己写的" });
  });

  it("以前的图组照样能换上:一组一轮,里面的一张带 variant;改编复制来的没有提示词也读得出来(P-109)", async () => {
    const id = randomUUID();
    const key = `${projectId}/tmp/${id}`;
    for (const slot of ["portrait", "full_back"]) await storage.put(`${key}/${slot}.png`, new Uint8Array([1]));
    await db.insert(cAssets).values({ id, projectId, kind: "image", source: "ai", status: "ready", storageKey: key,
      provenance: { entitySlug: conseil, items: ["portrait", "full_back"].map((slot) => ({ slot, ext: "png", storageKey: `${key}/${slot}.png` })) } });
    expect((await slotOf(conseil, "full_back")).rounds.map((r) => r.candidates.map((c) => [c.assetId, c.variant]))).toEqual([[[id, "full_back"]]]);
    // 图组的一张也能当定妆照
    const r = await setSlot(conseil, { slot: "anchor", assetId: id, variant: "portrait" });
    expect(r.json().media.anchor).toMatchObject({ assetId: id, variant: "portrait", url: expect.stringMatching(/portrait\.png$/) });
    expect((await setSlot(conseil, { slot: "anchor", assetId: id, variant: "nope" })).statusCode).toBe(400);
    const [angle] = await accept([{ entity: conseil, slot: "full_front" }]);
    expect(await provenance(angle!)).toMatchObject({ referenceAssetId: id, referenceVariant: "portrait" });
    const info = AssetInfoSchema.parse((await app.inject({ method: "GET", url: url(`assets/${id}`), headers: creator })).json());
    expect(info.items?.map((i) => [i.slot, i.prompt, Boolean(i.url)])).toEqual([["portrait", "", true], ["full_back", "", true]]);
  });

  it("定妆照用不了时不拿它当参考:说明原因,不画出另一个人", async () => {
    await db.update(cAssets).set({ status: "failed", adopted: false }).where(eq(cAssets.id, first[0]!));
    const r = await generate({ items: [{ entity: ned, slot: "portrait" }] });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toBe("定妆照现在用不了，先换一张");
    await db.update(cAssets).set({ status: "ready", adopted: true }).where(eq(cAssets.id, first[0]!));
  });
});
