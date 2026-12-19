import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssistantRuns, cLocalizations, cProjects } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantActionStateSchema, AssistantEventSchema, AssistantRunSchema, AssistantThreadDetailSchema, type AssistantEvent } from "@actiwave/api";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { LlmService, type KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书第二期的需确认动作(ADR-088):l10n_translate 出确认卡(条数、预估点数、额度池),这一轮停在确认;
 * 确认后动作轮一批批调翻译技能(来源 assistant,记在这一轮名下),取消、过期、中途停止;结果在下一轮开头告诉模型一次。
 * 小秘书的模型换成按脚本回答的假模型,翻译技能的渠道换成 mock(按条目回 EN: 前缀)。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let creatorId: string;
let restoreChat: () => Promise<void>;
let restoreTranslate: () => Promise<void>;
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };
let translateCalls = 0;
let delayMs = 0;

const work = (lines = 2) => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "海边灯塔里,守夜人等一艘不会回来的船" },
  codex: [{ type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "花白头发,旧棉袄" } }],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔",
      dialogue: Array.from({ length: lines }, (_v, i) => ({ id: `l${i + 1}`, speaker: "老周", text: `第 ${i + 1} 句:今晚的雾比昨天还大,船怕是回不来了。` })) }] },
    { id: "dawn", title: "天亮", beats: [{ description: "雾散了,海上空无一物" }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `act_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};

const api = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

async function events(runId: string): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events`, creator);
  expect(r.statusCode, r.body).toBe(200);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}

/** 一部加了英文的新作品和它上面的一个对话 */
async function fresh(lines = 2): Promise<{ projectId: string; threadId: string }> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work(lines) });
  expect(imported.statusCode, imported.body).toBe(201);
  const projectId = imported.json().id as string;
  await db.update(cProjects).set({ languages: { source: "zh-CN", targets: [{ lang: "en", live: false }] } }).where(eq(cProjects.id, projectId));
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return { projectId, threadId: t.json().id as string };
}

async function turn(threadId: string, text: string): Promise<AssistantEvent[]> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return events(r.json().id);
}

/** 第一步调这些工具,第二步收尾 */
const calling = (toolCalls: ScriptedReply["toolCalls"], reply = "好的。") =>
  ({ step }: ScriptedCall): ScriptedReply => (step === 1 ? { text: "", toolCalls, usage } : { text: reply, usage });
const translateCall = (lang = "英文") => calling([{ name: "l10n_translate", args: { lang } }]);
const say = (text: string) => (): ScriptedReply => ({ text, usage });

const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
/** 对话里最后一张确认卡 */
async function lastCard(threadId: string) {
  const tools = (await detail(threadId)).messages.flatMap((m) => m.tools).filter((t) => t.action);
  expect(tools.length).toBeGreaterThan(0);
  const t = tools.at(-1)!;
  return { callId: t.callId, action: t.action! };
}
const confirm = (threadId: string, callId: string) => api("POST", `creator/assistant/threads/${threadId}/actions/${encodeURIComponent(callId)}/confirm`, creator);
const decline = (threadId: string, callId: string) => api("POST", `creator/assistant/threads/${threadId}/actions/${encodeURIComponent(callId)}/decline`, creator);
const lastUserText = (call: ScriptedCall) => JSON.stringify([...call.messages].reverse().find((m) => m.role === "user")?.content ?? "");
const enRows = async (projectId: string) => db.select().from(cLocalizations).where(and(eq(cLocalizations.projectId, projectId), eq(cLocalizations.lang, "en")));

/** 翻译技能的 mock:按条目回 EN: 前缀 */
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);
const reply = (user: string) => {
  const items = user.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as { id: string; text: string });
  return JSON.stringify({ items: items.map((i) => ({ id: Number(i.id), text: `EN:${i.text}` })) });
};

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  creatorId = c.id;
  await joinPlan(db, creatorId, "内测创作者");
  await app.get(CasbinService).reload();
  restoreChat = await snapshotSkill(db, "assistant.chat");
  restoreTranslate = await snapshotSkill(db, "work.translate");
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const model = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  await setSkillModels(app, admin, "assistant.chat", model);
  await setSkillModels(app, admin, "work.translate", model);
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new MockProvider({ reply: (req) => ((translateCalls += 1), reply(userOf(req))), get delayMs() { return delayMs; } }),
  );
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

beforeEach(() => {
  calls.length = 0;
  delayMs = 0;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await restoreChat?.();
  await restoreTranslate?.();
  await app.close();
  await db.$client.end();
});

describe("补翻译文(需确认)", () => {
  it("出确认卡,这一轮停在确认;确认后一批批译完,费用记在动作轮名下;下一轮开头告诉模型一次", async () => {
    const { projectId, threadId } = await fresh();
    script = translateCall();
    const proposeEvents = await turn(threadId, "把英文版补全");
    expect(calls).toHaveLength(1); // 出了卡这一轮就结束,不再调模型
    const end = proposeEvents.find((e) => e.type === "end");
    expect(end?.type === "end" && end.run.stopReason).toBe("confirm");
    const toolEnd = proposeEvents.find((e) => e.type === "tool_end");
    expect(toolEnd?.type === "tool_end" && toolEnd.action?.kind).toBe("l10n_translate");

    const { callId, action } = await lastCard(threadId);
    expect(action).toMatchObject({ kind: "l10n_translate", lang: "en", langName: "英文", short: false, pool: expect.objectContaining({ name: "创作池" }) });
    expect(action.count).toBeGreaterThan(3);
    expect(action.batches).toBe(2); // 名字一批、正文一批
    expect(action.estimateMpt).toBeGreaterThan(0);
    expect((await detail(threadId)).actions).toEqual([]);
    expect(await enRows(projectId)).toEqual([]);

    const before = translateCalls;
    const r = await confirm(threadId, callId);
    expect(r.statusCode, r.body).toBe(201);
    const run = AssistantRunSchema.parse(r.json());
    expect(run.action).toEqual({ kind: "l10n_translate", callId, lang: "en", media: null });
    const evs = await events(run.id);
    const progress = evs.flatMap((e) => (e.type === "action" ? [e.action] : []));
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress.at(-1)).toMatchObject({ callId, status: "done", total: action.count, done: action.count, remaining: 0 });
    const finished = evs.find((e) => e.type === "end");
    expect(finished?.type === "end" && finished.run).toMatchObject({ status: "completed", stopReason: "action_done", steps: 0, chatMpt: 0 });
    expect(finished?.type === "end" && finished.run.creationMpt).toBeGreaterThan(0);
    expect(translateCalls - before).toBe(2);
    expect(calls).toHaveLength(1); // 动作轮不调小秘书的模型

    const rows = await enRows(projectId);
    expect(rows).toHaveLength(action.count);
    expect(rows.every((x) => x.origin === "ai" && !x.reviewed && x.value.startsWith("EN:"))).toBe(true);
    const ledger = await db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, run.id)));
    expect(ledger.map((l) => l.skill)).toEqual(["work.translate", "work.translate"]);

    const states = (await detail(threadId)).actions;
    expect(states).toEqual([expect.objectContaining({ callId, status: "done", done: action.count, remaining: 0, runId: run.id })]);
    expect(states[0]!.spentMpt).toBe(finished?.type === "end" ? finished.run.creationMpt : -1);
    expect((await confirm(threadId, callId)).statusCode).toBe(409);
    // 动作轮不能「接着跑」
    expect((await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, {})).statusCode).toBe(409);

    script = say("好的");
    await turn(threadId, "谢谢");
    expect(lastUserText(calls.at(-1)!)).toContain("你上次提的补翻英文用户确认了,已经做完:译了");
    await turn(threadId, "再看看");
    expect(lastUserText(calls.at(-1)!)).not.toContain("补翻英文");
  });

  it("取消:不翻,下一轮告诉模型;卡不能再确认", async () => {
    const { projectId, threadId } = await fresh();
    script = translateCall("en");
    await turn(threadId, "英文补一下");
    const { callId } = await lastCard(threadId);
    const r = await decline(threadId, callId);
    expect(r.statusCode, r.body).toBe(200);
    expect(AssistantActionStateSchema.parse(r.json())).toMatchObject({ callId, status: "declined", done: 0, spentMpt: 0 });
    expect((await confirm(threadId, callId)).statusCode).toBe(409);
    expect((await decline(threadId, callId)).statusCode).toBe(409);
    expect(await enRows(projectId)).toEqual([]);
    expect((await detail(threadId)).lastRun?.action).toEqual({ kind: "l10n_translate", callId, lang: "en", media: null });

    script = say("好的");
    await turn(threadId, "那先不翻了");
    expect(lastUserText(calls.at(-1)!)).toContain("你上次提的补翻英文,用户点了取消,没有翻。");
  });

  it("过期:之后又说了话、又出了同样的卡,旧卡不能确认;不存在的卡 404", async () => {
    const { threadId } = await fresh();
    script = translateCall();
    await turn(threadId, "补英文");
    const first = await lastCard(threadId);
    script = say("好的");
    await turn(threadId, "等等,先别翻");
    expect((await confirm(threadId, first.callId)).statusCode).toBe(409);

    script = translateCall();
    await turn(threadId, "现在补吧");
    const second = await lastCard(threadId);
    expect(second.callId).not.toBe(first.callId);
    expect((await confirm(threadId, "no-such-call")).statusCode).toBe(404);
    const r = await decline(threadId, second.callId);
    expect(r.statusCode, r.body).toBe(200);
  });

  it("不用补的不出卡,这一轮接着往下;没加的语言给出错的工具结果", async () => {
    const { projectId, threadId } = await fresh();
    script = translateCall("日语");
    await turn(threadId, "补日文");
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.messages.at(-1))).toContain("作品没有加上「日语」");

    // 全都译过了(人写的)
    const { units } = (await api("GET", `creator/projects/${projectId}/localizations/en`, creator)).json() as { units: Array<{ key: string }> };
    const put = await app.inject({ method: "PUT", url: `/api/creator/projects/${projectId}/localizations/en`, headers: creator,
      payload: { entries: units.map((u, i) => ({ key: u.key, value: `H${i}` })) } });
    expect(put.statusCode, put.body).toBe(200);
    calls.length = 0;
    script = translateCall();
    await turn(threadId, "补英文");
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.messages.at(-1))).toContain("英文没有要补翻的条目");
    expect((await detail(threadId)).messages.flatMap((m) => m.tools).some((t) => t.action)).toBe(false);
  });

  it("中途停止:已译的留着,还剩的写明;下一轮告诉模型", async () => {
    const { projectId, threadId } = await fresh(90); // 正文分三批
    script = translateCall();
    await turn(threadId, "补英文");
    const { callId, action } = await lastCard(threadId);
    expect(action.batches).toBeGreaterThanOrEqual(3);
    delayMs = 300;
    const r = await confirm(threadId, callId);
    expect(r.statusCode, r.body).toBe(201);
    const runId = r.json().id as string;
    // 等第一批(名字)存下再停
    for (let i = 0; i < 100; i++) {
      const [row] = await db.select({ action: cAssistantRuns.action }).from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
      if (((row?.action as { done?: number } | null)?.done ?? 0) > 0) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    expect((await api("POST", `creator/assistant/runs/${runId}/cancel`, creator)).statusCode).toBe(200);
    const evs = await events(runId);
    const end = evs.find((e) => e.type === "end");
    expect(end?.type === "end" && end.run.status).toBe("cancelled");
    const state = (await detail(threadId)).actions.find((a) => a.callId === callId)!;
    expect(state.status).toBe("stopped");
    expect(state.done).toBeGreaterThan(0);
    expect(state.remaining).toBeGreaterThan(0);
    expect((await enRows(projectId)).length).toBe(state.done);

    delayMs = 0;
    script = say("好的");
    await turn(threadId, "停了");
    expect(lastUserText(calls.at(-1)!)).toContain("你上次提的补翻英文用户确认后又中途停了");
  });
});
