import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantMemoViewSchema, AssistantThreadDetailSchema, AssistantThreadSchema, type AssistantEvent } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书第二期的创作备忘和直接应用(ADR-088):
 * - memo_save 当场改备忘;备忘按作品存一份(0055),同一作品的对话共用,第一句开头带 <memo>;备忘改了(界面上改、别的对话里记),下一句说一次;
 * - 偏好选了直接应用:这一轮改到的那一批全是文字修改就在结束时自动应用(可撤销),有结构改动的整批等用户;界面线索里告诉模型。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let restoreChat: () => Promise<void>;
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };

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
    { id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔", dialogue: [{ id: "l1", speaker: "老周", text: "今晚的雾比昨天还大。" }] }] },
    { id: "dawn", title: "天亮", beats: [{ description: "雾散了" }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `memo_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};

const api = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

async function events(runId: string): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events`, creator);
  expect(r.statusCode, r.body).toBe(200);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}

async function importWork(): Promise<string> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  return imported.json().id as string;
}
async function newThread(projectId: string) {
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return AssistantThreadSchema.parse(t.json());
}
async function turn(threadId: string, text: string): Promise<AssistantEvent[]> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return events(r.json().id);
}

const calling = (toolCalls: ScriptedReply["toolCalls"], reply = "好的。") =>
  ({ step }: ScriptedCall): ScriptedReply => (step === 1 ? { text: "", toolCalls, usage } : { text: reply, usage });
const say = (text: string) => (): ScriptedReply => ({ text, usage });
const firstUserText = (call: ScriptedCall) => JSON.stringify(call.messages.find((m) => m.role === "user")?.content ?? "");
const lastUserText = (call: ScriptedCall) => JSON.stringify([...call.messages].reverse().find((m) => m.role === "user")?.content ?? "");
const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
const lineText = async (projectId: string) => {
  const [shot] = await db.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
  return (shot!.doc as { beats: Array<{ dialogue: Array<{ text: string }> }> }).beats[0]!.dialogue.map((l) => l.text);
};

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  await joinPlan(db, c.id, "内测创作者");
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
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

beforeEach(async () => {
  calls.length = 0;
  await api("PATCH", "creator/assistant/prefs", creator, { mode: "preview" });
});

afterAll(async () => {
  await restoreChat?.();
  await app?.close();
});

describe("创作备忘", () => {
  const memoOf = async (projectId: string) => {
    const r = await api("GET", `creator/assistant/memos/${projectId}`, creator);
    expect(r.statusCode, r.body).toBe(200);
    return AssistantMemoViewSchema.parse(r.json()).memo;
  };

  it("memo_save 当场生效;备忘按作品存一份,同一作品的对话共用,第一句开头带 <memo>", async () => {
    const projectId = await importWork();
    const a = await newThread(projectId);
    expect(await memoOf(projectId)).toBe("");
    script = calling([{ name: "memo_save", args: { add: ["全篇用第二人称", "老周说话不带语气词"] } }], "记下了。");
    const ev = await turn(a.id, "以后全篇都用第二人称,老周说话别带语气词");
    expect(ev.find((e) => e.type === "tool_end")).toMatchObject({ name: "memo_save", isError: false, summary: "备忘:记下 全篇用第二人称;老周说话不带语气词" });
    expect(await memoOf(projectId)).toBe("全篇用第二人称\n老周说话不带语气词");
    expect((await detail(a.id)).messages.flatMap((m) => m.tools).find((t) => t.name === "memo_save")?.label).toBe("记进备忘");

    script = calling([{ name: "memo_save", args: { remove: [9] } }]);
    await turn(a.id, "去掉第九条");
    expect(JSON.stringify(calls.at(-1)!.messages.at(-1))).toContain("备忘里没有");

    // 新对话不抄备忘,第一句开头带上作品现在的备忘
    const b = await newThread(projectId);
    calls.length = 0;
    script = say("好。");
    await turn(b.id, "你好");
    expect(firstUserText(calls[0]!)).toContain("<memo>");
    expect(firstUserText(calls[0]!)).toContain("1. 全篇用第二人称");

    // 在 b 里记的新约定,a 的下一句里说一次(a 的模型还没看到这一版)
    script = calling([{ name: "memo_save", args: { add: ["结局都留白"] } }]);
    await turn(b.id, "以后结局都留白");
    calls.length = 0;
    script = say("好。");
    await turn(a.id, "继续");
    expect(lastUserText(calls[0]!)).toContain("3. 结局都留白");
    await turn(a.id, "再继续");
    expect(lastUserText(calls.at(-1)!)).not.toContain("创作备忘");

    expect(await memoOf(await importWork())).toBe("");
    const list = await api("GET", "creator/assistant/memos", creator);
    expect(list.statusCode).toBe(200);
    expect(list.json().items[0]).toMatchObject({ project: { id: projectId }, memo: "全篇用第二人称\n老周说话不带语气词\n结局都留白" });
  });

  it("用户在小秘书区改了备忘,下一句的状态更新里说一次;不合格的备忘拒绝,别人的作品 404", async () => {
    const projectId = await importWork();
    const t = await newThread(projectId);
    script = say("好。");
    await turn(t.id, "你好");
    const put = await api("PUT", `creator/assistant/memos/${projectId}`, creator, { memo: " 结局都留白 \n\n" });
    expect(put.statusCode, put.body).toBe(200);
    expect(AssistantMemoViewSchema.parse(put.json()).memo).toBe("结局都留白");
    await turn(t.id, "继续");
    expect(lastUserText(calls.at(-1)!)).toContain("这部作品的创作备忘改过了,现在是:\\n1. 结局都留白");
    await turn(t.id, "再继续");
    expect(lastUserText(calls.at(-1)!)).not.toContain("创作备忘");
    const tooMany = Array.from({ length: 21 }, (_v, i) => `约定 ${i}`).join("\n");
    expect((await api("PUT", `creator/assistant/memos/${projectId}`, creator, { memo: tooMany })).statusCode).toBe(400);
    expect((await api("GET", `creator/assistant/memos/${randomUUID()}`, creator)).statusCode).toBe(404);
  });
});

describe("直接应用", () => {
  it("全是文字修改:这一轮结束时自动应用,卡片记 auto,能撤销;下一句告诉模型", async () => {
    await api("PATCH", "creator/assistant/prefs", creator, { mode: "direct" });
    const projectId = await importWork();
    const t = await newThread(projectId);
    script = calling([{ name: "shot_edit", args: { shot: "夜里点灯", edits: [{ action: "set_line", line: "l1", text: "雾更大了。" }] } }]);
    const ev = await turn(t.id, "把老周那句改短点");
    expect(lastUserText(calls[0]!)).toContain("用户开着「直接应用」");
    const cards = ev.filter((e) => e.type === "changeset");
    expect(cards.at(-1)).toMatchObject({ changeset: { status: "applied", auto: true } });
    expect(await lineText(projectId)).toEqual(["雾更大了。"]);
    const cs = (await detail(t.id)).changesets.at(-1)!;
    expect(cs).toMatchObject({ status: "applied", auto: true, undoable: true });

    script = say("好。");
    await turn(t.id, "谢谢");
    expect(lastUserText(calls.at(-1)!)).toContain("已经按用户开着的「直接应用」自动写进作品");

    const undone = await api("POST", `creator/assistant/changesets/${cs.id}/undo`, creator, {});
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await lineText(projectId)).toEqual(["今晚的雾比昨天还大。"]);
  });

  it("有结构改动(加台词)整批等用户;预览模式不自动应用", async () => {
    await api("PATCH", "creator/assistant/prefs", creator, { mode: "direct" });
    const projectId = await importWork();
    const t = await newThread(projectId);
    script = calling([{ name: "shot_edit", args: { shot: "夜里点灯", edits: [
      { action: "set_line", line: "l1", text: "雾更大了。" },
      { action: "add_line", beat: 1, speaker: "老周", text: "船该回来了。" },
    ] } }]);
    await turn(t.id, "改一句再加一句");
    expect((await detail(t.id)).changesets.at(-1)).toMatchObject({ status: "pending", auto: false });
    expect(await lineText(projectId)).toEqual(["今晚的雾比昨天还大。"]);

    await api("PATCH", "creator/assistant/prefs", creator, { mode: "preview" });
    const t2 = await newThread(projectId);
    script = calling([{ name: "shot_edit", args: { shot: "夜里点灯", edits: [{ action: "set_line", line: "l1", text: "雾大。" }] } }]);
    await turn(t2.id, "改短");
    expect(lastUserText(calls.at(-1)!)).not.toContain("直接应用");
    expect((await detail(t2.id)).changesets.at(-1)).toMatchObject({ status: "pending", auto: false });
  });
});
