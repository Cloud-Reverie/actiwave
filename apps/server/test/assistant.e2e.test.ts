import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssistantControl, cAssistantRuns } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantRunSchema, AssistantStatusSchema, AssistantThreadDetailSchema, type AssistantEvent } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { AssistantService } from "../src/modules/assistant/assistant.service";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { resetControl } from "./credit-fixtures";

/**
 * 小秘书服务端(ADR-086 第零期):接口、执行器、每一轮的运行、计费与事件流。
 * mock 渠道的模型换成按脚本回答的假模型(不发网络请求);换模型续跑用本地假的 OpenAI 兼容服务返回 503。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL = "assistant.chat";
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>, plain: Record<string, string>;
let projectId: string, otherProjectId: string;
let mockModel: string;
let restoreSkill: () => Promise<void>;
/** 假模型的脚本(每个用例自己设) */
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
/** 假模型的上下文长度;不设就不检查 */
let contextWindow: number | undefined;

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

const register = async (role: "admin" | "creator" | null) => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `asst_${role ?? "user"}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  if (role) await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { authorization: `Bearer ${r.json().accessToken}` };
};

const api = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

const settings = (patch: Record<string, unknown>) => api("PATCH", "admin/assistant/settings", admin, patch);

/** 读完一轮的事件流(服务端在 end 之后关流) */
async function events(runId: string, after = 0, headers = creator): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events?after=${after}`, headers);
  expect(r.statusCode, r.body).toBe(200);
  expect(r.headers["content-type"]).toContain("text/event-stream");
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}

const say = async (threadId: string, text?: string, headers = creator) => {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, headers, text === undefined ? {} : { text });
  return r;
};

const newThread = async (headers = creator, project = projectId) => {
  const r = await api("POST", "creator/assistant/threads", headers, { projectId: project });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};

const ledgerOf = (runId: string) => db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId)));

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  plain = await register(null);
  await app.get(CasbinService).reload();

  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  projectId = imported.json().id;
  const theirs = await api("POST", "creator/projects/import", other, { script: work() });
  otherProjectId = theirs.json().id;

  restoreSkill = await snapshotSkill(db, SKILL);
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  mockModel = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  await setSkillModels(app, admin, SKILL, mockModel);

  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const model = original.call(this, c, n);
      return model.api === "scripted" ? { ...model, ...(contextWindow ? { contextWindow } : {}), script: (call: ScriptedCall) => (calls.push(call), script(call)) } : model;
    });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await restoreSkill?.();
  await db.delete(cAssistantControl);
  await app.close();
  await db.$client.end();
});

beforeEach(async () => {
  calls.length = 0;
  script = ({ step }) => (step === 1 ? { text: "我先看一下。", toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 500 } } : { text: "这是一个灯塔守夜人的故事。", usage: { input: 1200, output: 300 } });
  await settings({ enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

describe("开关、状态与设置", () => {
  it("总开关默认关;关着时不能开对话,状态说明原因", async () => {
    await db.delete(cAssistantControl);
    const s = await api("GET", "creator/assistant/status", creator);
    expect(s.statusCode).toBe(200);
    expect(AssistantStatusSchema.parse(s.json())).toMatchObject({ enabled: false, reason: "小秘书还没开放", persona: { id: "lan", name: "小澜", custom: false }, traits: [], mode: "preview" });
    const r = await api("POST", "creator/assistant/threads", creator, { projectId });
    expect(r.statusCode).toBe(503);
    expect(r.json().message).toBe("小秘书还没开放");
  });

  it("后台设置:只改给出的项,带默认值和模型配置情况;非管理员 403;越界 400", async () => {
    await db.delete(cAssistantControl);
    const r = await settings({ enabled: true, maxSteps: 8 });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.settings).toMatchObject({ enabled: true, maxSteps: 8, turnCostLimitMilli: 3000 });
    expect(body.defaults).toMatchObject({ enabled: false, maxSteps: 16 });
    expect(body.model).toEqual({ ready: true, name: "模拟对话", problem: null });
    expect(body.updatedBy?.id).toBeTruthy();
    expect((await api("GET", "admin/assistant/settings", creator)).statusCode).toBe(403);
    expect((await settings({ maxSteps: 0 })).statusCode).toBe(400);
    const s = await api("GET", "creator/assistant/status", creator);
    expect(s.json()).toMatchObject({ enabled: true, reason: null });
  });

  it("技能没配模型时状态说明原因", async () => {
    await setSkillModels(app, admin, SKILL, []);
    try {
      const s = await api("GET", "creator/assistant/status", creator);
      expect(s.json().enabled).toBe(false);
      expect(s.json().reason).toMatch(/^小秘书暂时用不了/);
      expect((await api("GET", "admin/assistant/settings", admin)).json().model.ready).toBe(false);
    } finally {
      await setSkillModels(app, admin, SKILL, mockModel);
    }
  });

  it("偏好:人设与默认模式;认不出的人设 400;普通用户 403", async () => {
    const r = await api("PATCH", "creator/assistant/prefs", creator, { persona: "pai", mode: "direct" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ persona: { id: "pai", name: "阿拍" }, mode: "direct" });
    expect((await api("PATCH", "creator/assistant/prefs", creator, { persona: "nobody" })).statusCode).toBe(400);
    expect((await api("GET", "creator/assistant/status", plain)).statusCode).toBe(403);
    await api("PATCH", "creator/assistant/prefs", creator, { persona: "lan", mode: "preview" });
  });
});

describe("界面线索(当前)", () => {
  const said = (call: ScriptedCall) => {
    const last = call.messages.filter((m) => m.role === "user").at(-1) as { content: unknown };
    return typeof last.content === "string" ? last.content : JSON.stringify(last.content);
  };
  const ask = async (threadId: string, cue: Record<string, unknown>) => {
    calls.length = 0;
    const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text: "把这句改短一点", cue });
    expect(r.statusCode, r.body).toBe(201);
    await events(r.json().id);
    return /<ui_context>\n([\s\S]*?)\n<\/ui_context>/.exec(said(calls[0]!))?.[1]?.split("\n");
  };

  it("网页只传标识,服务端按最新的作品写成名字和第几拍;每句各带各的", async () => {
    script = () => ({ text: "好的。", usage: { input: 100, output: 10 } });
    const threadId = await newThread();
    expect(await ask(threadId, { page: "剧情", storyline: "main", selected: [{ kind: "shot", id: "light" }] })).toEqual([
      "当前页面:剧情", "剧情线:「主线」(id main)", "选中:分镜「夜里点灯」(id light)",
    ]);
    // 第二句换了位置:读的是最新的作品,别的作品里的标识、已经不在的拍查不到就不写
    expect(await ask(threadId, { page: "分镜", shot: "light", selected: [{ kind: "beat", id: "b1" }] })).toEqual([
      "当前页面:分镜", "打开着的分镜:「夜里点灯」(id light)", "选中:第 1 拍(id b1)",
    ]);
    expect(await ask(threadId, { page: "分镜", shot: "light", selected: [{ kind: "beat", id: "gone" }], language: "en" })).toEqual([
      "当前页面:分镜", "打开着的分镜:「夜里点灯」(id light)",
    ]);
    // 聊天记录里仍是用户自己说的话
    const detail = await api("GET", `creator/assistant/threads/${threadId}`, creator);
    expect(detail.json().messages[0].text).toBe("把这句改短一点");
  });

  it("种类不认识的线索 400", async () => {
    const threadId = await newThread();
    const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text: "你好", cue: { page: "剧情", selected: [{ kind: "work", id: "x" }] } });
    expect(r.statusCode).toBe(400);
  });
});

describe("对话", () => {
  it("开对话:只能在自己的作品里;别人看不到;列表按最近排", async () => {
    expect((await api("POST", "creator/assistant/threads", creator, { projectId: otherProjectId })).statusCode).toBe(404);
    expect((await api("POST", "creator/assistant/threads", plain, { projectId })).statusCode).toBe(403);
    const a = await newThread();
    const b = await newThread();
    const list = await api("GET", `creator/assistant/threads?projectId=${projectId}`, creator);
    expect(list.statusCode).toBe(200);
    const ids = (list.json().items as Array<{ id: string }>).map((t) => t.id);
    expect(ids.indexOf(b)).toBeLessThan(ids.indexOf(a));
    expect((await api("GET", `creator/assistant/threads/${a}`, other)).statusCode).toBe(404);
    expect((await api("GET", `creator/assistant/threads?projectId=${projectId}`, other)).json().items).toEqual([]);
  });
});

describe("一轮", () => {
  it("读作品再回答:事件流、消息落库、计费记到这一轮、标题取第一句", async () => {
    const threadId = await newThread();
    const r = await say(threadId, "这部作品讲的是什么故事呀,帮我概括一下好吗");
    expect(r.statusCode, r.body).toBe(201);
    const run = AssistantRunSchema.parse(r.json());
    expect(["queued", "running"]).toContain(run.status);

    const evs = await events(run.id);
    const types = evs.map((e) => e.type);
    expect(types[0]).toBe("status");
    expect(types).toContain("step");
    expect(types).toContain("text");
    expect(types.at(-1)).toBe("end");
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, i) => i + 1));
    const toolStart = evs.find((e) => e.type === "tool_start");
    expect(toolStart).toMatchObject({ name: "work_overview" });
    expect(toolStart && "label" in toolStart && toolStart.label).toBeTruthy();
    const toolEnd = evs.find((e) => e.type === "tool_end");
    expect(toolEnd).toMatchObject({ name: "work_overview", isError: false });
    const end = evs.at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run).toMatchObject({ status: "completed", stopReason: "completed", steps: 2, modelKey: mockModel, persona: "lan" });
    expect(end.run.usage).toEqual({ input: 2200, output: 800, cacheRead: 0, cacheWrite: 0 });

    // 第一句带上作品上下文,模型看得到作品名
    const first = calls[0]!.messages[0]!;
    expect(JSON.stringify(first.content)).toContain("灯塔守夜人");
    expect(calls[0]!.tools).toContain("work_overview");

    const ledger = await ledgerOf(run.id);
    expect(ledger).toHaveLength(2);
    expect(ledger.every((l) => l.skill === SKILL && l.status === "settled")).toBe(true);
    expect(end.run.costMilli).toBe(ledger.reduce((n, l) => n + Number(l.costMilli), 0));
    expect(end.run.costMilli).toBeGreaterThan(0);

    const detail = AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
    expect(detail.thread.title).toBe("这部作品讲的是什么故事呀,帮我概括一下好…");
    expect(detail.messages.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(detail.messages[0]!.text).toBe("这部作品讲的是什么故事呀,帮我概括一下好吗");
    expect(detail.messages[1]!.tools).toEqual([expect.objectContaining({ name: "work_overview", isError: false })]);
    expect(detail.messages[1]!.tools[0]!.summary).toBeTruthy();
    expect(detail.messages[2]!.text).toBe("这是一个灯塔守夜人的故事。");
    expect(detail.lastRun?.id).toBe(run.id);

    // 结束后重连:缓冲还在,按序号补发;after 之后没有的只给 end
    const replay = await events(run.id, 3);
    expect(replay[0]!.seq).toBe(4);
    expect(replay.at(-1)!.type).toBe("end");
    expect((await api("GET", `creator/assistant/runs/${run.id}/events`, other)).statusCode).toBe(404);
  });

  it("第二句接着上文,不再带作品上下文", async () => {
    const threadId = await newThread();
    await events((await say(threadId, "第一句")).json().id);
    calls.length = 0;
    script = () => ({ text: "好的" });
    const run = (await say(threadId, "第二句")).json();
    const end = (await events(run.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run.status).toBe("completed");
    const seen = calls[0]!.messages;
    expect(seen.filter((m) => m.role === "user")).toHaveLength(2);
    const last = JSON.stringify(seen.at(-1)!.content);
    expect(last).toContain("第二句");
    expect(last).not.toContain("灯塔守夜人");
  });

  it("同一个对话串行、同一个用户有并发上限;停止后从中断处接着跑", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    let seen: AbortSignal | undefined;
    script = async ({ signal }) => { seen = signal; await gate; return { text: "慢慢想好了" }; };
    const threadId = await newThread();
    const run = (await say(threadId, "慢一点回答")).json();
    await vi.waitFor(async () => expect(calls.length).toBe(1));

    const again = await say(threadId, "再说一句");
    expect(again.statusCode).toBe(409);
    expect(again.json().message).toBe("这个对话还在回答上一句");
    const elsewhere = await say(await newThread(), "另一个对话");
    expect(elsewhere.statusCode).toBe(409);
    expect(elsewhere.json().message).toMatch(/另一个对话还在进行/);
    expect((await api("PATCH", `creator/assistant/threads/${threadId}`, creator, { status: "archived" })).statusCode).toBe(409);

    const stopped = await api("POST", `creator/assistant/runs/${run.id}/cancel`, creator);
    expect(stopped.statusCode).toBe(200);
    // worker 形态的停止是通知过去的:等它真的送到正在进行的模型调用,再放模型回答
    await vi.waitFor(() => expect(seen?.aborted).toBe(true));
    open();
    const end = (await events(run.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run).toMatchObject({ status: "cancelled", stopReason: "cancelled" });
    // 渠道已经收下的调用照样结算(这里按不确定处理,留待对账)
    expect((await ledgerOf(run.id)).length).toBe(1);

    script = () => ({ text: "接着说完" });
    calls.length = 0;
    const resumed = await say(threadId);
    expect(resumed.statusCode, resumed.body).toBe(201);
    const end2 = (await events(resumed.json().id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end2.run.status).toBe("completed");
    expect(JSON.stringify(calls[0]!.messages.at(-1)!.content)).toContain("慢一点回答");
    const detail = (await api("GET", `creator/assistant/threads/${threadId}`, creator)).json();
    // 停止时的那条助手消息照样显示(标为没答完),但不回传给模型
    expect(detail.messages.map((m: { role: string; failed: boolean }) => [m.role, m.failed])).toEqual([["user", false], ["assistant", true], ["assistant", false]]);
    expect(calls[0]!.messages.filter((m) => m.role === "assistant")).toHaveLength(0);

    const nothing = await say(threadId);
    expect(nothing.statusCode).toBe(409);
    expect(nothing.json().message).toMatch(/没有可以接着跑/);
  });

  it("费用软上限、步数上限按设置收尾", async () => {
    await settings({ turnCostLimitMilli: 100 });
    script = () => ({ toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 1000 } });
    const costRun = (await say(await newThread(), "一直读")).json();
    const costEnd = (await events(costRun.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(costEnd.run).toMatchObject({ status: "completed", stopReason: "cost_limit", steps: 1 });
    // 到了上限、模型还没回答完:可以不说新话接着跑
    await settings({ turnCostLimitMilli: 3000 });
    script = () => ({ text: "读完了" });
    const goOn = await say(costRun.threadId);
    expect(goOn.statusCode, goOn.body).toBe(201);
    expect(((await events(goOn.json().id)).at(-1) as Extract<AssistantEvent, { type: "end" }>).run.status).toBe("completed");
    expect((await say(costRun.threadId)).statusCode).toBe(409);
    script = () => ({ toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 1000 } });

    await settings({ turnCostLimitMilli: 3000, maxSteps: 2 });
    const stepRun = (await say(await newThread(), "一直读")).json();
    const stepEnd = (await events(stepRun.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(stepEnd.run).toMatchObject({ status: "completed", stopReason: "max_steps", steps: 2 });

    // 创作者自己设的每轮点数上限(小秘书区 · 设置)代替平台的费用软上限,可高可低:调低时扣到自设的点数就停
    await settings({ turnCostLimitMilli: 1_000_000, maxSteps: 16 });
    expect((await api("PATCH", "creator/assistant/prefs", creator, { turnLimitMpt: 999 })).statusCode).toBe(400);
    const own = await api("PATCH", "creator/assistant/prefs", creator, { turnLimitMpt: 1000 });
    expect(own.statusCode, own.body).toBe(200);
    expect(own.json().turnLimitMpt).toBe(1000);
    script = () => ({ toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 50_000, output: 50_000 } });
    const ownRun = (await say(await newThread(), "一直读")).json();
    const ownEnd = (await events(ownRun.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(ownEnd.run).toMatchObject({ status: "completed", stopReason: "cost_limit", steps: 1 });
    expect(ownEnd.run.chatMpt).toBeGreaterThanOrEqual(1000);
    // 调高:平台的费用软上限很低,自设 1000 点,第一步之后不按平台的停,走到步数上限
    await settings({ turnCostLimitMilli: 100, maxSteps: 2 });
    await api("PATCH", "creator/assistant/prefs", creator, { turnLimitMpt: 1_000_000 });
    script = () => ({ toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 1000 } });
    const highEnd = (await events((await say(await newThread(), "一直读")).json().id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(highEnd.run).toMatchObject({ status: "completed", stopReason: "max_steps", steps: 2 });
    // 去掉自设上限:只按平台的
    expect((await api("PATCH", "creator/assistant/prefs", creator, { turnLimitMpt: null })).json().turnLimitMpt).toBeNull();
    await settings({ turnCostLimitMilli: 3000, maxSteps: 2 });
    script = () => ({ toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 1000 } });
  });

  it("对话太长装不下、整理也没成:以 context_full 结束,不多调对话模型;同一个对话再说一句也直接这样结束", async () => {
    contextWindow = 60_000;
    await settings({ turnCostLimitMilli: 1_000_000 });
    try {
      // 整理对话(ADR-093)写摘要的那次调用没有工具:让它出错,对话压不下来
      const chatCalls = () => calls.filter((c) => c.tools.length > 0).length;
      script = (call) => (call.tools.length ? { toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 55_000, output: 100 } } : { error: "上游 400 参数不对" });
      const before = chatCalls();
      const run = (await say(await newThread(), "读一遍")).json();
      const end = (await events(run.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
      expect(end.run).toMatchObject({ status: "completed", stopReason: "context_full", steps: 1, error: null });
      expect(chatCalls() - before).toBe(1);
      const ledger = await db.select().from(cAiLedger).where(and(eq(cAiLedger.originRef, run.id), eq(cAiLedger.status, "settled")));
      expect(ledger).toHaveLength(1);
      const again = (await say(run.threadId, "接着读")).json();
      const againEnd = (await events(again.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
      expect(againEnd.run).toMatchObject({ status: "completed", stopReason: "context_full", steps: 0, chatMpt: 0 });
      expect(chatCalls() - before).toBe(1);
    } finally {
      contextWindow = undefined;
      await settings({ turnCostLimitMilli: 3000 });
    }
  });

  it("模型出错:这一轮失败,错误给到界面,能接着跑", async () => {
    script = () => ({ error: "上游 400 参数不对" });
    const threadId = await newThread();
    const run = (await say(threadId, "出个错")).json();
    const end = (await events(run.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run.status).toBe("failed");
    expect(end.run.error).toContain("参数不对");
    script = () => ({ text: "好了" });
    const again = (await say(threadId)).json();
    expect(((await events(again.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>).run.status).toBe("completed");
  });

  it("服务重启打断的轮次:心跳超时标为 interrupted,事件流给出结局,可以接着跑", async () => {
    const threadId = await newThread();
    const run = (await say(threadId, "先说一句")).json();
    await events(run.id);
    // 造一条「别的进程在跑、心跳早停了」的记录
    const [{ userId }] = await db.select({ userId: cAssistantRuns.userId }).from(cAssistantRuns).where(eq(cAssistantRuns.id, run.id)) as [{ userId: string }];
    const [ghost] = await db.insert(cAssistantRuns).values({
      threadId, userId, projectId, status: "running", persona: "lan", promptVersion: 1, limits: {}, heartbeatAt: new Date(Date.now() - 120_000),
    }).returning();
    await app.get(AssistantService).sweep();
    const evs = await events(ghost!.id);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ type: "end", run: { status: "interrupted", error: expect.stringContaining("服务重启") } });
  });

  it("对话已归档或开关关着时不能发起", async () => {
    const threadId = await newThread();
    const archived = await api("PATCH", `creator/assistant/threads/${threadId}`, creator, { status: "archived" });
    expect(archived.statusCode).toBe(200);
    expect((await say(threadId, "还在吗")).statusCode).toBe(409);
    const list = (await api("GET", `creator/assistant/threads?projectId=${projectId}`, creator)).json().items as Array<{ id: string }>;
    expect(list.some((t) => t.id === threadId)).toBe(false);
    const live = await newThread();
    await settings({ enabled: false });
    expect((await say(live, "还在吗")).statusCode).toBe(503);
  });
});

describe("换模型续跑", () => {
  let server: Server;
  let hits = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits++;
      req.resume();
      res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "upstream busy" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await setSkillModels(app, admin, SKILL, mockModel);
  });

  it("第一个模型的渠道没收下请求:释放预占,改用下一个模型从同一处续跑", async () => {
    const port = (server.address() as AddressInfo).port;
    const channel = await createChannel(app, admin, { protocol: "aicloud", baseUrl: `http://127.0.0.1:${port}` });
    const busy = await createModel(app, admin, { channelId: channel, upstream: "deepseek-test", modality: "chat", cost: cost.chat(2, 8), name: "忙的模型" });
    await setSkillModels(app, admin, SKILL, [busy, mockModel]);
    script = () => ({ text: "备用模型回答" });
    const run = (await say(await newThread(), "试试")).json();
    const end = (await events(run.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(hits).toBeGreaterThan(0);
    expect(end.run).toMatchObject({ status: "completed", modelKey: mockModel, steps: 2 });
    const ledger = await ledgerOf(run.id);
    expect(ledger.map((l) => [l.modelKey, l.status]).sort()).toEqual([[busy, "released"], [mockModel, "settled"]].sort());
  });
});
