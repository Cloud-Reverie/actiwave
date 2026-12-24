/**
 * 接入我的 Codex(ADR-092)第四期:小秘书的对话交给创作者的电脑。
 * 默认开着时每一步排一个 step 任务,连接器按约定的 JSON 交回「对创作者说的话」和「要调用的平台工具」,
 * 工具照常由平台执行;0 点「自带」记账;电脑不在线时这一轮停下来(local_offline),不换平台模型,
 * 创作者把这个对话切到平台模型后接着跑;对话点名我的 Codex 却用不了时说明原因;默认关掉时按平台模型。
 * 小秘书发起的出首帧、补翻跟着对话:卡上 0 点、写着哪台电脑,可以「改用平台模型」(按平台的预估),确认后照选的走。
 * 连接器用 HTTP 直接扮演。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiChannels, cAiLedger, cAiPlanFeatures, cAssets, cAssistantControl, cCodexLinkDevices, cCodexLinkJobs, cGenerationExecutions, cProjects } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantRunSchema, AssistantStatusSchema, AssistantThreadDetailSchema, CodexLinkConnectSchema, CodexLinkRedeemResultSchema, PlanDetailSchema, type AssistantRun, type PlanDetail } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { joinPlan, planId, resetControl } from "./credit-fixtures";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { STEP_SCHEMA } from "../src/modules/codex-link/local-assistant";

const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL = "assistant.chat";
const MODELS = [
  { id: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], defaultEffort: "medium", isDefault: true },
  { id: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", efforts: ["low", "medium"], defaultEffort: "low", isDefault: false },
];
let app: NestFastifyApplication;
let admin: Record<string, string>;
let creator: { id: string; headers: Record<string, string> };
let betaPlan: string, savedFeatures: string[] = [];
let projectId: string, deviceToken: string;
let restoreSkill: () => Promise<void>;
const restores: Array<() => Promise<void>> = [];
/** 平台假模型的脚本 */
let script: (call: ScriptedCall) => ScriptedReply;

const work = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "海边灯塔里,守夜人等一艘不会回来的船" },
  codex: [{ type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "花白头发,旧棉袄" } }],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔", dialogue: [{ id: "l1", speaker: "老周", text: "今晚有雾。" }] }] },
    { id: "dawn", title: "天亮", beats: [{ description: "雾散了,海上空无一物" }] },
  ],
});

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const api = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: Record<string, unknown>, headers = creator.headers) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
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
/** 扮演连接器:领一个小秘书的步骤任务 */
async function claim() {
  const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 0, image: 0, step: 1 } } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().job as { id: string; kind: string; skill: string; model: string | null; effort: string | null;
    payload: { instructions: string; input: string; outputSchema: Record<string, unknown> | null } } | null;
}
const answer = (id: string, reply: string, toolCalls: Array<{ name: string; args: Record<string, unknown> }> = []) =>
  app.inject({ method: "POST", url: `/api/codex-link/jobs/${id}/result`, headers: bearer(deviceToken), payload: {
    ok: true, text: JSON.stringify({ reply, tool_calls: toolCalls.map((c) => ({ name: c.name, arguments_json: JSON.stringify(c.args) })) }),
    model: "gpt-6.1-terra", effort: "low", usage: { inputTokens: 1200, cachedInputTokens: 200, outputTokens: 80, reasoningTokens: 10 }, ms: 5200,
  } });
const newThread = async () => {
  const r = await api("POST", "creator/assistant/threads", { projectId });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};
const say = (threadId: string, text?: string, cue?: Record<string, unknown>) =>
  api("POST", `creator/assistant/threads/${threadId}/runs`, text === undefined ? {} : { text, ...(cue ? { cue } : {}) });
/** 等这一轮结束 */
async function settled(runId: string): Promise<AssistantRun> {
  for (let i = 0; i < 200; i++) {
    const r = AssistantRunSchema.parse((await api("GET", `creator/assistant/runs/${runId}`)).json());
    if (!["queued", "running", "waiting"].includes(r.status)) return r;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("这一轮一直没结束");
}
const ledgerOf = (runId: string) => db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId)));
/** 对话里最后一张确认卡 */
async function lastCard(threadId: string) {
  const detail = AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`)).json());
  const t = detail.messages.flatMap((m) => m.tools).filter((x) => x.action).at(-1);
  expect(t).toBeTruthy();
  return { callId: t!.callId, action: t!.action! };
}
/** 电脑扮演小秘书:这一步调用一个平台工具(出卡),这一轮停在确认 */
async function proposeVia(threadId: string, text: string, tool: { name: string; args: Record<string, unknown> }) {
  const runId = (await say(threadId, text)).json().id as string;
  const job = await claim();
  expect(job).toMatchObject({ kind: "step" });
  expect((await answer(job!.id, "好,我出一张卡给你确认。", [tool])).statusCode).toBe(200);
  const run = await settled(runId);
  expect(run).toMatchObject({ status: "completed", stopReason: "confirm", modelKey: "codex-local-text" });
  return lastCard(threadId);
}
const confirmCard = (threadId: string, callId: string, payload: Record<string, unknown> = {}) =>
  api("POST", `creator/assistant/threads/${threadId}/actions/${encodeURIComponent(callId)}/confirm`, payload);

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxa_admin"), password: "password123" } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, "admin");
  const c = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("cxa_creator"), password: "password123" } });
  creator = { id: c.json().user.id, headers: { authorization: `Bearer ${c.json().accessToken}` } };
  await app.get(UsersRepository).grantRole(creator.id, "creator");
  await app.get(CasbinService).reload();
  await joinPlan(db, creator.id, "内测创作者");
  betaPlan = await planId(db, "内测创作者");
  savedFeatures = (await db.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, betaPlan))).map((f) => f.feature);
  await setFeatures(betaPlan, ["codex.local"]);

  const imported = await api("POST", "creator/projects/import", { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  projectId = imported.json().id;

  restoreSkill = await snapshotSkill(db, SKILL);
  for (const skill of ["shot.beat.frame", "work.translate"]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const mockModel = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  await setSkillModels(app, admin, SKILL, mockModel);
  await setSkillModels(app, admin, "work.translate", mockModel);
  await setSkillModels(app, admin, "shot.beat.frame", await createModel(app, admin, { channelId: mock, upstream: `cxa-image-${randomUUID()}`, modality: "image", cost: cost.image(25) }));
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const model = original.call(this, c, n);
      return model.api === "scripted" ? { ...model, script: (call: ScriptedCall) => script(call) } : model;
    });
  await app.inject({ method: "PATCH", url: "/api/admin/assistant/settings", headers: admin, payload: { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 } });
  deviceToken = await linkDevice();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await setFeatures(betaPlan, savedFeatures);
  await restoreSkill?.();
  for (const restore of restores) await restore();
  await db.delete(cAssistantControl);
  await truncateUsers();
  await app.close();
  await db.$client.end();
});

/** 这部作品最新的一个 AI 图片资产 */
async function lastAssets(projectId: string): Promise<string[]> {
  const rows = await db.select({ id: cAssets.id, createdAt: cAssets.createdAt }).from(cAssets).where(and(eq(cAssets.projectId, projectId), eq(cAssets.kind, "image")));
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((r) => r.id);
}

beforeEach(() => {
  script = () => ({ text: "（平台模型）好的。", usage: { input: 100, output: 20 } });
});

describe("小秘书走我的 Codex", () => {
  it("状态带上「我的 Codex」:哪台电脑、在线、默认开着、实际用的模型和强度", async () => {
    const s = AssistantStatusSchema.parse((await api("GET", "creator/assistant/status")).json());
    expect(s.codex).toEqual({ device: "林夏的电脑", online: true, problem: null, defaultOn: true, model: "GPT-6.1 Terra", effort: "low" });
  });

  it("默认开着:每一步交给电脑,按约定交回的话和工具调用照常执行;0 点「自带」记账", async () => {
    const thread = await newThread();
    const started = await say(thread, "这个故事讲了什么?", { page: "剧情", selected: [{ kind: "shot", id: "light" }] });
    expect(started.statusCode, started.body).toBe(201);
    const runId = started.json().id as string;

    const first = await claim();
    expect(first).toMatchObject({ kind: "step", model: "gpt-6.1-terra", effort: "low" });
    expect(first!.payload.outputSchema).toEqual(STEP_SCHEMA);
    expect(first!.payload.instructions).toContain("## 平台工具");
    expect(first!.payload.instructions).toContain("### work_overview");
    expect(first!.payload.input).toContain("【创作者】");
    expect(first!.payload.input).toContain("这个故事讲了什么?");
    // 界面线索和平台模型拿到的是同一份
    expect(first!.payload.input).toContain("<ui_context>\n当前页面:剧情\n选中:分镜「夜里点灯」(id light)\n</ui_context>");
    expect((await answer(first!.id, "我先看一下。", [{ name: "work_overview", args: {} }])).statusCode).toBe(200);

    const second = await claim();
    expect(second!.payload.input).toContain("（调用平台工具 work_overview");
    expect(second!.payload.input).toContain("【工具结果 work_overview");
    expect((await answer(second!.id, "这是一个灯塔守夜人的故事。")).statusCode).toBe(200);

    const run = await settled(runId);
    expect(run).toMatchObject({ status: "completed", modelKey: "codex-local-text", chatMpt: 0, steps: 2 });
    const detail = (await api("GET", `creator/assistant/threads/${thread}`)).json();
    const texts = (detail.messages as Array<{ role: string; text?: string }>).filter((m) => m.role === "assistant").map((m) => m.text);
    expect(texts).toEqual(["我先看一下。", "这是一个灯塔守夜人的故事。"]);
    const rows = await ledgerOf(runId);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ status: "settled", chargedMpt: 0, poolId: null, modelKey: "codex-local-text", upstream: "gpt-6.1-terra" });
      expect(row.usage).toMatchObject({ local: { device: "林夏的电脑", model: "gpt-6.1-terra", effort: "low", ms: 5200, os: "darwin", link: "0.1.0", codex: "0.179.0" } });
    }
  });

  it("电脑不在线:这一轮停下来说明原因,不换平台模型、不扣点;切到平台模型后接着跑", async () => {
    const [channel] = await db.select().from(cAiChannels).where(eq(cAiChannels.protocol, "creator-local"));
    await db.update(cAiChannels).set({ options: { ...channel!.options, offlineWaitSec: 1 } }).where(eq(cAiChannels.id, channel!.id));
    await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date(Date.now() - 10 * 60_000) }).where(eq(cCodexLinkDevices.userId, creator.id));
    try {
      const thread = await newThread();
      const runId = (await say(thread, "把老周的小传润色一下")).json().id as string;
      // 没人领,过了等待时间(1 秒)就结束
      const failed = await settled(runId);
      expect((await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.userId, creator.id))).some((j) => j.status === "expired")).toBe(true);
      expect(failed).toMatchObject({ status: "failed", stopReason: "local_offline", chatMpt: 0 });
      expect(failed.error).toContain("我的 Codex");
      expect((await ledgerOf(runId)).map((r) => r.status)).toEqual(["released"]);

      const patched = await api("PATCH", `creator/assistant/threads/${thread}`, { modelRoute: "platform" });
      expect(patched.statusCode, patched.body).toBe(200);
      expect(patched.json().modelRoute).toBe("platform");
      const resumed = await say(thread);
      expect(resumed.statusCode, resumed.body).toBe(201);
      const done = await settled(resumed.json().id);
      expect(done.status).toBe("completed");
      expect(done.modelKey).not.toBe("codex-local-text");
    } finally {
      await db.update(cAiChannels).set({ options: channel!.options }).where(eq(cAiChannels.id, channel!.id));
      await db.update(cCodexLinkDevices).set({ lastSeenAt: new Date() }).where(eq(cCodexLinkDevices.userId, creator.id));
    }
  });

  it("「小秘书默认使用我的 Codex」关掉:新对话按平台模型;这个对话点名我的 Codex 时照样走电脑", async () => {
    expect((await api("PUT", "creator/codex-link/prefs", { assistantOn: false })).statusCode).toBe(200);
    try {
      const thread = await newThread();
      const done = await settled((await say(thread, "你好")).json().id);
      expect(done).toMatchObject({ status: "completed" });
      expect(done.modelKey).not.toBe("codex-local-text");

      await api("PATCH", `creator/assistant/threads/${thread}`, { modelRoute: "local" });
      const runId = (await say(thread, "再说一遍")).json().id as string;
      const job = await claim();
      expect(job).toMatchObject({ kind: "step" });
      await answer(job!.id, "好的。");
      expect(await settled(runId)).toMatchObject({ status: "completed", modelKey: "codex-local-text" });
    } finally {
      await api("PUT", "creator/codex-link/prefs", { assistantOn: true });
    }
  });

  it("小秘书出首帧:卡上 0 点、写着电脑,带改用平台模型的预估;照卡上选的交给电脑或平台", async () => {
    const frame = { name: "media_generate", args: { kind: "frame", shots: [{ shot: "夜里点灯" }] } };
    // 用我的 Codex:卡上这一拍不扣点,改用平台模型时按平台的价
    const local = await newThread();
    const card = await proposeVia(local, "给第一镜出首帧", frame);
    if (card.action.kind !== "media_generate") throw new Error("不是生成卡");
    expect(card.action).toMatchObject({ count: 1, estimateMpt: 0, local: { device: "林夏的电脑", online: true, short: false, pool: expect.objectContaining({ name: "创作池" }) } });
    expect(card.action.items).toEqual([expect.objectContaining({ beatId: "b1", category: "go", local: true, estimateMpt: 0, platformMpt: expect.any(Number) })]);
    expect(card.action.local!.platformMpt).toBeGreaterThan(0);
    expect(card.action.local!.platformMpt).toBe(card.action.items[0]!.platformMpt);
    const done = await settled((await confirmCard(local, card.callId)).json().id);
    expect(done).toMatchObject({ status: "completed", creationMpt: 0 });
    const [assetId] = (done.action as unknown as { assets?: string[] } | null)?.assets ?? (await lastAssets(projectId));
    const row = (await db.select().from(cAssets).where(eq(cAssets.id, assetId!)))[0]!;
    expect(row.provenance).toMatchObject({ modelKey: "codex-local-image", codexModel: "gpt-6.1-terra", codexEffort: "low" });
    const [exec] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assetId!));
    expect((exec!.context as { protocol: string }).protocol).toBe("creator-local");

    // 卡上改用平台模型:按平台模型重算、受理,从额度池扣
    const other = await newThread();
    const card2 = await proposeVia(other, "第一镜再出一版首帧", { ...frame, args: { ...frame.args, redo: true } });
    if (card2.action.kind !== "media_generate") throw new Error("不是生成卡");
    const done2 = await settled((await confirmCard(other, card2.callId, { route: "platform" })).json().id);
    expect(done2.status).toBe("completed");
    expect(done2.creationMpt).toBeGreaterThan(0);
    const detail = AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${other}`)).json());
    expect(detail.actions.at(-1)).toMatchObject({ platform: true });
    const assets2 = await lastAssets(projectId);
    const row2 = (await db.select().from(cAssets).where(eq(cAssets.id, assets2[0]!)))[0]!;
    expect(row2.provenance).not.toHaveProperty("codexModel");
    const [exec2] = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assets2[0]!));
    expect((exec2!.context as { protocol: string }).protocol).toBe("mock");
  });

  it("小秘书补翻:卡上 0 点交给电脑,改用平台模型时按平台模型的预估;确认后翻译任务交给电脑", async () => {
    await db.update(cProjects).set({ languages: { source: "zh-CN", targets: [{ lang: "en", live: false }] } }).where(eq(cProjects.id, projectId));
    const thread = await newThread();
    const card = await proposeVia(thread, "把英文补翻一下", { name: "l10n_translate", args: { lang: "英文" } });
    if (card.action.kind !== "l10n_translate") throw new Error("不是补翻卡");
    expect(card.action).toMatchObject({ lang: "en", estimateMpt: 0, pool: null, short: false, local: { device: "林夏的电脑", online: true, short: false } });
    expect(card.action.local!.platformMpt).toBeGreaterThan(0);
    const started = await confirmCard(thread, card.callId);
    expect(started.statusCode, started.body).toBe(201);
    // 翻译的一批交给电脑(文字任务,技能 work.translate),不扣点
    let job = null;
    for (let i = 0; i < 40 && !job; i++) {
      const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 1, image: 0, step: 0 } } });
      job = res.json().job as { id: string; kind: string } | null;
    }
    expect(job).toMatchObject({ kind: "text", model: "gpt-6.1-terra" });
    expect((await db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, job!.id)))[0]).toMatchObject({ skill: "work.translate" });
    expect((await api("POST", `creator/assistant/runs/${started.json().id}/cancel`)).statusCode).toBeLessThan(300);
    const stopped = await settled(started.json().id);
    expect(stopped.creationMpt).toBe(0);
  });

  it("对话点名我的 Codex 却用不了(套餐不再包含):停下来说明原因,不换平台模型;没点名的按平台模型", async () => {
    const named = await newThread();
    await api("PATCH", `creator/assistant/threads/${named}`, { modelRoute: "local" });
    const plain = await newThread();
    await setFeatures(betaPlan, []);
    try {
      const failed = await settled((await say(named, "你好")).json().id);
      expect(failed).toMatchObject({ status: "failed", stopReason: "local_disabled" });
      expect(failed.error).toContain("套餐");
      const ok = await settled((await say(plain, "你好")).json().id);
      expect(ok.status).toBe("completed");
      expect(ok.modelKey).not.toBe("codex-local-text");
    } finally {
      await setFeatures(betaPlan, ["codex.local"]);
      deviceToken = await linkDevice();
    }
  });
});
