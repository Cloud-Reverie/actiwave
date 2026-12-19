import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 这个文件固定按 worker 形态跑(ADR-090):在导入配置之前设好
vi.hoisted(() => {
  process.env.ASSISTANT_EXECUTION = "worker";
});

import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssistantControl, cAssistantEvents, cAssistantRuns, contentMigrations, serviceHeartbeats } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, type AssistantEvent } from "@actiwave/api";
import { assistantWorker, createTestApp, startAssistantWorker } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { AssistantService } from "../src/modules/assistant/assistant.service";
import { AssistantWorker, DRAIN_MS, WORKER_APP } from "../src/modules/assistant/worker";
import { pruneEvents } from "../src/modules/assistant/event-log";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { resetControl } from "./credit-fixtures";

/**
 * 小秘书的 worker 形态(ADR-090):对话接口只排队、读事件表,worker 领活、跑循环、写事件。
 * 部署停机时这一步结束后让出、重新排队,下一个 worker 接着跑;等不及的打断,可以接着跑。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL = "assistant.chat";
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let projectId: string, otherProjectId: string;
let restoreSkill: () => Promise<void>;
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];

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

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `wk_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { authorization: `Bearer ${r.json().accessToken}` };
};

const api = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

const settings = (patch: Record<string, unknown>) => api("PATCH", "admin/assistant/settings", admin, patch);

async function events(runId: string, after = 0, headers = creator): Promise<AssistantEvent[]> {
  const r = await api("GET", `creator/assistant/runs/${runId}/events?after=${after}`, headers);
  expect(r.statusCode, r.body).toBe(200);
  return r.body.split("\n\n").map((b) => b.trim()).filter((b) => b.startsWith("data: "))
    .map((b) => JSON.parse(b.slice(6))).filter((e) => e.type !== "ping").map((e) => AssistantEventSchema.parse(e));
}

const say = (threadId: string, text?: string, headers = creator) =>
  api("POST", `creator/assistant/threads/${threadId}/runs`, headers, text === undefined ? {} : { text });

const newThread = async (headers = creator, project = projectId) => {
  const r = await api("POST", "creator/assistant/threads", headers, { projectId: project });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};

const runRow = async (id: string) => (await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, id)))[0]!;
const endOf = (evs: AssistantEvent[]) => evs.at(-1) as Extract<AssistantEvent, { type: "end" }>;
const deferred = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
};

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  await app.get(CasbinService).reload();
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  projectId = imported.json().id;
  otherProjectId = (await api("POST", "creator/projects/import", other, { script: work() })).json().id;

  restoreSkill = await snapshotSkill(db, SKILL);
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const model = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  await setSkillModels(app, admin, SKILL, model);

  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
});

afterAll(async () => {
  vi.restoreAllMocks();
  AssistantWorker.drainMs = DRAIN_MS;
  await restoreSkill?.();
  await db.delete(cAssistantControl);
  await app.close();
  await db.$client.end();
});

beforeEach(async () => {
  calls.length = 0;
  AssistantWorker.drainMs = DRAIN_MS;
  script = ({ step }) => (step === 1
    ? { text: "我先看一下。", toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 500 } }
    : { text: "这是一个灯塔守夜人的故事。", usage: { input: 1200, output: 300 } });
  await settings({ enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1, platformConcurrency: 4 });
});

describe("worker 形态", () => {
  it("worker 领走排队的一轮,事件写进事件表(文字片段合并),断线凭序号补发;结束 10 分钟后删掉事件", async () => {
    const worker = assistantWorker!.get(AssistantWorker);
    const threadId = await newThread();
    const run = (await say(threadId, "讲讲这个故事")).json();
    const evs = await events(run.id);
    expect(endOf(evs).run).toMatchObject({ status: "completed", steps: 2 });
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, i) => i + 1));
    expect((await runRow(run.id)).worker).toBe(worker.instance);
    // 文字两段发过来,写进表里是一条
    const texts = evs.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta);
    expect(texts).toContain("这是一个灯塔守夜人的故事。");
    const stored = await db.select().from(cAssistantEvents).where(eq(cAssistantEvents.runId, run.id)).orderBy(asc(cAssistantEvents.seq));
    expect(stored).toHaveLength(evs.length);
    // 从中间重连:只补后面的
    const tail = await events(run.id, 3);
    expect(tail.map((e) => e.seq)).toEqual(evs.slice(3).map((e) => e.seq));
    // 结束 10 分钟后删掉;事件流照样给出结局(从库里补)
    await db.update(cAssistantRuns).set({ finishedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(cAssistantRuns.id, run.id));
    expect(await pruneEvents()).toBeGreaterThanOrEqual(evs.length);
    const late = await events(run.id, 0);
    expect(late).toHaveLength(1);
    expect(endOf(late).run.status).toBe("completed");
  });

  it("部署停机:这一步结束后让出、重新排队,下一个 worker 从那里接着跑;步数、花费接着记", async () => {
    const hold = deferred();
    // 续跑时内核的步数从 1 重新数,所以按历史最后一条判断走到哪儿了
    script = async ({ messages }) => {
      if (messages.at(-1)?.role !== "toolResult") {
        await hold.promise;
        return { text: "我先看一下。", toolCalls: [{ name: "work_overview", args: {} }], usage: { input: 1000, output: 500 } };
      }
      return { text: "看完了,是灯塔守夜人的故事。", usage: { input: 1200, output: 300 } };
    };
    const threadId = await newThread();
    const run = (await say(threadId, "讲讲这个故事")).json();
    await vi.waitFor(() => expect(calls.length).toBe(1));

    const first = assistantWorker!;
    const closing = first.close();
    hold.open();
    await closing;
    const parked = await runRow(run.id);
    expect(parked).toMatchObject({ status: "queued", worker: null, steps: 1 });
    expect(Number(parked.costMilli)).toBeGreaterThan(0);
    const before = await db.select().from(cAssistantEvents).where(eq(cAssistantEvents.runId, run.id)).orderBy(asc(cAssistantEvents.seq));
    expect((before.at(-1)!.event as { type: string; status?: string })).toMatchObject({ type: "status", status: "queued" });
    expect(before.some((e) => (e.event as { type: string }).type === "end")).toBe(false);

    await startAssistantWorker();
    const evs = await events(run.id);
    const end = endOf(evs);
    expect(end.run).toMatchObject({ status: "completed", steps: 2 });
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, i) => i + 1));
    expect(evs.filter((e) => e.type === "status").map((e) => (e as { status: string }).status)).toEqual(["running", "queued", "running", "completed"]);
    // 第二次调用接着第一步的工具结果,用户的话只有一条
    expect(calls).toHaveLength(2);
    expect(calls[1]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "toolResult"]);
    // 两次模型调用都记在这一轮名下,花费累计
    const ledger = await db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, run.id)));
    expect(ledger).toHaveLength(2);
    expect(Number(end.run.costMilli)).toBe(ledger.reduce((sum, r) => sum + Number(r.costMilli ?? 0), 0));
  });

  it("停机等不及让出的(一步太长)直接打断,记成被打断,用户可以接着跑", async () => {
    AssistantWorker.drainMs = 200;
    script = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      return { text: "慢慢想好了" };
    };
    const threadId = await newThread();
    const run = (await say(threadId, "慢一点")).json();
    await vi.waitFor(() => expect(calls.length).toBe(1));
    await assistantWorker!.close();
    const row = await runRow(run.id);
    expect(row).toMatchObject({ status: "interrupted", stopReason: "interrupted" });
    expect(row.error).toContain("部署打断");
    expect(endOf(await events(run.id)).run.status).toBe("interrupted");

    AssistantWorker.drainMs = DRAIN_MS;
    await startAssistantWorker();
    script = () => ({ text: "接着说完" });
    const again = await say(threadId);
    expect(again.statusCode, again.body).toBe(201);
    expect(endOf(await events(again.json().id)).run.status).toBe("completed");
  });

  it("全平台上限:名额满了就在库里排着,没人领时停止直接结束;前一轮结束后接着领", async () => {
    await settings({ platformConcurrency: 1 });
    const hold = deferred();
    script = async () => {
      await hold.promise;
      return { text: "好了" };
    };
    const busy = (await say(await newThread(), "占着名额")).json();
    await vi.waitFor(() => expect(calls.length).toBe(1));

    const waiting = (await say(await newThread(other, otherProjectId), "排队", other)).json();
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(await runRow(waiting.id)).toMatchObject({ status: "queued", worker: null });
    const stopped = await api("POST", `creator/assistant/runs/${waiting.id}/cancel`, other);
    expect(stopped.json()).toMatchObject({ status: "cancelled" });
    expect(endOf(await events(waiting.id, 0, other)).run.status).toBe("cancelled");

    const next = (await say(await newThread(other, otherProjectId), "再排一个", other)).json();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await runRow(next.id)).worker).toBeNull();
    hold.open();
    expect(endOf(await events(busy.id)).run.status).toBe("completed");
    expect(endOf(await events(next.id, 0, other)).run.status).toBe("completed");
    expect(calls).toHaveLength(2);
  });

  it("内容迁移没开放时 worker 报「等待开放」、不领活;开放后领走", async () => {
    await assistantWorker!.close();
    const threadId = await newThread();
    const run = (await say(threadId, "讲讲")).json();
    await db.insert(contentMigrations).values({ id: "9999-99-not-known-yet" } as typeof contentMigrations.$inferInsert);
    try {
      const worker = await startAssistantWorker(false);
      const instance = worker.get(AssistantWorker).instance;
      await vi.waitFor(async () => {
        const [beat] = await db.select().from(serviceHeartbeats).where(and(eq(serviceHeartbeats.app, WORKER_APP), eq(serviceHeartbeats.instance, instance)));
        expect(beat?.state).toBe("waiting");
      });
      // 监控页按心跳列出小秘书 worker
      const monitor = await api("GET", "admin/monitor/services", admin);
      expect(monitor.json().services).toContainEqual(expect.objectContaining({ app: "assistant", instance, status: "online" }));
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(await runRow(run.id)).toMatchObject({ status: "queued", worker: null });
    } finally {
      await db.delete(contentMigrations).where(eq(contentMigrations.id, "9999-99-not-known-yet"));
    }
    await assistantWorker!.get(AssistantWorker).ready;
    expect(endOf(await events(run.id)).run.status).toBe("completed");
  });

  it("领走了却没了心跳(worker 崩了)的标为被打断;没人领的排队不算,排了 30 分钟以上的才结束", async () => {
    const threadId = await newThread();
    const done = (await say(threadId, "先说一句")).json();
    await events(done.id);
    const [{ userId }] = await db.select({ userId: cAssistantRuns.userId }).from(cAssistantRuns).where(eq(cAssistantRuns.id, done.id)) as [{ userId: string }];
    const old = new Date(Date.now() - 120_000);
    await assistantWorker!.close();
    const [ghost] = await db.insert(cAssistantRuns).values({ threadId, userId, projectId, status: "running", worker: "gone", persona: "lan", promptVersion: 1, limits: {}, heartbeatAt: old }).returning();
    const [queued] = await db.insert(cAssistantRuns).values({ threadId: await newThread(), userId, projectId, status: "queued", persona: "lan", promptVersion: 1, limits: {}, heartbeatAt: old }).returning();
    const longAgo = new Date(Date.now() - 31 * 60_000);
    const [stuck] = await db.insert(cAssistantRuns).values({ threadId: await newThread(), userId, projectId, status: "queued", persona: "lan", promptVersion: 1, limits: {}, createdAt: longAgo }).returning();
    await app.get(AssistantService).sweep();
    expect(await runRow(ghost!.id)).toMatchObject({ status: "interrupted" });
    expect(await runRow(queued!.id)).toMatchObject({ status: "queued" });
    expect(await runRow(stuck!.id)).toMatchObject({ status: "interrupted", error: "排队太久还没轮到,可以接着跑" });
    await db.update(cAssistantRuns).set({ status: "cancelled" }).where(eq(cAssistantRuns.id, queued!.id));
    await startAssistantWorker();
  });
});
