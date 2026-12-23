import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssistantRuns, cCodexEntities, cProjects, cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantThreadDetailSchema, type AssistantEvent } from "@actiwave/api";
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
 * 小秘书第二期的 skill_draft(ADR-088):调现有起草技能(视频提示词、图鉴资料、结局提示、章节结算),
 * 稿子暂存进改动卡片,应用后落库;费用来源 assistant、记在这一轮名下,写进这一轮的 creationMpt,成本算进软上限;
 * 目标只在暂存区时不起草;技能出错时工具结果是错误,不暂存。
 * 小秘书的模型换成按脚本回答的假模型,起草技能的渠道换成 mock(按测试给的回答)。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const DRAFT_SKILLS = ["shot.beat.videoprompt", "shot.beat.imageprompt", "codex.bio", "ending.hint", "chapter.recap"] as const;
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
const restores: Array<() => Promise<void>> = [];
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };
/** 起草技能收到的请求和要回的话 */
const drafted: ChatRequest[] = [];
let draftReply: (req: ChatRequest) => string = () => "";

const work = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "海边灯塔里,守夜人等一艘不会回来的船", chapters: [{ id: "ch_1", title: "守夜" }] },
  codex: [{ type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "花白头发,旧棉袄" } }],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", chapter: "ch_1", beats: [
      { id: "b1", description: "@老周 爬上灯塔", dialogue: [{ id: "l1", speaker: "老周", text: "今晚的雾比昨天还大。" }] },
      { id: "b2", description: "灯亮了,光柱扫过海面" },
    ] },
    { id: "dawn", title: "天亮", chapter: "ch_1", beats: [{ description: "雾散了,海上空无一物", dialogue: [{ speaker: "老周", text: "船没回来。" }] }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `drf_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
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

async function fresh(): Promise<{ projectId: string; threadId: string }> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  const projectId = imported.json().id as string;
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return { projectId, threadId: t.json().id as string };
}

async function turn(threadId: string, text: string): Promise<{ runId: string; events: AssistantEvent[] }> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return { runId: r.json().id as string, events: await events(r.json().id) };
}

/** 依次调这些工具(每步一个),最后收尾 */
const steps = (...toolCalls: Array<ScriptedReply["toolCalls"]>) =>
  ({ step }: ScriptedCall): ScriptedReply => (step <= toolCalls.length ? { text: "", toolCalls: toolCalls[step - 1], usage } : { text: "稿子放进卡片了。", usage });
const draftCall = (args: Record<string, unknown>) => [{ name: "skill_draft", args }];
const toolResults = (call: ScriptedCall) => call.messages.filter((m) => m.role === "toolResult").map((m) => JSON.stringify((m as { content?: unknown }).content ?? ""));
const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);

async function applyPending(threadId: string) {
  const d = await detail(threadId);
  const cs = d.changesets.find((c) => c.status === "pending");
  expect(cs).toBeDefined();
  const r = await api("POST", `creator/assistant/changesets/${cs!.id}/apply`, creator, {});
  expect(r.statusCode, r.body).toBe(200);
  return cs!;
}

const ledgerOf = (runId: string) => db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId), ne(cAiLedger.skill, "assistant.chat")));
const runRow = async (runId: string) => (await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId)))[0]!;

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  await joinPlan(db, c.id, "内测创作者");
  await app.get(CasbinService).reload();
  for (const skill of ["assistant.chat", ...DRAFT_SKILLS]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const model = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  for (const skill of ["assistant.chat", ...DRAFT_SKILLS]) await setSkillModels(app, admin, skill, model);
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new MockProvider({ reply: (req) => (drafted.push(req), draftReply(req)) }),
  );
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

beforeEach(() => {
  calls.length = 0;
  drafted.length = 0;
  draftReply = () => "";
});

afterAll(async () => {
  for (const restore of restores) await restore();
  await app?.close();
});

describe("小秘书 skill_draft", () => {
  it("视频提示词:按工作副本写、带上用户的要求,暂存为 AI 写;起草费用记在这一轮名下,应用后带指纹落库", async () => {
    const { projectId, threadId } = await fresh();
    draftReply = () => "冷色调,雾气弥漫的灯塔,老人缓缓爬上旋梯";
    script = steps(draftCall({ kind: "video_prompt", target: "夜里点灯", note: "冷色调" }));
    const { runId, events: ev } = await turn(threadId, "给第一镜写视频提示词,冷色调");
    expect(ev.find((e) => e.type === "tool_end")).toMatchObject({ name: "skill_draft", isError: false });
    expect(drafted).toHaveLength(2); // 两拍各一次
    expect(userOf(drafted[0]!)).toContain("创作者对写法的要求:冷色调");
    expect(userOf(drafted[0]!)).toContain("创作者的草稿:(没有"); // 要求单独一栏,不再混进草稿
    const result = toolResults(calls.at(-1)!).at(-1)!;
    expect(result).toContain("暂存");
    expect(result).toContain("这次起草花了");

    const rows = await ledgerOf(runId);
    expect(rows.map((r) => r.skill)).toEqual(["shot.beat.videoprompt", "shot.beat.videoprompt"]);
    const run = await runRow(runId);
    const draftMpt = rows.reduce((n, r) => n + Number(r.chargedMpt ?? r.listMpt ?? 0), 0);
    expect(Number(run.creationMpt)).toBe(draftMpt);
    expect(draftMpt).toBeGreaterThan(0);
    const allMilli = (await db.select().from(cAiLedger).where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, runId)))).reduce((n, r) => n + Number(r.costMilli ?? 0), 0);
    expect(Number(run.costMilli)).toBe(allMilli);

    const d = await detail(threadId);
    expect(d.messages.flatMap((m) => m.tools).find((t) => t.name === "skill_draft")?.label).toBe("AI 起草");
    const cs = await applyPending(threadId);
    expect(cs.items.map((c) => c.field)).toEqual(["视频提示词", "视频提示词"]);
    const [shot] = await db.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
    const beats = (shot!.doc as { beats: Array<{ videoprompt?: { src: string; text: string; sourceHash?: string } }> }).beats;
    expect(beats.map((b) => b.videoprompt?.src)).toEqual(["ai", "ai"]);
    expect(beats[0]!.videoprompt!.sourceHash).toBeTruthy();
  });

  it("画面提示词:AI 图节点按这一拍和开头时刻写,暂存为 AI 写,应用后写进画布板;不归哪一拍的节点只能润色", async () => {
    const { projectId, threadId } = await fresh();
    const board = {
      nodes: [
        { id: "node_ai1", kind: "imageAi", owner: { beatId: "b1", when: "start" } },
        { id: "node_free", kind: "imageAi", prompt: { src: "mine", text: "雾里一盏灯", writtenAt: "2026-12-19T00:00:00.000Z" } },
      ],
      beats: [{ beatId: "b1", first: { node: "node_ai1" } }],
    };
    await db.update(cShots).set({ board }).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
    draftReply = (req) => (userOf(req).includes("雾里一盏灯") ? "浓雾中一盏孤灯,冷色" : "灯塔旋梯,老人背影,冷色");
    script = steps(
      draftCall({ kind: "image_prompt", target: "夜里点灯", nodes: ["node_ai1"], note: "冷色" }),
      draftCall({ kind: "image_prompt", target: "夜里点灯", nodes: ["node_free"] }),
      draftCall({ kind: "image_prompt", target: "夜里点灯", nodes: ["node_free"], polish: true }),
    );
    const { runId, events: ev } = await turn(threadId, "两张 AI 图的画面提示词都重写一下,冷色");
    expect(ev.filter((e) => e.type === "tool_end").map((e) => (e as { isError: boolean }).isError)).toEqual([false, true, false]);
    expect(toolResults(calls.at(-1)!)[1]).toContain("不归哪一拍");
    expect(drafted).toHaveLength(2);
    expect(userOf(drafted[0]!)).toContain("画面时刻:这一拍开始时的画面");
    expect(userOf(drafted[0]!)).toContain("创作者对写法的要求:冷色");
    expect(userOf(drafted[1]!)).toContain("雾里一盏灯");
    expect((await ledgerOf(runId)).map((r) => r.skill)).toEqual(["shot.beat.imageprompt", "shot.beat.imageprompt"]);

    const cs = await applyPending(threadId);
    expect(cs.items.map((c) => [c.where, c.field, c.after])).toEqual([
      ["画布板 · AI 图(第 1 拍开头,还没有图)", "画面提示词", "AI 写:灯塔旋梯,老人背影,冷色"],
      ["画布板 · AI 图(还没有图)", "画面提示词", "AI 写:浓雾中一盏孤灯,冷色"],
    ]);
    const [shot] = await db.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
    const nodes = (shot!.board as { nodes: Array<{ id: string; prompt?: { src: string; text: string; sourceHash?: string } }> }).nodes;
    expect(nodes.map((n) => [n.id, n.prompt?.src, n.prompt?.text])).toEqual([
      ["node_ai1", "ai", "灯塔旋梯,老人背影,冷色"],
      ["node_free", "ai", "浓雾中一盏孤灯,冷色"],
    ]);
    expect(nodes[0]!.prompt!.sourceHash).toBeTruthy();
    expect(nodes[1]!.prompt!.sourceHash).toBeUndefined();
  });

  it("图鉴资料、结局提示、章节结算:各自暂存成对应字段,应用后写进条目、分镜和章节", async () => {
    const { projectId, threadId } = await fresh();
    draftReply = (req) => {
      const text = JSON.stringify(req.messages);
      if (text.includes("小传") || text.includes("图鉴")) return JSON.stringify({ title: "守灯人", intro: "守了三十年灯塔的老人", bio: "他年轻时出过海,后来只守着这盏灯。" });
      if (text.includes("结算") || text.includes("评语")) return JSON.stringify({ event: "点亮了灯塔", quotes: [{ speaker: "老周", text: "今晚的灯不能灭。" }] });
      return JSON.stringify({ hint: "多等一夜,也许船会回来", tone: "bad" });
    };
    script = steps(
      draftCall({ kind: "codex_entry", target: "老周" }),
      draftCall({ kind: "ending_hint", target: "天亮" }),
      draftCall({ kind: "chapter_recap", target: "守夜" }),
    );
    const { runId } = await turn(threadId, "把老周的图鉴、结局提示和这一章的结算都起个草");
    expect(drafted).toHaveLength(3);
    expect((await ledgerOf(runId)).map((r) => r.skill).sort()).toEqual(["chapter.recap", "codex.bio", "ending.hint"]);
    const cs = await applyPending(threadId);
    expect(cs.items.map((c) => c.field)).toEqual(expect.arrayContaining(["图鉴头衔", "图鉴一句介绍", "图鉴小传", "未达成提示", "结局基调", "章节结算"]));
    const [entry] = await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId));
    expect((entry!.doc as { player?: unknown }).player).toEqual({ title: "守灯人", intro: "守了三十年灯塔的老人", bio: "他年轻时出过海,后来只守着这盏灯。" });
    const [dawn] = await db.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "dawn")));
    expect((dawn!.doc as { ending?: unknown }).ending).toMatchObject({ hint: "多等一夜,也许船会回来", tone: "bad" });
    const [project] = await db.select().from(cProjects).where(eq(cProjects.id, projectId));
    const chapter = (project!.chapters as Array<{ id: string; recap?: { event: string; quotes: Array<{ speaker: string }> } }>)[0]!;
    expect(chapter.recap?.event).toBe("点亮了灯塔");
    expect(chapter.recap?.quotes[0]!.speaker).toBe(entry!.slug);
  });

  it("目标只在暂存区时不起草也不花钱;技能出错是工具错误,不暂存", async () => {
    const { threadId } = await fresh();
    script = steps(
      [{ name: "codex_edit", args: { edits: [{ action: "create", type: "character", name: "阿海" }] } }],
      draftCall({ kind: "codex_entry", target: "阿海" }),
    );
    const first = await turn(threadId, "新建阿海再写他的图鉴");
    expect(drafted).toHaveLength(0);
    expect(toolResults(calls.at(-1)!).at(-1)).toContain("还没应用");
    expect(await ledgerOf(first.runId)).toHaveLength(0);
    expect(Number((await runRow(first.runId)).creationMpt)).toBe(0);

    draftReply = () => "不是 JSON";
    script = steps(draftCall({ kind: "ending_hint", target: "天亮" }));
    const second = await turn(threadId, "写结局提示");
    const end = second.events.find((e) => e.type === "tool_end");
    expect(end).toMatchObject({ name: "skill_draft", isError: true });
    expect(toolResults(calls.at(-1)!).at(-1)).toContain("起草出错");
    const pending = (await detail(threadId)).changesets.filter((c) => c.status === "pending");
    expect(pending.flatMap((c) => c.items.map((x) => x.field))).not.toContain("结局未达成提示");
  });
});
