import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssistantRuns, cWikiQuestions } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantThreadDetailSchema, WikiFactsSchema, WikiQuestionPageSchema, type AssistantEvent } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 凌波 Wiki(ADR-094):会变的数字;小秘书翻 Wiki 回答、不在作品里的对话、没答上来的问题和后台处理。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>, plain: Record<string, string>;
let restoreSkill: () => Promise<void>;
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };

const register = async (role: "admin" | "creator" | null) => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `wiki_${role ?? "reader"}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  if (role) await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};
const api = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string> = {}, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

async function events(runId: string): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events`, creator);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}
/** 在不在作品里的对话里问一句,等这一轮结束 */
async function ask(text: string, extra: Record<string, unknown> = {}) {
  const t = await api("POST", "creator/assistant/threads", creator, { projectId: null });
  expect(t.statusCode, t.body).toBe(201);
  const r = await api("POST", `creator/assistant/threads/${t.json().id}/runs`, creator, { text, ...extra });
  expect(r.statusCode, r.body).toBe(201);
  const evs = await events(r.json().id);
  return { threadId: t.json().id as string, evs, detail: AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${t.json().id}`, creator)).json()) };
}
const questions = async (status = "open") => WikiQuestionPageSchema.parse((await api("GET", `admin/wiki/questions?status=${status}`, admin)).json());

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  await joinPlan(db, c.id, "内测创作者");
  other = (await register("creator")).headers;
  plain = (await register(null)).headers;
  await app.get(CasbinService).reload();
  restoreSkill = await snapshotSkill(db, "assistant.chat");
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  await setSkillModels(app, admin, "assistant.chat", await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" }));
  type ModelOf = { modelOf: (c: KernelCandidate, n: number) => KernelModel };
  const original = (AssistantRunner.prototype as unknown as ModelOf).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as ModelOf, "modelOf").mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
    const m = original.call(this, c, n);
    return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
  });
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true });
});

beforeEach(() => {
  calls.length = 0;
  script = () => ({ text: "好。", usage });
});

afterAll(async () => {
  await restoreSkill?.();
  await app?.close();
});

describe("会变的数字", () => {
  it("不登录也能读,没有和账号有关的部分;登录了按自己的套餐给", async () => {
    const anon = await api("GET", "wiki/facts");
    expect(anon.statusCode, anon.body).toBe(200);
    expect(WikiFactsSchema.parse(anon.json())).toMatchObject({ signedIn: false, plan: null, left: null, frame: null, videos: [] });
    const mine = WikiFactsSchema.parse((await api("GET", "wiki/facts", creator)).json());
    expect(mine).toMatchObject({ signedIn: true, plan: { name: "内测创作者" }, join: "open" });
    expect(mine.plan!.pools.length).toBeGreaterThan(0);
    expect(mine.left!.generateMpt).toBeGreaterThan(0);
    // 没开通创作的人没有套餐
    expect(WikiFactsSchema.parse((await api("GET", "wiki/facts", plain)).json())).toMatchObject({ signedIn: true, plan: null, left: null });
  });
});

describe("小秘书翻 Wiki", () => {
  it("不在作品里:只有翻 Wiki、记问题、提问三样工具;搜到的文章带着现在的数字交给模型", async () => {
    script = ({ step }) => (step === 1
      ? { text: "", toolCalls: [{ name: "wiki_search", args: { query: "每天有多少点" } }], usage }
      : { text: "每天都会发点数。\n\n出自 Wiki:《每天有多少点》", usage });
    const { threadId, evs, detail } = await ask("我每天有多少点？", { cue: { page: "我的作品" } });
    expect(evs.at(-1)).toMatchObject({ type: "end", run: { status: "completed" } });
    expect(calls[0]!.tools.sort()).toEqual(["ask_user", "wiki_miss", "wiki_search"]);
    expect(calls[0]!.systemPrompt).toContain("Wiki");
    expect(JSON.stringify(calls[1]!.messages)).toContain("内测创作者");
    const tool = detail.messages.flatMap((m) => m.tools).find((t) => t.name === "wiki_search");
    expect(tool).toMatchObject({ label: "翻 Wiki", isError: false });
    expect(tool!.summary).toContain("《每天有多少点》");

    // 历史单独一份:列表里能只看不在作品里的;别人看不到
    const outside = await api("GET", "creator/assistant/threads?projectId=outside", creator);
    expect(outside.json().items).toMatchObject([{ id: threadId, project: null }]);
    expect((await api("GET", `creator/assistant/threads/${threadId}`, other)).statusCode).toBe(404);
    expect(await db.select({ projectId: cAssistantRuns.projectId }).from(cAssistantRuns)).toEqual([{ projectId: null }]);
  });

  it("在作品里也能翻 Wiki,读作品的工具照旧", async () => {
    const p = await api("POST", "creator/projects", creator, { title: "灯塔" });
    const t = await api("POST", "creator/assistant/threads", creator, { projectId: p.json().id });
    const r = await api("POST", `creator/assistant/threads/${t.json().id}/runs`, creator, { text: "首帧是什么？" });
    await events(r.json().id);
    expect(calls[0]!.tools).toEqual(expect.arrayContaining(["wiki_search", "wiki_miss", "work_overview"]));
  });

  it("没有答案的问题记下来,同一个人重复问只记一条;管理员标成已处理,创作者看不到这张单子", async () => {
    script = ({ step }) => (step === 1
      ? { text: "", toolCalls: [{ name: "wiki_miss", args: { question: "能不能把作品印成书" } }], usage }
      : { text: "Wiki 里没有写。", usage });
    await ask("能把作品印成书吗？");
    await ask("真的不能印成书吗？");
    const open = await questions();
    expect(open).toMatchObject({ total: 1, items: [{ question: "能不能把作品印成书", handledAt: null }] });
    expect(open.items[0]!.user!.name).toMatch(/^wiki_creator_/);
    expect((await api("GET", "admin/wiki/questions", creator)).statusCode).toBe(403);

    const id = open.items[0]!.id;
    const done = await api("PATCH", `admin/wiki/questions/${id}`, admin, { handled: true });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().handledAt).toBeTruthy();
    expect((await questions()).total).toBe(0);
    expect((await questions("handled")).total).toBe(1);
    await api("PATCH", `admin/wiki/questions/${id}`, admin, { handled: false });
    expect((await questions()).total).toBe(1);
    expect((await api("PATCH", `admin/wiki/questions/${randomUUID()}`, admin, { handled: true })).statusCode).toBe(404);
    expect(await db.select().from(cWikiQuestions)).toHaveLength(1);
  });
});
