import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAiSkillModels, cAssets, cAssistantRuns, cCodexEntities, cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantRunSchema, AssistantThreadDetailSchema, type AssistantEvent } from "@actiwave/api";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { finishImage } from "./finish-image";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { LlmService, type KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书一次给全片生成(ADR-096):media_generate 的 shots="all" 跳过已经有的、正在出的;codex_generate 给所有人物出定妆照、
 * 给设定出其他角度和定场图,先出好的自动用上,已经有的、正在出的不重出,没有定妆照的人物先跳过,额度不够整批不受理;
 * prompts_write 确认后几拍一起写,写好的放进改动卡片,应用后落库,停下来再提只写剩下的。
 * 小秘书的模型换成按脚本回答的假模型,写提示词的渠道换成 mock;图片、视频的任务不跑 agent,测试里直接把任务标成生成好。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let creatorId: string;
const restores: Array<() => Promise<void>> = [];
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };
/** 写提示词的技能收到的请求和要回的话 */
const drafted: ChatRequest[] = [];
let draftReply: (req: ChatRequest) => string = () => "";
/** 哪些请求一直等到被停止(和真的渠道一样,停止信号来了就报错) */
let hangs: (req: ChatRequest) => boolean = () => false;
class PromptModel extends MockProvider {
  override async chat(req: ChatRequest) {
    if (hangs(req)) await new Promise((_, reject) => req.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
    return super.chat(req);
  }
}
const PROMPT_SKILL = "shot.beat.videoprompt";
const IMAGE_SKILLS = ["shot.beat.frame", "codex.entity.character.imageset.generate", "codex.entity.scene.imageset.generate"];

const work = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "海边灯塔里,守夜人等一艘不会回来的船" },
  codex: [
    { type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "花白头发,旧棉袄" } },
    { type: "character", name: "小满", profile: "老周的孙女", visual: { prompt: "短发,黄雨衣" } },
    { type: "scene", name: "灯塔", profile: "海边的白色灯塔", visual: { prompt: "" } },
  ],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", beats: [
      { id: "b1", description: "@老周 爬上灯塔", durationMs: 6000, dialogue: [
        { id: "l1", speaker: "老周", text: "今晚的雾比昨天还大。" },
        { id: "l2", speaker: "老周", text: "船怕是回不来了。" },
      ] },
      { id: "b2", description: "灯亮了", durationMs: 6000, dialogue: [] },
    ] },
    { id: "dawn", title: "天亮", beats: [{ id: "b9", description: "雾散了,海上空无一物", durationMs: 6000, dialogue: [] }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `gen_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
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

/** 一部新作品和它上面的一个对话 */
async function fresh(): Promise<{ projectId: string; threadId: string }> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  const projectId = imported.json().id as string;
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return { projectId, threadId: t.json().id as string };
}

async function turn(threadId: string, text: string): Promise<AssistantEvent[]> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return events(r.json().id);
}

const calling = (toolCalls: ScriptedReply["toolCalls"], reply = "好的。") =>
  ({ step }: ScriptedCall): ScriptedReply => (step === 1 ? { text: "", toolCalls, usage } : { text: reply, usage });
const say = (text: string) => (): ScriptedReply => ({ text, usage });
const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
async function lastCard(threadId: string) {
  const tools = (await detail(threadId)).messages.flatMap((m) => m.tools).filter((t) => t.action);
  expect(tools.length).toBeGreaterThan(0);
  const t = tools.at(-1)!;
  if (t.action!.kind !== "media_generate") throw new Error("不是生成卡");
  return { callId: t.callId, action: t.action! };
}
const confirm = (threadId: string, callId: string, payload?: Record<string, unknown>) =>
  api("POST", `creator/assistant/threads/${threadId}/actions/${encodeURIComponent(callId)}/confirm`, creator, payload);
const lastUserText = (call: ScriptedCall) => JSON.stringify([...call.messages].reverse().find((m) => m.role === "user")?.content ?? "");

/** 模拟 agent 生成好(设定图走真的完成,见 finish-image.ts):临时文件放进存储,任务标成 ready;画布板上的图没挑过时先出好的直接用上(ADR-094) */
async function finish(assetIds: string[]) {
  for (const id of assetIds) {
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, id));
    if ((row!.provenance as { entitySlug?: string }).entitySlug) { await finishImage(db, storage, id); continue; }
    const ext = row!.kind === "audio" ? "mp3" : row!.kind === "video" ? "mp4" : "png";
    const key = `${row!.projectId}/tmp/${id}.${ext}`;
    await storage.put(key, new Uint8Array([1, 2, 3, 4]));
    await db.update(cAssets).set({ status: "ready", storageKey: key }).where(eq(cAssets.id, id));
    const { shotId, nodeId } = row!.provenance as { shotId?: string; nodeId?: string };
    if (!shotId || !nodeId) continue;
    const where = and(eq(cShots.projectId, row!.projectId), eq(cShots.slug, shotId));
    const [shot] = await db.select({ board: cShots.board }).from(cShots).where(where);
    const board = shot!.board as { nodes: Array<Record<string, unknown>> };
    await db.update(cShots).set({ board: { ...board, nodes: board.nodes.map((n) => (n.id === nodeId && !n.picked ? { ...n, picked: { assetId: id } } : n)) } }).where(where);
  }
}
const cardOf = async (projectId: string, name: string) => {
  const rows = await db.select().from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId));
  return rows.find((r) => (r.doc as { name: string }).name === name)!;
};
const assetsOf = (projectId: string) => db.select().from(cAssets).where(eq(cAssets.projectId, projectId));
const toolText = (call: ScriptedCall) => call.messages.filter((m) => m.role === "toolResult").map((m) => JSON.stringify((m as { content?: unknown }).content ?? "")).at(-1) ?? "";
async function run(threadId: string, callId: string): Promise<string> {
  const r = await confirm(threadId, callId);
  expect(r.statusCode, r.body).toBe(201);
  await events(r.json().id);
  return r.json().id as string;
}
const promptCard = async (threadId: string) => {
  const t = (await detail(threadId)).messages.flatMap((m) => m.tools).filter((x) => x.action).at(-1)!;
  if (t.action!.kind !== "prompts_write") throw new Error("不是写提示词的卡");
  return { callId: t.callId, action: t.action! };
};
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);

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
  for (const skill of ["assistant.chat", PROMPT_SKILL, "video.beat", ...IMAGE_SKILLS]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const chat = await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" });
  for (const skill of ["assistant.chat", PROMPT_SKILL]) await setSkillModels(app, admin, skill, chat);
  const image = await createModel(app, admin, { channelId: mock, upstream: `gen-image-${randomUUID()}`, modality: "image", cost: cost.image(25) });
  for (const skill of IMAGE_SKILLS) await setSkillModels(app, admin, skill, image);
  await setSkillModels(app, admin, "video.beat", await createModel(app, admin, { channelId: mock, upstream: `gen-video-${randomUUID()}`, modality: "video", cost: cost.clip({ "6s": 2000, "10s": 4000 }) }));
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new PromptModel({ reply: (req) => (drafted.push(req), draftReply(req)) }),
  );
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

beforeEach(() => {
  calls.length = 0;
  drafted.length = 0;
  draftReply = () => "";
  hangs = () => false;
});

afterAll(async () => {
  vi.restoreAllMocks();
  for (const r of restores) await r();
  await app.close();
  await db.$client.end();
});

describe("一次给全片出首帧、视频(ADR-096)", () => {
  it("shots=all:每一拍都在卡上;出着的不重出,出好的也不重出,点名的照样重出", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "media_generate", args: { kind: "frame", shots: "all" } }]);
    await turn(threadId, "全片都出首帧");
    const first = await lastCard(threadId);
    expect(first.action.shots.map((s) => s.id)).toEqual(["light", "dawn"]);
    expect(first.action.items.map((i) => [i.beatId, i.category])).toEqual([["b1", "go"], ["b2", "go"], ["b9", "go"]]);
    await run(threadId, first.callId);
    const made = await assetsOf(projectId);

    // 正在出:没有可以出的,不出卡
    await turn(threadId, "再出一遍全片");
    const none = (await detail(threadId)).messages.flatMap((m) => m.tools).at(-1)!;
    expect(none).toMatchObject({ name: "media_generate", isError: false });
    expect(none.action ?? null).toBeNull();
    expect(toolText(calls.at(-1)!)).toContain("3 拍正在出图");

    await finish(made.map((a) => a.id));
    await turn(threadId, "全片再看看");
    expect(toolText(calls.at(-1)!)).toContain("3 拍已经有首帧");

    script = calling([{ name: "media_generate", args: { kind: "frame", shots: [{ shot: "夜里点灯", beats: [2] }, { shot: "天亮" }] } }]);
    await turn(threadId, "第一镜第二拍重出,天亮也看看");
    const again = await lastCard(threadId);
    expect(again.action.items.map((i) => [i.beatId, i.category, i.named ?? false])).toEqual([["b2", "go", true], ["b9", "done", false]]);
    expect(again.action.count).toBe(1);
    const before = (await assetsOf(projectId)).length;
    await run(threadId, again.callId);
    expect((await assetsOf(projectId)).length).toBeGreaterThan(before);
    // 已经有的不算跳过
    expect((await detail(threadId)).actions.at(-1)).toMatchObject({ remaining: 0 });
  });
});

describe("定妆照和设定图(codex_generate,ADR-096、ADR-098)", () => {
  it("定妆照:所有人物一张卡,每人两张;确认后任务记在这一轮名下;先出好的自动用上,已经有的不重出", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "codex_generate", args: { kind: "anchor", entities: "all" } }]);
    await turn(threadId, "给所有人物出定妆照");
    const { callId, action } = await lastCard(threadId);
    expect(action).toMatchObject({ media: "anchor", shots: [], count: 2, pending: false, short: false });
    expect(action.entities!.map((e) => e.name).sort()).toEqual(["小满", "老周"]);
    expect(action.items.map((i) => [i.category, i.amount])).toEqual([["go", 2], ["go", 2]]);
    expect(action.estimateMpt).toBe(action.items.reduce((n, i) => n + i.estimateMpt!, 0));
    expect(action.estimateMpt).toBeGreaterThan(0);

    const runId = await run(threadId, callId);
    const made = await assetsOf(projectId);
    // 一张图一个任务:两个人物各两张
    expect(made).toHaveLength(4);
    expect(made.every((a) => (a.provenance as { slot?: string }).slot === "anchor" && (a.provenance as { originRunId?: string }).originRunId === runId)).toBe(true);
    const ledger = await db.select().from(cAiLedger).where(eq(cAiLedger.originRef, runId));
    expect(ledger).toHaveLength(4);
    expect(ledger.every((l) => l.origin === "assistant")).toBe(true);
    expect(ledger.reduce((n, l) => n + Number(l.listMpt), 0)).toBe(action.items.reduce((n, i) => n + i.estimateListMpt!, 0));

    await turn(threadId, "再出一遍");
    expect(toolText(calls.at(-1)!)).toContain("2 个人物正在出图");
    const zhou = await cardOf(projectId, "老周");
    const ofZhou = (a: { provenance: unknown }) => (a.provenance as { entitySlug: string }).entitySlug === zhou.slug;
    await finish(made.filter(ofZhou).map((a) => a.id));
    expect((await cardOf(projectId, "老周")).doc).toMatchObject({ visual: { anchor: { assetId: expect.any(String) } } });
    await turn(threadId, "还差谁");
    expect(toolText(calls.at(-1)!)).toContain("1 个人物已经有定妆照");
    await finish(made.filter((a) => !ofZhou(a)).map((a) => a.id));
    await turn(threadId, "现在呢");
    expect(toolText(calls.at(-1)!)).toContain("2 个人物已经有定妆照");
    // 全部出好时告诉小秘书去哪里换
    expect(JSON.stringify(calls.map((c) => c.messages))).toContain("想换由用户在「人物与场景」点图挑别的");

    // 点名重出:再出一轮,现在用的不换
    script = calling([{ name: "codex_generate", args: { kind: "anchor", entities: ["小满"], redo: true } }]);
    await turn(threadId, "小满重出一次");
    const redo = await lastCard(threadId);
    expect(redo.action.items.map((i) => [i.label, i.category])).toEqual([["小满", "go"]]);
    const using = (await cardOf(projectId, "小满")).doc as { visual: { anchor: { assetId: string } } };
    await run(threadId, redo.callId);
    await finish((await assetsOf(projectId)).filter((a) => a.status !== "ready").map((a) => a.id));
    expect((await cardOf(projectId, "小满")).doc).toMatchObject({ visual: { anchor: using.visual.anchor } });
  });

  it("设定图:没有定妆照的人物缺省跳过,卡上选了直接出才出;场景照出;出卡后设定变了不能确认", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "codex_generate", args: { kind: "imageset", entities: "all" } }]);
    await turn(threadId, "设定图都出了");
    const { callId, action } = await lastCard(threadId);
    expect(Object.fromEntries(action.items.map((i) => [i.label, [i.category, i.slots!.length, i.amount]]))).toEqual({ 老周: ["noAnchor", 5, 5], 小满: ["noAnchor", 5, 5], 灯塔: ["go", 1, 2] });
    expect(action.count).toBe(1);

    const r = await confirm(threadId, callId, { answers: { noAnchor: "go" } });
    expect(r.statusCode, r.body).toBe(201);
    await events(r.json().id);
    const made = await assetsOf(projectId);
    // 两个人物各五个角度各一张,场景两张定场图
    expect(made).toHaveLength(12);
    expect(made.every((a) => !(a.provenance as { referenceAssetId?: string }).referenceAssetId)).toBe(true);
    expect((await detail(threadId)).actions.at(-1)).toMatchObject({ media: "imageset", total: 12, remaining: 0 });

    const other = await fresh();
    await turn(other.threadId, "设定图都出了");
    const stale = await lastCard(other.threadId);
    const scene = await cardOf(other.projectId, "灯塔");
    await db.update(cCodexEntities).set({ doc: sql`jsonb_set(${cCodexEntities.doc}, '{type}', '"item"'::jsonb)` }).where(eq(cCodexEntities.id, scene.id));
    const res = await confirm(other.threadId, stale.callId);
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain("出卡之后变了");
    expect(await assetsOf(other.projectId)).toHaveLength(0);
  });

  it("后台没有可用的出图模型:说明原因,不出估价是 0 的卡", async () => {
    const skill = "codex.entity.scene.imageset.generate";
    const restore = await snapshotSkill(db, skill);
    try {
      await db.delete(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
      const { threadId } = await fresh();
      script = calling([{ name: "codex_generate", args: { kind: "imageset", type: "scene", entities: "all" } }]);
      await turn(threadId, "场景的设定图都出了");
      expect(toolText(calls.at(-1)!)).toContain("后台还没有给「场景图」配置出图模型");
      expect((await detail(threadId)).messages.flatMap((m) => m.tools).every((t) => !t.action)).toBe(true);
    } finally {
      await restore();
    }
  });

  it("刚改的外观还没应用:不出卡,请用户先应用", async () => {
    const { threadId } = await fresh();
    const edit = { name: "codex_edit", args: { edits: [{ action: "update", entity: "老周", appearance: "光头,旧棉袄" }] } };
    script = calling([edit, { name: "codex_generate", args: { kind: "anchor", entities: "all" } }]);
    await turn(threadId, "老周改成光头,再出定妆照");
    const tools = (await detail(threadId)).messages.flatMap((m) => m.tools);
    expect(tools.at(-1)).toMatchObject({ name: "codex_generate", isError: true });
    expect(tools.at(-1)!.action ?? null).toBeNull();
    expect(toolText(calls.at(-1)!)).toContain("老周");
  });
});

describe("批量写视频提示词(prompts_write,ADR-096)", () => {
  const promptsOf = async (projectId: string) => {
    const rows = await db.select({ slug: cShots.slug, doc: cShots.doc }).from(cShots).where(eq(cShots.projectId, projectId));
    return Object.fromEntries(rows.flatMap((r) => (r.doc as { beats: Array<{ id: string; videoprompt?: { src: string; text: string; sourceHash?: unknown } }> }).beats.map((b) => [b.id, b.videoprompt])));
  };

  it("全片:确认之前不写;确认后每拍一次、带上用户的要求,写好的在改动卡片里,应用后落库;再提只写新加的", async () => {
    const { projectId, threadId } = await fresh();
    draftReply = () => "雾夜灯塔,冷色,缓慢推近";
    script = calling([{ name: "prompts_write", args: { shots: "all", note: "冷色调" } }]);
    const proposed = await turn(threadId, "全片的视频提示词都写了,冷色调");
    const end = proposed.find((e) => e.type === "end");
    expect(end?.type === "end" && end.run.stopReason).toBe("confirm");
    expect(drafted).toHaveLength(0);
    const { callId, action } = await promptCard(threadId);
    expect(action).toMatchObject({ count: 3, own: 0, fresh: 0, note: "冷色调", short: false, shots: [{ id: "light" }, { id: "dawn" }] });
    expect(action.estimateMpt).toBeGreaterThan(0);

    const runId = await run(threadId, callId);
    expect(drafted).toHaveLength(3);
    expect(drafted.every((d) => userOf(d).includes("创作者对写法的要求:冷色调"))).toBe(true);
    let d = await detail(threadId);
    expect(d.actions.at(-1)).toMatchObject({ callId, kind: "prompts_write", status: "done", total: 3, done: 3, remaining: 0, error: null });
    expect(d.actions.at(-1)!.spentMpt).toBeGreaterThan(0);
    const cs = d.changesets.at(-1)!;
    expect(cs).toMatchObject({ status: "pending", runId });
    expect(cs.items.map((c) => c.field)).toEqual(["视频提示词", "视频提示词", "视频提示词"]);
    expect(Object.values(await promptsOf(projectId)).every((p) => p === undefined)).toBe(true);

    const applied = await api("POST", `creator/assistant/changesets/${cs.id}/apply`, creator, {});
    expect(applied.statusCode, applied.body).toBe(200);
    const saved = await promptsOf(projectId);
    expect(Object.values(saved).map((p) => [p?.src, !!p?.sourceHash])).toEqual([["ai", true], ["ai", true], ["ai", true]]);

    drafted.length = 0;
    await turn(threadId, "再写一遍");
    expect(lastUserText(calls.at(-1)!)).toContain("写好 3 拍");
    expect(toolText(calls.at(-1)!)).toContain("3 拍 AI 写过、还对得上剧本");
    expect(drafted).toHaveLength(0);
  });

  it("用户自己写的不动;连着出错就停下,写好的留着,再提只写剩下的", async () => {
    const { projectId, threadId } = await fresh();
    await db.update(cShots).set({ doc: sql`jsonb_set(${cShots.doc}, '{beats,0,videoprompt}', ${JSON.stringify({ src: "mine", text: "我自己写的", writtenAt: "2026-12-24T00:00:00.000Z" })}::jsonb)` })
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
    script = calling([{ name: "prompts_write", args: { shots: "all" } }]);
    await turn(threadId, "全片提示词");
    const card = await promptCard(threadId);
    expect(card.action).toMatchObject({ count: 2, own: 1 });
    draftReply = (req) => (userOf(req).includes("灯亮了") ? "灯塔亮起" : "");
    await run(threadId, card.callId);
    const d = await detail(threadId);
    expect(d.actions.at(-1)).toMatchObject({ status: "done", total: 2, done: 1, remaining: 1 });
    expect(d.actions.at(-1)!.error).toContain("AI 这次没有写出内容");
    expect(d.changesets.at(-1)!.items).toHaveLength(1);

    draftReply = () => "雾散之后的海";
    await turn(threadId, "接着写");
    expect(lastUserText(calls.at(-1)!)).toContain("还有 1 拍没写成");
    const rest = await promptCard(threadId);
    expect(rest.action.beats.map((b) => b.beatId)).toEqual(["b9"]);
    await run(threadId, rest.callId);
    expect((await detail(threadId)).changesets.at(-1)!.items).toHaveLength(2);
    expect((await detail(threadId)).changesets.filter((c) => c.status === "pending")).toHaveLength(1);
  });

  it("一拍都没写成:这一轮记为出错,没有改动卡片;停止时写好的留着", async () => {
    const { threadId } = await fresh();
    script = calling([{ name: "prompts_write", args: { shots: "all" } }]);
    await turn(threadId, "全片提示词");
    await run(threadId, (await promptCard(threadId)).callId);
    const failed = await detail(threadId);
    expect(failed.actions.at(-1)).toMatchObject({ status: "failed", done: 0 });
    expect(failed.changesets).toHaveLength(0);

    await turn(threadId, "再试一次");
    const { callId } = await promptCard(threadId);
    draftReply = () => "灯塔亮起";
    hangs = (req) => !userOf(req).includes("灯亮了");
    const r = await confirm(threadId, callId);
    expect(r.statusCode, r.body).toBe(201);
    const runId = r.json().id as string;
    for (let i = 0; i < 50; i++) {
      const [row] = await db.select({ action: cAssistantRuns.action }).from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
      if ((row!.action as { done?: number }).done === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect((await api("POST", `creator/assistant/runs/${runId}/cancel`, creator)).statusCode).toBeLessThan(300);
    await events(runId);
    const d = await detail(threadId);
    expect(d.actions.at(-1)).toMatchObject({ status: "stopped", done: 1, remaining: 2 });
    expect(d.changesets.at(-1)).toMatchObject({ status: "pending" });
    expect(d.changesets.at(-1)!.items).toHaveLength(1);
  });
});
