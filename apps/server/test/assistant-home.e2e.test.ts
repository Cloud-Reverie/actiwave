import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssistantRuns } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import {
  AssistantChangeListSchema, AssistantCustomPersonaSchema, AssistantEventSchema, AssistantPersonasSchema, AssistantStatusSchema, AssistantThreadListSchema, AssistantThreadSchema,
  AssistantUsageViewSchema, type AssistantEvent,
} from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书区(头像菜单里的「小秘书」):
 * - 人设:自定义人设的增删改和名额、偏好里选用自定义人设和做事侧重、发起时抄进运行记录、系统提示里带上;
 * - 跨作品的对话列表(进行中 / 已归档、取消归档、搜索)、改动记录、用量。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let restoreChat: () => Promise<void>;
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };

const work = (title: string) => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title, synopsis: "海边灯塔里,守夜人等一艘不会回来的船" },
  codex: [{ type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "花白头发,旧棉袄" } }],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔", dialogue: [{ id: "l1", speaker: "老周", text: "今晚的雾比昨天还大。" }] }] },
    { id: "dawn", title: "天亮", beats: [{ description: "雾散了" }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `home_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};

const api = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

async function events(runId: string): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events`, creator);
  expect(r.statusCode, r.body).toBe(200);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}
async function importWork(title: string): Promise<string> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work(title) });
  expect(imported.statusCode, imported.body).toBe(201);
  return imported.json().id as string;
}
async function newThread(projectId: string) {
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return AssistantThreadSchema.parse(t.json());
}
async function turn(threadId: string, text: string): Promise<{ runId: string; events: AssistantEvent[] }> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return { runId: r.json().id, events: await events(r.json().id) };
}
const say = (text: string) => (): ScriptedReply => ({ text, usage });
const calling = (toolCalls: ScriptedReply["toolCalls"], reply = "改好了,请在卡片上看一下再应用。") =>
  ({ step }: ScriptedCall): ScriptedReply => (step === 1 ? { text: "", toolCalls, usage } : { text: reply, usage });

const persona = { name: "阿灵", glyph: "灵", color: "dream", tempers: ["careful", "direct"], customTemper: "偶尔调侃", background: "做过十年话本校对", style: "称呼作者为「先生」" };

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  await joinPlan(db, c.id, "内测创作者");
  other = (await register("creator")).headers;
  await app.get(CasbinService).reload();
  restoreChat = await snapshotSkill(db, "assistant.chat");
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const model = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  await setSkillModels(app, admin, "assistant.chat", model);
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1, customPersonaSlots: 2 });
});

beforeEach(() => {
  calls.length = 0;
  script = say("好。");
});

afterAll(async () => {
  await restoreChat?.();
  await app?.close();
});

describe("人设", () => {
  it("自定义人设:新建、修改、名额、选用、删除后回到默认;别人的改不了", async () => {
    const empty = AssistantPersonasSchema.parse((await api("GET", "creator/assistant/personas", creator)).json());
    expect(empty).toMatchObject({ custom: [], slots: 2, current: "lan", traits: [] });
    expect(empty.presets.map((p) => p.id)).toEqual(["lan", "pai", "mo"]);
    expect(empty.presets[0]!.tagline).toBe("沉稳细致，如同跟组多年的场记");

    const created = await api("POST", "creator/assistant/personas", creator, persona);
    expect(created.statusCode, created.body).toBe(201);
    const a = AssistantCustomPersonaSchema.parse(created.json());
    expect(a.view).toMatchObject({ name: "阿灵", glyph: "灵", color: "var(--dream)", tagline: "细致、直率、偶尔调侃", custom: true });

    expect((await api("POST", "creator/assistant/personas", creator, { ...persona, tempers: [] , customTemper: "" })).statusCode).toBe(400);
    expect((await api("POST", "creator/assistant/personas", creator, { ...persona, glyph: "阿灵" })).statusCode).toBe(400);
    expect((await api("POST", "creator/assistant/personas", creator, { ...persona, name: "老周" })).statusCode).toBe(201);
    const full = await api("POST", "creator/assistant/personas", creator, { ...persona, name: "第三个" });
    expect(full.statusCode).toBe(409);
    expect(full.json().message).toBe("自定义人设最多 2 个,先删掉一个再建");

    const patched = await api("PATCH", `creator/assistant/personas/${a.id}`, creator, { ...persona, name: "阿灵二", sample: "先生,改好了。" });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(patched.json()).toMatchObject({ name: "阿灵二", sample: "先生,改好了。" });
    expect((await api("PATCH", `creator/assistant/personas/${a.id}`, other, persona)).statusCode).toBe(404);
    expect((await api("PATCH", "creator/assistant/prefs", other, { persona: a.id })).statusCode).toBe(404);

    const chosen = await api("PATCH", "creator/assistant/prefs", creator, { persona: a.id, traits: ["voice", "cost"] });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(AssistantStatusSchema.parse(chosen.json())).toMatchObject({ persona: { id: a.id, name: "阿灵二", custom: true, sample: "先生,改好了。" }, traits: ["voice", "cost"] });
    expect((await api("PATCH", "creator/assistant/prefs", creator, { traits: ["brisk", "explain"] })).statusCode).toBe(400);
    expect((await api("PATCH", "creator/assistant/prefs", creator, { traits: ["cost", "play", "voice", "reader"] })).statusCode).toBe(400);

    // 发起时抄进运行记录;系统提示里带上自定义人设和侧重(按选择顺序编号)
    const projectId = await importWork("灯塔守夜人");
    const t = await newThread(projectId);
    const { runId } = await turn(t.id, "你好");
    const [run] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
    expect(run).toMatchObject({ persona: a.id, traits: ["voice", "cost"], customPersona: { name: "阿灵二", tempers: ["careful", "direct"] } });
    const prompt = calls[0]!.systemPrompt ?? "";
    expect(prompt).toContain("你叫阿灵二。");
    expect(prompt).toContain("<persona_style>\n称呼作者为「先生」\n</persona_style>");
    expect(prompt).toMatch(/1\. 作品表达:[\s\S]*2\. 控制成本:/);
    expect(prompt).toContain("设定一致:");

    // 删除正用着的人设:换回默认;已经跑过的轮次照旧记着当时的内容
    expect((await api("DELETE", `creator/assistant/personas/${a.id}`, creator)).statusCode).toBe(200);
    const after = AssistantStatusSchema.parse((await api("GET", "creator/assistant/status", creator)).json());
    expect(after.persona).toMatchObject({ id: "lan", custom: false });
    const [kept] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
    expect(kept!.customPersona).toMatchObject({ name: "阿灵二" });
    calls.length = 0;
    await turn(t.id, "再说一句");
    expect(calls[0]!.systemPrompt).toContain("你叫小澜。");
    expect((await api("DELETE", `creator/assistant/personas/${a.id}`, creator)).statusCode).toBe(404);
    await api("PATCH", "creator/assistant/prefs", creator, { traits: [] });
  });

  it("试一句:按填的内容说一句,按小秘书发起计费;填得不对 400", async () => {
    const r = await api("POST", "creator/assistant/personas/preview", creator, persona);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().reply.length).toBeGreaterThan(0);
    expect(r.json().chatMpt).toBeGreaterThan(0);
    expect((await api("POST", "creator/assistant/personas/preview", creator, { ...persona, color: "pink" })).statusCode).toBe(400);
  });
});

describe("小秘书区的列表", () => {
  it("对话:跨作品列出,带作品、轮数、花费、最后一句回答;归档、取消归档、搜索", async () => {
    const p1 = await importWork("雨停之前");
    const p2 = await importWork("长夜烬明");
    const a = await newThread(p1);
    await turn(a.id, "简介太长了,压到 80 字");
    const b = await newThread(p2);
    script = say("第二章的过场写好了。");
    await turn(b.id, "给第二章补一段过场");

    const all = AssistantThreadListSchema.parse((await api("GET", "creator/assistant/threads", creator)).json());
    const row = all.items.find((x) => x.id === b.id)!;
    expect(row).toMatchObject({ project: { id: p2, title: "长夜烬明" }, title: "给第二章补一段过场", turns: 1, lastReply: "第二章的过场写好了。", pendingChanges: 0 });
    expect(row.chatMpt).toBeGreaterThan(0);
    expect(all.items.map((x) => x.id)).toContain(a.id);

    const only = AssistantThreadListSchema.parse((await api("GET", `creator/assistant/threads?projectId=${p1}`, creator)).json());
    expect(only.items.map((x) => x.id)).toEqual([a.id]);
    const found = AssistantThreadListSchema.parse((await api("GET", `creator/assistant/threads?q=${encodeURIComponent("过场")}`, creator)).json());
    expect(found.items.map((x) => x.id)).toEqual([b.id]);
    // 也搜用户说过的话(标题里没有的)
    await turn(b.id, "顺便把山门夜谈的台词润色一下");
    const said = AssistantThreadListSchema.parse((await api("GET", `creator/assistant/threads?q=${encodeURIComponent("山门夜谈")}`, creator)).json());
    expect(said.items.map((x) => x.id)).toEqual([b.id]);

    expect((await api("PATCH", `creator/assistant/threads/${a.id}`, creator, { status: "archived" })).statusCode).toBe(200);
    const live = AssistantThreadListSchema.parse((await api("GET", "creator/assistant/threads", creator)).json());
    expect(live.items.map((x) => x.id)).not.toContain(a.id);
    const archived = AssistantThreadListSchema.parse((await api("GET", "creator/assistant/threads?status=archived", creator)).json());
    expect(archived.items.map((x) => x.id)).toEqual([a.id]);
    expect(archived.counts.archived).toBe(1);
    expect((await api("POST", `creator/assistant/threads/${a.id}/runs`, creator, { text: "接着说" })).statusCode).toBe(409);
    expect((await api("PATCH", `creator/assistant/threads/${a.id}`, creator, { status: "active" })).statusCode).toBe(200);
    await turn(a.id, "接着说");
    expect(AssistantThreadListSchema.parse((await api("GET", "creator/assistant/threads", other)).json()).items).toEqual([]);
  });

  it("改动记录:各作品的改动批次、按状态筛、能撤销到什么时候;用量:本月合计和每轮明细", async () => {
    const projectId = await importWork("灯塔守夜人");
    const t = await newThread(projectId);
    script = calling([{ name: "shot_edit", args: { shot: "夜里点灯", edits: [{ action: "set_line", line: "l1", text: "雾更大了。" }] } }]);
    await turn(t.id, "把老周那句改短点");
    const pending = AssistantChangeListSchema.parse((await api("GET", "creator/assistant/changesets?status=pending", creator)).json());
    const row = pending.items.find((x) => x.threadId === t.id)!;
    expect(row).toMatchObject({ status: "pending", project: { id: projectId, title: "灯塔守夜人" }, threadTitle: "把老周那句改短点", count: 1, undoUntil: null });
    expect(row.summary).toBe("分镜「夜里点灯」：台词");
    const threads = AssistantThreadListSchema.parse((await api("GET", `creator/assistant/threads?projectId=${projectId}`, creator)).json());
    expect(threads.items[0]!.pendingChanges).toBe(1);

    const applied = await api("POST", `creator/assistant/changesets/${row.id}/apply`, creator, {});
    expect(applied.statusCode, applied.body).toBe(200);
    const list = AssistantChangeListSchema.parse((await api("GET", `creator/assistant/changesets?projectId=${projectId}`, creator)).json());
    expect(list.counts).toMatchObject({ pending: 0, applied: 1 });
    expect(list.undo).toEqual({ days: 30, keep: 50 });
    expect(list.items[0]!.undoUntil).not.toBeNull();
    expect(new Date(list.items[0]!.undoUntil!).getTime() - new Date(list.items[0]!.appliedAt!).getTime()).toBe(30 * 86_400_000);

    const u = AssistantUsageViewSchema.parse((await api("GET", `creator/assistant/usage?projectId=${projectId}`, creator)).json());
    expect(u.totals).toMatchObject({ runs: 1, turns: 1, appliedChangesets: 1, appliedItems: 1, creationMpt: 0 });
    expect(u.totals.chatMpt).toBeGreaterThan(0);
    expect(u.items[0]).toMatchObject({ threadTitle: "把老周那句改短点", status: "completed", steps: 2, project: { title: "灯塔守夜人" } });
    expect(u.limits).toEqual({ maxSteps: 16, turnCostLimitMilli: 3000 });
    // 撤销之后不再算「已应用」
    const undone = await api("POST", `creator/assistant/changesets/${row.id}/undo`, creator, {});
    expect(undone.statusCode, undone.body).toBe(200);
    const after = AssistantUsageViewSchema.parse((await api("GET", `creator/assistant/usage?projectId=${projectId}`, creator)).json());
    expect(after.totals).toMatchObject({ appliedChangesets: 0, appliedItems: 0 });
    const lastMonth = AssistantUsageViewSchema.parse((await api("GET", "creator/assistant/usage?month=2020-01", creator)).json());
    expect(lastMonth.totals.runs).toBe(0);
    expect((await api("GET", "creator/assistant/usage?month=2020-13", creator)).statusCode).toBe(400);
  });
});
