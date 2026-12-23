import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssistantCompactions, cAssistantControl, cAssistantMessages } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AiModelInfoSchema, AssistantEventSchema, AssistantThreadDetailSchema, type AssistantEvent, type AssistantRun } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, newModelKey, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { resetControl } from "./credit-fixtures";

/**
 * 对话压缩(ADR-093):模型上的上下文长度和压缩阈值,到阈值时先清旧的读取结果、不够再压成摘要,压完接着跑;
 * 计费、界面看到的记录、没压成时的退路。模型是按脚本回答的假模型,用量由脚本报。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const CHAT = "assistant.chat";
const UTIL = "assistant.util";
const THRESHOLD = 60_000;
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let projectId: string;
let channelId: string, chatModel: string, utilModel: string;
const restores: Array<() => Promise<void>> = [];

const isSummary = (call: ScriptedCall) => !!call.systemPrompt?.startsWith("你在整理一段对话");
let chat: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
let summary: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const chats: ScriptedCall[] = [];
const summaries: Array<{ call: ScriptedCall; model: string }> = [];

const LONG = "他守了三十年灯塔,记得每一条船的名字。".repeat(400);
const work = () => ({
  format: "actiwave.script", schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "守夜人等一艘不会回来的船" },
  codex: ["老周", "阿海", "船长", "灯娘", "渔妇", "少年", "信使", "医生", "木匠", "歌者", "邮差", "厨子", "画师", "乐手"].map((name) => ({ type: "character", name, profile: `${name}:${LONG}`, visual: { prompt: "旧棉袄" } })),
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [{ id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔" }] }, { id: "dawn", title: "天亮", beats: [{ description: "雾散了" }] }],
});
const NAMES = work().codex.map((c) => c.name);

const api = (method: "GET" | "POST" | "PATCH", url: string, headers = creator, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });
const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `cp_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { authorization: `Bearer ${r.json().accessToken}` };
};
const patchModel = (key: string, payload: Record<string, unknown>) => api("PATCH", `admin/ai/models/${key}`, admin, payload);
const modelInfo = async (key: string) => AiModelInfoSchema.parse(((await api("GET", "admin/ai/models", admin)).json().items as Array<{ key: string }>).find((m) => m.key === key));
const newThread = async (inWork = true) => (await api("POST", "creator/assistant/threads", creator, { projectId: inWork ? projectId : null })).json().id as string;
const events = async (runId: string): Promise<AssistantEvent[]> => {
  const r = await api("GET", `creator/assistant/runs/${runId}/events?after=0`);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
};
const turn = async (threadId: string, text: string): Promise<{ run: AssistantRun; events: AssistantEvent[] }> => {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  const evs = await events(r.json().id);
  return { run: (evs.at(-1) as Extract<AssistantEvent, { type: "end" }>).run, events: evs };
};
const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`)).json());
const compactions = (threadId: string) => db.select().from(cAssistantCompactions).where(eq(cAssistantCompactions.threadId, threadId)).orderBy(asc(cAssistantCompactions.createdAt));
const ledger = (runId: string, skill: string) => db.select().from(cAiLedger).where(and(eq(cAiLedger.originRef, runId), eq(cAiLedger.skill, skill)));
const compactEvents = (evs: AssistantEvent[]) => evs.filter((e): e is Extract<AssistantEvent, { type: "compact" }> => e.type === "compact");
const textOf = (m: unknown) => JSON.stringify((m as { content: unknown }).content);

/** 聊到阈值:三轮长回答,最后一轮报的用量到了阈值 */
async function longThread(inWork = true): Promise<string> {
  const threadId = await newThread(inWork);
  const sizes = [25_000, 40_000, THRESHOLD];
  for (const [i, input] of sizes.entries()) {
    chat = () => ({ text: `第 ${i + 1} 次的回答:${"雾".repeat(9_000)}`, usage: { input, output: 100 } });
    await turn(threadId, i === 0 ? "以后都用第二人称写" : `第 ${i + 1} 个问题`);
  }
  chats.length = 0;
  return threadId;
}

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = await register("admin");
  creator = await register("creator");
  await app.get(CasbinService).reload();
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  projectId = imported.json().id;

  restores.push(await snapshotSkill(db, CHAT), await snapshotSkill(db, UTIL));
  channelId = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const price = { modality: "chat" as const, channelId, cost: cost.chat(1, 1) };
  chatModel = await createModel(app, admin, { ...price, upstream: "mock-chat", name: "模拟对话" });
  utilModel = await createModel(app, admin, { ...price, upstream: "mock-util", name: "模拟摘要" });
  await setSkillModels(app, admin, CHAT, chatModel);
  await setSkillModels(app, admin, UTIL, []);
  expect((await patchModel(chatModel, { contextWindow: 200_000, compactThreshold: THRESHOLD })).statusCode).toBe(200);

  type WithModel = { modelOf: (c: KernelCandidate, n: number) => KernelModel };
  const original = (AssistantRunner.prototype as unknown as WithModel).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as WithModel, "modelOf").mockImplementation(function (this: unknown, c, n) {
    return { ...original.call(this as WithModel, c, n), script: (call: ScriptedCall) => {
      if (!isSummary(call)) return chats.push(call), chat(call);
      summaries.push({ call, model: c.modelKey });
      return summary(call);
    } };
  });
});

afterAll(async () => {
  vi.restoreAllMocks();
  for (const restore of restores) await restore();
  await db.delete(cAssistantControl);
  await app.close();
  await db.$client.end();
});

beforeEach(async () => {
  chats.length = 0;
  summaries.length = 0;
  chat = () => ({ text: "好的", usage: { input: 30_000, output: 100 } });
  summary = () => ({ text: "## 创作者要什么\n全篇用第二人称", usage: { input: 9_000, output: 400 } });
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 1_000_000, fullWorkContextTokens: 2_000 });
});

describe("模型上的上下文长度和压缩阈值", () => {
  it("留空用自动值;阈值要配得上上下文长度;只有文本模型能填;复制时带上", async () => {
    expect(await modelInfo(utilModel)).toMatchObject({ contextWindow: null, compactThreshold: null, autoContextWindow: 128_000 });
    expect((await patchModel(utilModel, { compactThreshold: 110_000 })).json().message).toContain("八成");
    expect((await patchModel(utilModel, { compactThreshold: 39_999 })).statusCode).toBe(400);
    expect((await patchModel(utilModel, { contextWindow: 1_000_000, compactThreshold: 110_000 })).statusCode).toBe(200);
    expect(await modelInfo(utilModel)).toMatchObject({ contextWindow: 1_000_000, compactThreshold: 110_000 });
    // 上下文长度改小、原来的阈值就配不上了
    expect((await patchModel(utilModel, { contextWindow: 128_000 })).statusCode).toBe(400);
    expect((await patchModel(utilModel, { name: "模拟摘要" })).statusCode).toBe(200);

    const second = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock2.local" });
    const key = newModelKey("copy");
    expect((await api("POST", `admin/ai/models/${utilModel}/copy`, admin, { channelId: second, key, name: "复制的" })).statusCode).toBe(201);
    expect(await modelInfo(key)).toMatchObject({ contextWindow: 1_000_000, compactThreshold: 110_000 });
    expect((await patchModel(utilModel, { contextWindow: null, compactThreshold: null })).statusCode).toBe(200);

    const image = await createModel(app, admin, { channelId, upstream: "mock-image", modality: "image", cost: cost.image(100) });
    expect((await patchModel(image, { contextWindow: 100_000 })).json().message).toContain("只有文本模型");
  });
});

/** 一步读一个人物,读满 count 个之后回答;用量按发过来的长度报:系统提示和工具约 2 万,中文一字一个 token */
const readUpTo = (count: number) => ({ messages }: ScriptedCall): ScriptedReply => {
  const input = 20_000 + messages.reduce((n, m) => n + textOf(m).length, 0);
  const read = chats.length - 1;
  return read < count ? { toolCalls: [{ name: "codex_get", args: { entities: [NAMES[read % NAMES.length]] } }], usage: { input, output: 50 } } : { text: "读完了", usage: { input, output: 50 } };
};

describe("第一层:清理旧的读取结果", () => {
  it("前一问读了很多:到阈值清掉前一问的读取结果,接着跑完;不调摘要模型,界面记录不变", async () => {
    const threadId = await newThread();
    chat = readUpTo(7);
    await turn(threadId, "把人物读一半");
    chats.length = 0;
    const { run, events: evs } = await turn(threadId, "再读几个");
    expect(run).toMatchObject({ status: "completed", stopReason: "completed", steps: 8 });
    const rows = await compactions(threadId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ summarySeq: null, head: null, modelKey: null });
    expect(rows[0]!.tokensBefore).toBeGreaterThanOrEqual(THRESHOLD);
    expect(rows[0]!.tokensAfter).toBeLessThan(THRESHOLD * 0.75);
    expect(summaries).toHaveLength(0);
    expect(compactEvents(evs).map((e) => [e.running, e.compaction])).toEqual([[true, null], [false, null]]);

    const results = chats.at(-1)!.messages.filter((m) => m.role === "toolResult").map(textOf);
    expect(results).toHaveLength(14);
    expect(results[0]).toContain("较早的读取结果已清理");
    // 正在回答的这一问里读到的都在
    expect(results.slice(7).every((t) => t.includes("记得每一条船的名字"))).toBe(true);
    // 库里的消息没动
    const stored = await db.select().from(cAssistantMessages).where(and(eq(cAssistantMessages.threadId, threadId), eq(cAssistantMessages.role, "toolResult")));
    expect(stored.every((r) => !JSON.stringify(r.content).includes("已清理"))).toBe(true);
    const view = await detail(threadId);
    expect(view.compactions).toEqual([]);
    expect(view.messages.flatMap((m) => m.tools)).toHaveLength(14);
  });
});

describe("第二层:压成摘要", () => {
  it("说下一句时到了阈值:先压成摘要再回答;摘要的费用算进对话;之后几轮用同一份摘要", async () => {
    const threadId = await longThread();
    chat = () => ({ text: "接着说", usage: { input: 28_000, output: 100 } });
    const { run, events: evs } = await turn(threadId, "那就这样改");
    expect(run).toMatchObject({ status: "completed", stopReason: "completed", steps: 1 });
    const [row, ...more] = await compactions(threadId);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ modelKey: chatModel, runId: run.id });
    expect(row!.tokensAfter).toBeLessThan(row!.tokensBefore / 2);

    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.call.tools).toEqual([]);
    const asked = textOf(summaries[0]!.call.messages[0]);
    expect(asked).toContain("以后都用第二人称写");
    expect(asked).not.toContain("work_context");

    const sent = chats[0]!.messages;
    const head = textOf(sent[0]);
    for (const has of ["conversation_summary", "全篇用第二人称", "以后都用第二人称写", "work_context"]) expect(head).toContain(has);
    expect(textOf(sent.at(-1))).toContain("那就这样改");
    expect(JSON.stringify(sent)).not.toContain("第 1 次的回答");

    // 计费:摘要记在 assistant.util 名下,和对话一起算这一轮的对话花费,不算创作
    const [util] = await ledger(run.id, UTIL);
    const [own] = await ledger(run.id, CHAT);
    expect(util).toMatchObject({ status: "settled", modelKey: chatModel });
    expect(run.costMilli).toBe(Number(util!.costMilli) + Number(own!.costMilli));
    expect(run.chatMpt).toBe(Number(util!.chargedMpt ?? util!.listMpt) + Number(own!.chargedMpt ?? own!.listMpt));
    expect(run.creationMpt).toBe(0);

    const done = compactEvents(evs);
    expect(done).toHaveLength(2);
    expect(done[1]!.compaction).toEqual({ id: row!.id, seq: row!.seq });
    const view = await detail(threadId);
    expect(view.compactions).toEqual([{ id: row!.id, seq: row!.seq }]);
    expect(view.messages.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["以后都用第二人称写", "第 2 个问题", "第 3 个问题", "那就这样改"]);

    chats.length = 0;
    await turn(threadId, "再来一句");
    expect(await compactions(threadId)).toHaveLength(1);
    expect(JSON.stringify(chats[0]!.messages.slice(0, 1))).toBe(JSON.stringify(sent.slice(0, 1)));
    expect(textOf(chats[0]!.messages.at(-1))).not.toContain("备忘");
  });

  it("不在作品里的对话也会压:只留摘要和原话,没有作品上下文(ADR-094)", async () => {
    const threadId = await longThread(false);
    chat = () => ({ text: "接着说", usage: { input: 28_000, output: 100 } });
    const { run } = await turn(threadId, "点数用完了怎么办");
    expect(run).toMatchObject({ status: "completed", stopReason: "completed" });
    expect(await compactions(threadId)).toHaveLength(1);
    const head = textOf(chats[0]!.messages[0]);
    for (const has of ["conversation_summary", "以后都用第二人称写"]) expect(head).toContain(has);
    for (const no of ["work_context", "pending_changes", "备忘"]) expect(head).not.toContain(no);
    expect(textOf(chats[0]!.messages.at(-1))).toContain("点数用完了怎么办");
  });

  it("一问里读得太多:中途压成摘要再接着读,读到的内容给写摘要的模型看", async () => {
    const threadId = await newThread();
    chat = readUpTo(NAMES.length);
    const { run } = await turn(threadId, "把人物都读一遍,找出矛盾");
    expect(run).toMatchObject({ status: "completed", stopReason: "completed", steps: NAMES.length + 1 });
    const rows = await compactions(threadId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.summarySeq !== null && r.tokensAfter < THRESHOLD * 0.75)).toBe(true);
    expect(textOf(summaries[0]!.call.messages[0])).toContain("记得每一条船的名字");
    expect(textOf(chats.at(-1)!.messages[0])).toContain("把人物都读一遍,找出矛盾");
    expect((await detail(threadId)).compactions).toHaveLength(rows.length);
  });

  it("技能「小秘书整理对话」配了模型就用它写摘要", async () => {
    await setSkillModels(app, admin, UTIL, utilModel);
    try {
      const threadId = await longThread();
      const { run } = await turn(threadId, "接着改");
      expect(run.modelKey).toBe(chatModel);
      expect(summaries.map((s) => s.model)).toEqual([utilModel]);
      expect((await compactions(threadId))[0]!.modelKey).toBe(utilModel);
    } finally {
      await setSkillModels(app, admin, UTIL, []);
    }
  });

  it("摘要没写成:这一轮照常回答,不记压缩;下一轮再试", async () => {
    const threadId = await longThread();
    summary = () => ({ error: "上游 400 参数不对" });
    const { run } = await turn(threadId, "接着改");
    expect(run).toMatchObject({ status: "completed", stopReason: "completed" });
    expect(await compactions(threadId)).toEqual([]);
    expect(JSON.stringify(chats[0]!.messages)).toContain("第 1 次的回答");
    summary = () => ({ text: "这次写成了" });
    chat = () => ({ text: "好", usage: { input: THRESHOLD + 10, output: 10 } });
    await turn(threadId, "再接着改");
    await turn(threadId, "还有");
    expect((await compactions(threadId)).at(-1)?.head).toContain("这次写成了");
  });

  it("整理到一半点停止:这一轮停下,不留压缩记录", async () => {
    const threadId = await longThread();
    let waiting!: () => void;
    const started = new Promise<void>((r) => (waiting = r));
    summary = (call) => new Promise((resolve) => {
      waiting();
      call.signal?.addEventListener("abort", () => resolve({ text: "晚了" }), { once: true });
    });
    const created = (await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text: "接着改" })).json();
    await started;
    await api("POST", `creator/assistant/runs/${created.id}/cancel`);
    const end = (await events(created.id)).at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run.status).toBe("cancelled");
    expect(chats).toHaveLength(0);
    expect(await compactions(threadId)).toEqual([]);
  });
});
