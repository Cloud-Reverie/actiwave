/**
 * 后台「技能」(ADR-083):技能清单在代码,后台配模型顺序、默认模型、创作者能否自选、文本技能的参数和提示词。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { SKILL_CATALOG, type AiSkillInfo } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { cost, createChannel, createModel, snapshotSkill } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { SKILLS } from "../src/modules/llm/skills";

const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let chatA: string, chatB: string, chatInner: string, video: string, videoOther: string;
const restores: Array<() => Promise<void>> = [];
const SKILLS_TOUCHED = ["work.translate", "shot.beat.videoprompt", "video.beat"];

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const role of ["admin", "creator"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`skills_${role}`), password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    await app.get(CasbinService).reload();
    if (role === "admin") admin = { authorization: `Bearer ${r.json().accessToken}` };
    else creator = { authorization: `Bearer ${r.json().accessToken}` };
  }
  for (const skill of SKILLS_TOUCHED) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  chatA = await createModel(app, admin, { channelId: mock, upstream: "skills-a", modality: "chat", cost: cost.chat(1, 1), scope: "creator", name: "文本 A" });
  chatB = await createModel(app, admin, { channelId: mock, upstream: "skills-b", modality: "chat", cost: cost.chat(1, 1), scope: "creator", name: "文本 B" });
  chatInner = await createModel(app, admin, { channelId: mock, upstream: "skills-inner", modality: "chat", cost: cost.chat(1, 1), name: "文本内部" });
  video = await createModel(app, admin, { channelId: mock, upstream: "skills-video", modality: "video", cost: cost.clip({ "6s": 100, "10s": 200 }), scope: "creator" });
  videoOther = await createModel(app, admin, { channelId: mock, upstream: "skills-video-2", modality: "video", cost: cost.clip({ "6s": 100, "10s": 200 }), scope: "creator" });
});

afterAll(async () => {
  for (const restore of restores) await restore();
  await app.close();
  await db.$client.end();
});

const list = async () => {
  const r = await app.inject({ method: "GET", url: "/api/admin/ai/skills", headers: admin });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().items as AiSkillInfo[];
};
const skill = async (key: string) => (await list()).find((s) => s.key === key)!;
const patch = (key: string, payload: Record<string, unknown>, headers = admin) =>
  app.inject({ method: "PATCH", url: `/api/admin/ai/skills/${encodeURIComponent(key)}`, headers, payload });

describe("技能清单", () => {
  it("列出代码清单里的全部技能,按清单顺序;只有管理员能看能改", async () => {
    const items = await list();
    expect(items.map((s) => s.key)).toEqual(SKILL_CATALOG.map((s) => s.key));
    const translate = items.find((s) => s.key === "work.translate")!;
    expect(translate).toMatchObject({ label: "作品翻译", category: "text", modality: "chat", creatorPick: false });
    expect(translate.params).toMatchObject({ defaultMaxTokens: SKILLS["work.translate"]!.maxTokens });
    expect(translate.prompt?.vars.length).toBeGreaterThan(0);
    expect(items.find((s) => s.key === "video.beat")).toMatchObject({ params: null, prompt: null, creatorPick: true });
    // 小秘书的对话轮(ADR-086)和整理对话(ADR-093)都已经接入
    expect(items.find((s) => s.key === "assistant.chat")?.pending ?? null).toBeNull();
    expect(items.find((s) => s.key === "assistant.util")?.pending ?? null).toBeNull();
    expect((await app.inject({ method: "GET", url: "/api/admin/ai/skills", headers: creator })).statusCode).toBe(403);
    expect((await patch("work.translate", { creatorChoice: false }, creator)).statusCode).toBe(403);
    expect((await patch("no.such.skill", { creatorChoice: false })).statusCode).toBe(404);
  });
});

describe("模型顺序和默认模型", () => {
  it("整串替换;默认模型要一起给、在顺序里、没下线;模态要对;不能重复", async () => {
    expect((await patch("work.translate", { models: [chatA, chatB] })).statusCode).toBe(400); // 没给默认
    expect((await patch("work.translate", { models: [chatA, chatB], defaultModel: chatInner })).statusCode).toBe(400);
    expect((await patch("work.translate", { models: [chatA, chatA], defaultModel: chatA })).statusCode).toBe(400);
    expect((await patch("work.translate", { models: [chatA, video], defaultModel: chatA })).statusCode).toBe(400);
    expect((await patch("work.translate", { models: ["no-such-model"], defaultModel: "no-such-model" })).statusCode).toBe(400);
    const ok = await patch("work.translate", { models: [chatA, chatB, chatInner], defaultModel: chatB });
    expect(ok.statusCode, ok.body).toBe(200);
    const s = await skill("work.translate");
    expect(s.models.map((m) => m.key)).toEqual([chatA, chatB, chatInner]); // 「设为默认」不改列表顺序
    expect(s.defaultModel).toBe(chatB);
    expect(s.models[0]).toMatchObject({ name: "文本 A", channelName: expect.any(String), scope: "creator", usable: true, offline: false });
    // 清空顺序:默认也要给 null
    expect((await patch("work.translate", { models: [], defaultModel: null })).statusCode).toBe(200);
    expect(await skill("work.translate")).toMatchObject({ models: [], defaultModel: null });
  });

  it("在技能顺序里的模型不能删;做默认的模型不能下线;模型页列出它在哪些技能里", async () => {
    expect((await patch("work.translate", { models: [chatA, chatB], defaultModel: chatA })).statusCode).toBe(200);
    const models = (await app.inject({ method: "GET", url: "/api/admin/ai/models", headers: admin })).json().items as Array<{ key: string; skills: string[]; defaultFor: string[] }>;
    expect(models.find((m) => m.key === chatA)).toMatchObject({ skills: expect.arrayContaining(["work.translate"]), defaultFor: expect.arrayContaining(["work.translate"]) });
    expect(models.find((m) => m.key === chatB)!.defaultFor).not.toContain("work.translate");
    const offline = await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${chatA}`, headers: admin, payload: { scope: "offline" } });
    expect(offline.statusCode).toBe(400);
    expect(offline.json().message).toContain("作品翻译");
    const del = await app.inject({ method: "DELETE", url: `/api/admin/ai/models/${chatB}`, headers: admin });
    expect(del.statusCode).toBeGreaterThanOrEqual(400);
    expect(del.json().message).toContain("作品翻译");
    // 不是默认的可以下线:顺序里还在,标成已下线
    expect((await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${chatB}`, headers: admin, payload: { scope: "offline" } })).statusCode).toBe(200);
    expect((await skill("work.translate")).models.find((m) => m.key === chatB)).toMatchObject({ offline: true, usable: false });
    expect((await patch("work.translate", { models: [chatA, chatB], defaultModel: chatB })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${chatB}`, headers: admin, payload: { scope: "creator" } })).statusCode).toBe(200);
  });
});

describe("创作者自选", () => {
  it("选择器只列技能顺序里的:默认排第一,再是开放给创作者的;关掉自选只剩默认", async () => {
    expect((await patch("video.beat", { models: [video, videoOther], defaultModel: videoOther })).statusCode).toBe(200);
    const pick = async () => ((await app.inject({ method: "GET", url: "/api/creator/video-models", headers: creator })).json().items as Array<{ key: string; isDefault: boolean }>);
    expect((await pick()).map((m) => [m.key, m.isDefault])).toEqual([[videoOther, true], [video, false]]);
    expect((await patch("video.beat", { creatorChoice: false })).statusCode).toBe(200);
    expect((await pick()).map((m) => m.key)).toEqual([videoOther]);
    expect((await skill("video.beat")).creatorChoice).toBe(false);
    expect((await patch("video.beat", { creatorChoice: true })).statusCode).toBe(200);
  });

  it("写提示词的文本模型:内部模型只有做默认时才出现在选择器里", async () => {
    expect((await patch("shot.beat.videoprompt", { models: [chatInner, chatA], defaultModel: chatInner })).statusCode).toBe(200);
    const items = (await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator })).json().items as Array<{ key: string; isDefault: boolean }>;
    expect(items.map((m) => [m.key, m.isDefault])).toEqual([[chatInner, true], [chatA, false]]);
  });
});

describe("参数和提示词", () => {
  it("参数只给文本技能;等于代码默认的存空;null 还原", async () => {
    const def = SKILLS["work.translate"]!;
    expect((await patch("video.beat", { maxTokens: 100 })).statusCode).toBe(400);
    expect((await patch("work.translate", { maxTokens: 10 })).statusCode).toBe(400); // 最少 16
    expect((await patch("work.translate", { maxTokens: 3000, temperature: def.temperature })).statusCode).toBe(200);
    expect((await skill("work.translate")).params).toMatchObject({ maxTokens: 3000, temperature: null });
    expect((await patch("work.translate", { maxTokens: null })).statusCode).toBe(200);
    expect((await skill("work.translate")).params).toMatchObject({ maxTokens: null, defaultMaxTokens: def.maxTokens });
  });

  it("提示词只给能改提示词的技能;改过的项数按和代码默认的真实差异算;全给 null 还原", async () => {
    expect((await patch("video.beat", { prompt: { systemOutput: "x" } })).statusCode).toBe(400);
    const def = SKILLS["work.translate"]!;
    expect((await patch("work.translate", { prompt: { systemOutput: "只输出译文", userTemplate: def.userTemplate } })).statusCode).toBe(200);
    const s = await skill("work.translate");
    expect(s.prompt).toMatchObject({ systemOutput: "只输出译文", userTemplate: def.userTemplate });
    expect(Object.entries(s.prompt!.overridden).filter(([, v]) => v).map(([k]) => k)).toEqual(["systemOutput"]);
    const reset = { systemBackground: null, systemOutput: null, systemForbidden: null, jsonFieldDescs: null, examplePos: null, exampleNeg: null, userTemplate: null, format: null };
    expect((await patch("work.translate", { prompt: reset })).statusCode).toBe(200);
    expect(Object.values((await skill("work.translate")).prompt!.overridden).some(Boolean)).toBe(false);
  });
});
