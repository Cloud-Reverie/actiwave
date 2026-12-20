/**
 * 接入我的 Codex(ADR-092)第二期:文字调用走创作者的电脑。
 * 选路(设置打开时默认走本机、点名、x-ai-route: platform、开关关掉、技能不允许)、0 点「自带」记账、
 * 失败不换平台模型(503 local_model,不扣点)、离线、写提示词的模型选项、「改用平台模型」的估价、本月使用。
 * 连接器用 HTTP 直接扮演:长轮询领任务、交结果。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiChannels, cAiLedger, cAiPlanFeatures, cCodexLinkDevices, cCodexLinkJobs } from "@actiwave/db";
import {
  CodexLinkActivitySchema, CodexLinkConnectSchema, CodexLinkFallbackSchema, CodexLinkRedeemResultSchema, PlanDetailSchema, type PlanDetail,
} from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { joinPlan, planId } from "./credit-fixtures";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";
import { LocalModelError } from "../src/modules/codex-link/local-text";

const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL = "codex.entity.character.profile.expand";
const PROMPT_SKILL = "shot.beat.videoprompt";
const MODELS = [
  { id: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], defaultEffort: "medium", isDefault: true },
  { id: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", efforts: ["low", "medium"], defaultEffort: "low", isDefault: false },
];
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: { id: string; headers: Record<string, string> };
let betaPlan: string, savedFeatures: string[] = [];
let projectId: string, platformModel: string, deviceToken: string;
const restores: Array<() => Promise<void>> = [];

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const plan = async (id: string) => PlanDetailSchema.parse((await app.inject({ method: "GET", url: `/api/admin/ai/plans/${id}`, headers: admin })).json());
const inputOf = (p: PlanDetail, features: string[]) => ({
  name: p.name, note: p.note, discountPermille: p.discountPermille, features,
  pools: p.pools.map((x) => ({ poolTypeId: x.poolTypeId, pointsMpt: x.pointsMpt, period: x.period, discountPermille: x.discountPermille })),
});
async function setFeatures(id: string, features: string[]) {
  const res = await app.inject({ method: "PUT", url: `/api/admin/ai/plans/${id}`, headers: admin, payload: { ...inputOf(await plan(id), features), reason: "测试:功能权限" } });
  expect(res.statusCode, res.body).toBe(200);
}
async function linkDevice(): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: { ...creator.headers, host: "studio.test" } });
  const token = /--token (cxt_\S+)/.exec(CodexLinkConnectSchema.parse(res.json()).command)![1]!;
  const redeemed = await app.inject({ method: "POST", url: "/api/codex-link/redeem", payload: {
    token, device: { name: "林夏的电脑", os: "darwin", arch: "arm64" }, codexVersion: "0.179.0", linkVersion: "0.1.0", planType: "plus", models: MODELS,
  } });
  expect(redeemed.statusCode, redeemed.body).toBe(201);
  return CodexLinkRedeemResultSchema.parse(redeemed.json()).deviceToken;
}
const run = (headers: Record<string, string> = {}) => app.inject({
  method: "POST", url: `/api/creator/projects/${projectId}/ai/${SKILL}`, headers: { ...creator.headers, ...headers },
  payload: { input: { name: "顾晚秋", profile: "雾夜码头的女侦探" } },
});
/** 扮演连接器:领一个文字任务 */
async function claim() {
  const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 1, image: 0, step: 0 } } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().job as { id: string; model: string | null; effort: string | null; payload: { instructions: string; input: string } } | null;
}
const answer = (id: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: `/api/codex-link/jobs/${id}/result`, headers: bearer(deviceToken), payload });
const savePrefs = async (payload: Record<string, unknown>) =>
  expect((await app.inject({ method: "PUT", url: "/api/creator/codex-link/prefs", headers: creator.headers, payload })).statusCode).toBe(200);
const patchSkill = (skill: string, payload: Record<string, unknown>) =>
  app.inject({ method: "PATCH", url: `/api/admin/ai/skills/${encodeURIComponent(skill)}`, headers: admin, payload });
const lastLedger = async () => (await db.select().from(cAiLedger).where(eq(cAiLedger.payerId, creator.id)).orderBy(desc(cAiLedger.acceptedAt)).limit(1))[0]!;
const jobsOf = async () => db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.userId, creator.id));

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxt_admin"), password: "password123" } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, "admin");
  await app.get(CasbinService).reload();
  const c = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxt_creator"), password: "password123" } });
  creator = { id: c.json().user.id, headers: { authorization: `Bearer ${c.json().accessToken}` } };
  expect((await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: creator.headers, payload: {} })).statusCode).toBe(201);
  await joinPlan(db, creator.id, "内测创作者");
  betaPlan = await planId(db, "内测创作者");
  savedFeatures = (await db.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, betaPlan))).map((f) => f.feature);
  await setFeatures(betaPlan, ["codex.local"]);

  for (const skill of [SKILL, PROMPT_SKILL]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  platformModel = await createModel(app, admin, { channelId: mock, upstream: "cxt-platform", modality: "chat", cost: cost.chat(1, 1), scope: "creator", name: "平台文本" });
  await setSkillModels(app, admin, SKILL, platformModel);
  await setSkillModels(app, admin, PROMPT_SKILL, platformModel);
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator.headers, payload: { title: "雾都疑云" } })).json().id;
  deviceToken = await linkDevice();
});

afterAll(async () => {
  await setFeatures(betaPlan, savedFeatures);
  for (const restore of restores) await restore();
  await truncateUsers();
  await app.close();
  await db.$client.end();
});

describe("走我的 Codex", () => {
  it("设置打开、没点名模型:交给电脑,用推荐的模型和强度;0 点,流水记「自带」和执行的电脑", async () => {
    const pending = run();
    const job = await claim();
    expect(job).toMatchObject({ model: "gpt-6.2-sol", effort: "medium" });
    expect(job!.payload.input).toContain("顾晚秋");
    expect(job!.payload.instructions.length).toBeGreaterThan(0);
    const done = await answer(job!.id, { ok: true, text: "她总在雾里等一艘不会来的船。", model: "gpt-6.2-sol", effort: "medium",
      usage: { inputTokens: 1200, cachedInputTokens: 400, outputTokens: 80, reasoningTokens: 10 }, ms: 8200 });
    expect(done.statusCode, done.body).toBe(200);
    const res = await pending;
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).toContain("她总在雾里等一艘不会来的船。");

    const row = await lastLedger();
    expect(row).toMatchObject({ skill: SKILL, modelKey: "codex-local-text", upstream: "gpt-6.2-sol", status: "settled", chargedMpt: 0, poolId: null, projectId });
    expect(row.usage).toMatchObject({ local: { device: "林夏的电脑", model: "gpt-6.2-sol", effort: "medium", ms: 8200, os: "darwin", link: "0.1.0", codex: "0.179.0" } });
    const [job2] = await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, job!.id));
    expect(job2).toMatchObject({ projectId, skill: SKILL, status: "done" });

    const mine = await app.inject({ method: "GET", url: "/api/creator/usage", headers: creator.headers });
    const item = mine.json().items.find((i: { id: string }) => i.id === row.id);
    expect(item).toMatchObject({ pool: null, local: { device: "林夏的电脑", model: "gpt-6.2-sol", effort: "medium" } });
    // 后台调用详情:执行设备(系统、连接器和 Codex 版本)和用时
    const detail = await app.inject({ method: "GET", url: `/api/admin/ai/usage/ledger/${row.id}`, headers: admin });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json()).toMatchObject({ chargedMpt: 0, local: { device: "林夏的电脑", os: "darwin", link: "0.1.0", codex: "0.179.0", ms: 8200 } });
  });

  it("设置里选的模型和强度跟着走;选的模型电脑上没有时交给 Codex 默认", async () => {
    await savePrefs({ createModel: "gpt-6.1-terra", createEffort: "high" });
    let pending = run();
    let job = await claim();
    // terra 不支持 high:强度交给 Codex 默认
    expect(job).toMatchObject({ model: "gpt-6.1-terra", effort: null });
    await answer(job!.id, { ok: true, text: "好", model: "gpt-6.1-terra", effort: "low", usage: null, ms: 10 });
    expect((await pending).statusCode).toBe(200);
    await savePrefs({ createModel: "gpt-9-gone", createEffort: "medium" });
    pending = run();
    job = await claim();
    expect(job).toMatchObject({ model: null, effort: "medium" });
    await answer(job!.id, { ok: true, text: "好", model: "gpt-6.2-sol", effort: "medium", usage: null, ms: 10 });
    expect((await pending).statusCode).toBe(200);
    await savePrefs({ createModel: null, createEffort: null });
  });

  it("电脑交回失败:503 local_model,不换平台模型,不扣点(释放,不留待核对)", async () => {
    const pending = run();
    const job = await claim();
    await answer(job!.id, { ok: false, code: "quota", message: "You've hit your usage limit" });
    const res = await pending;
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: "local_model", reason: "quota", skill: SKILL });
    expect(res.json().message).toContain("我的 Codex：你的 ChatGPT 额度用完了");
    expect(await lastLedger()).toMatchObject({ modelKey: "codex-local-text", status: "released" });
  });

  it("电脑离线:在队列里等一小会儿没人领,算离线", async () => {
    const [channel] = await db.select().from(cAiChannels).where(eq(cAiChannels.protocol, "creator-local"));
    await db.update(cAiChannels).set({ options: { ...channel!.options, offlineWaitSec: 1 } }).where(eq(cAiChannels.id, channel!.id));
    await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date(Date.now() - 10 * 60_000) }).where(eq(cCodexLinkDevices.userId, creator.id));
    try {
      const res = await run();
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: "local_model", reason: "offline" });
      expect(await lastLedger()).toMatchObject({ status: "released" });
    } finally {
      await db.update(cAiChannels).set({ options: channel!.options }).where(eq(cAiChannels.id, channel!.id));
      await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date() }).where(eq(cCodexLinkDevices.userId, creator.id));
    }
  });
});

describe("不走我的 Codex", () => {
  const platformRun = async (headers: Record<string, string> = {}) => {
    const before = (await jobsOf()).length;
    const res = await run(headers);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).toContain("echo:");
    expect((await jobsOf()).length).toBe(before);
    expect(await lastLedger()).toMatchObject({ modelKey: platformModel });
  };

  it("「改用平台模型」(x-ai-route: platform):这一次用技能的平台模型", async () => {
    await platformRun({ "x-ai-route": "platform" });
  });

  it("「创作时默认使用我的 Codex」关掉:用平台模型", async () => {
    await savePrefs({ createOn: false });
    await platformRun();
    await savePrefs({ createOn: true });
  });

  it("技能不允许使用创作者的 Codex:用平台模型;只有文字和图片技能有这个开关", async () => {
    expect((await patchSkill(SKILL, { allowCreatorLocal: false })).statusCode).toBe(200);
    const skills = (await app.inject({ method: "GET", url: "/api/admin/ai/skills", headers: admin })).json().items as { key: string; allowCreatorLocal: boolean | null }[];
    expect(skills.find((s) => s.key === SKILL)?.allowCreatorLocal).toBe(false);
    expect(skills.find((s) => s.key === "video.beat")?.allowCreatorLocal).toBeNull();
    expect(skills.find((s) => s.key === PROMPT_SKILL)?.allowCreatorLocal).toBe(true);
    await platformRun();
    expect((await patchSkill("video.beat", { allowCreatorLocal: true })).statusCode).toBe(400);
    expect((await patchSkill(SKILL, { allowCreatorLocal: true })).statusCode).toBe(200);
  });

  it("点名「我的 Codex」但用不了:不换平台模型,说明原因(400)", async () => {
    const llm = app.get(LlmService);
    await savePrefs({ createOn: false });
    // 点名时开关关着也走本机
    const candidates = await llm.chatCandidates(SKILL, { modelKey: "codex-local-text", userId: creator.id });
    expect(candidates.map((c) => c.modelKey)).toEqual(["codex-local-text"]);
    await savePrefs({ createOn: true });
    expect((await patchSkill(SKILL, { allowCreatorLocal: false })).statusCode).toBe(200);
    const err = await llm.chatCandidates(SKILL, { modelKey: "codex-local-text", userId: creator.id }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalModelError);
    expect((err as LocalModelError).getStatus()).toBe(400);
    expect((err as LocalModelError).getResponse()).toMatchObject({ code: "local_model", reason: "disabled" });
    expect((await patchSkill(SKILL, { allowCreatorLocal: true })).statusCode).toBe(200);
    // 小秘书发起的调用:这一期不走本机,点名的当作没点名
    const assistant = await llm.chatCandidates(SKILL, { modelKey: "codex-local-text", userId: creator.id, origin: "assistant" });
    expect(assistant.map((c) => c.modelKey)).toEqual([platformModel]);
  });
});

describe("创作端的选项和说明", () => {
  it("写提示词的模型选项:「我的 Codex（本机）」排第一,0 点;用不了时标原因", async () => {
    const list = async () => (await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator.headers })).json().items as
      { key: string; label: string; estimateMpt: number | null; offline?: boolean; local?: { device: string | null; online: boolean; problem: string | null } }[];
    const [first] = await list();
    expect(first).toMatchObject({ key: "codex-local-text", label: "我的 Codex（本机）", estimateMpt: 0, local: { device: "林夏的电脑", online: true, problem: null } });
    expect(first!.offline).toBeUndefined();
    expect((await patchSkill(PROMPT_SKILL, { allowCreatorLocal: false })).statusCode).toBe(200);
    expect((await list())[0]).toMatchObject({ key: "codex-local-text", offline: true, local: { problem: "写提示词现在不能使用「我的 Codex」，请换一个模型" } });
    expect((await patchSkill(PROMPT_SKILL, { allowCreatorLocal: true })).statusCode).toBe(200);
  });

  it("「改用平台模型」的估价:这个技能现在默认的平台模型", async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/codex-link/fallback?skill=${encodeURIComponent(SKILL)}`, headers: creator.headers });
    expect(res.statusCode, res.body).toBe(200);
    const body = CodexLinkFallbackSchema.parse(res.json());
    expect(body.model).toMatchObject({ name: "平台文本" });
    expect(body.model!.estimateMpt).toBeGreaterThan(0);
  });

  it("本月使用:完成的按种类数、平均用时;没成功的按原因分;最近任务带作品", async () => {
    const res = await app.inject({ method: "GET", url: "/api/creator/codex-link/activity", headers: creator.headers });
    expect(res.statusCode, res.body).toBe(200);
    const a = CodexLinkActivitySchema.parse(res.json());
    expect(a.month.text).toBe(3);
    expect(a.month.textAvgMs).not.toBeNull();
    expect(a.month.image).toBe(0);
    expect(a.month.failedBy).toEqual({ quota: 1, offline: 1 });
    expect(a.month.failed).toBe(2);
    expect(a.recent[0]).toMatchObject({ kind: "text", skill: SKILL, project: { id: projectId, title: "雾都疑云" } });
    expect(a.recent.length).toBeLessThanOrEqual(8);
  });

  it("走本机的调用不占平台的生成并发名额", async () => {
    const llm = app.get(LlmService);
    const releases = await Promise.all(Array.from({ length: 6 }, () => llm.textSlot(SKILL, { userId: creator.id })));
    releases.forEach((release) => release());
  });

  it("断开以后:设置打开也用平台模型", async () => {
    expect((await app.inject({ method: "DELETE", url: "/api/creator/codex-link/device", headers: creator.headers })).statusCode).toBe(200);
    const before = (await jobsOf()).length;
    const res = await run();
    expect(res.statusCode, res.body).toBe(200);
    expect((await jobsOf()).length).toBe(before);
    const devices = await db.select().from(cCodexLinkDevices).where(and(eq(cCodexLinkDevices.userId, creator.id), isNull(cCodexLinkDevices.revokedAt)));
    expect(devices).toHaveLength(0);
  });

  it("套餐关掉功能:连过电脑的创作者,选项还在(作品还选着它时显示原因);没连过的看不到", async () => {
    await setFeatures(betaPlan, []);
    const items = (await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator.headers })).json().items as { key: string; local?: { problem: string | null } }[];
    expect(items[0]).toMatchObject({ key: "codex-local-text", offline: true, local: { problem: "你的套餐已不包含「自带模型」，请换一个模型" } });
    const other = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxt_other"), password: "password123" } });
    const headers = { authorization: `Bearer ${other.json().accessToken}` };
    expect((await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers, payload: {} })).statusCode).toBe(201);
    const theirs = (await app.inject({ method: "GET", url: "/api/creator/text-models", headers })).json().items as { key: string }[];
    expect(theirs.map((m) => m.key)).not.toContain("codex-local-text");
    await setFeatures(betaPlan, ["codex.local"]);
  });
});
