import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssistantControl, cCodexEntities, cLocalizations, cProjects, cShotRestorePoints, cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import {
  AssistantApplyResultSchema, AssistantAuditPageSchema, AssistantAuditRunDetailSchema, AssistantChangesetSchema, AssistantEventSchema,
  AssistantThreadDetailSchema, AssistantUndoResultSchema, type AssistantChangeset, type AssistantEvent,
} from "@actiwave/api";
import type { ChapterRoute, Graph, Shot } from "@actiwave/dsl";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { lockAssistantChangesets } from "../src/content-migration/assistant-changesets";
import type { MigrationTx } from "../src/content-migration/storyboard-rework";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { resetControl } from "./credit-fixtures";

/**
 * 小秘书第一期(ADR-087):写类工具暂存、改动卡片、应用、放弃、撤销、冲突、提问暂停、数据结构升级后的锁定;
 * 第二期(ADR-088):新建分镜、剧情图、删除前查引用。
 * 模型换成按脚本回答的假模型(不发网络请求)。每个用例导入一部新作品,互不影响。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL = "assistant.chat";
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let restoreSkill: () => Promise<void>;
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
    { id: "light", title: "夜里点灯", beats: [{ id: "b1", description: "@老周 爬上灯塔", dialogue: [{ id: "l1", speaker: "老周", text: "今晚有雾。" }, { id: "l2", speaker: "老周", text: "船该回来了。" }] }] },
    { id: "dawn", title: "天亮", beats: [{ description: "雾散了,海上空无一物" }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `cs_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { authorization: `Bearer ${r.json().accessToken}` };
};

const api = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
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

/** 说一句,等这一轮结束 */
async function turn(threadId: string, text: string): Promise<AssistantEvent[]> {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  return events(r.json().id);
}

/** 第一步调这些工具,第二步收尾 */
const calling = (toolCalls: ScriptedReply["toolCalls"], reply = "改好了,请在卡片上看一下再应用。") =>
  ({ step }: ScriptedCall): ScriptedReply => (step === 1 ? { text: "", toolCalls, usage } : { text: reply, usage });

const setLine = (line: string, text: string) => ({ name: "shot_edit", args: { shot: "light", edits: [{ action: "set_line", line, text }] } });

const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());

const shotOf = async (projectId: string, slug = "light") => {
  const [row] = await db.select({ doc: cShots.doc, revision: cShots.revision }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug)));
  return { shot: row!.doc as Shot, revision: row!.revision };
};
const lineText = async (projectId: string, line: string) => (await shotOf(projectId)).shot.beats.flatMap((b) => b.dialogue).find((l) => l.id === line)?.text;

/** 网页编辑器那样改一句台词(带旧值) */
async function editLine(projectId: string, line: string, old: string, value: string) {
  const r = await api("POST", `creator/projects/${projectId}/shots/light/ops`, creator, {
    batchId: randomUUID(), ops: [{ op: "set", target: { kind: "line", beat: "b1", line }, field: "text", old, value }],
  });
  expect(r.statusCode, r.body).toBe(200);
}

const apply = async (id: string, body: Record<string, unknown> = {}, headers = creator) => api("POST", `creator/assistant/changesets/${id}/apply`, headers, body);
const undo = async (id: string, body: Record<string, unknown> = {}) => api("POST", `creator/assistant/changesets/${id}/undo`, creator, body);

/** 这个对话里待应用的那一批 */
async function pendingOf(threadId: string): Promise<AssistantChangeset> {
  const cs = (await detail(threadId)).changesets.filter((c) => c.status === "pending");
  expect(cs).toHaveLength(1);
  return cs[0]!;
}

/** 最后一次模型调用收到的用户消息 */
const lastUserText = (call: ScriptedCall) => JSON.stringify([...call.messages].reverse().find((m) => m.role === "user")?.content ?? "");

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  await app.get(CasbinService).reload();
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
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await restoreSkill?.();
  await db.delete(cAssistantControl);
  await app.close();
  await db.$client.end();
});

beforeEach(() => {
  calls.length = 0;
});

describe("暂存、应用、撤销", () => {
  it("改台词:暂存不动作品,卡片实时推;应用写进作品并留恢复点;撤销逐字还原", async () => {
    const { projectId, threadId } = await fresh();
    const before = await shotOf(projectId);
    script = calling([setLine("l1", "今晚雾很大,船怕是回不来了。")]);
    const evs = await turn(threadId, "老周第一句改得重一点");

    const pushed = evs.filter((e): e is Extract<AssistantEvent, { type: "changeset" }> => e.type === "changeset");
    expect(pushed).toHaveLength(1);
    expect(pushed[0]!.changeset.items).toEqual([expect.objectContaining({ kind: "set", before: "今晚有雾。", after: "今晚雾很大,船怕是回不来了。", state: "pending" })]);
    expect((evs.at(-1) as Extract<AssistantEvent, { type: "end" }>).run.stopReason).toBe("completed");
    // 模型拿到的结果说明只是暂存
    expect(JSON.stringify(calls[1]!.messages.at(-1))).toContain("修改已暂存");
    expect(calls[0]!.tools).toEqual(expect.arrayContaining(["shot_edit", "codex_edit", "work_edit_meta", "text_replace", "ask_user"]));
    expect(await shotOf(projectId)).toEqual(before);

    const card = await pendingOf(threadId);
    expect(card).toMatchObject({ runId: (evs.at(-1) as Extract<AssistantEvent, { type: "end" }>).run.id, undoable: false, appliedAt: null });
    const tools = (await detail(threadId)).messages[1]!.tools;
    expect(tools).toEqual([expect.objectContaining({ name: "shot_edit", label: "改分镜", isError: false })]);

    expect((await apply(card.id, {}, other)).statusCode).toBe(404);
    const applied = AssistantApplyResultSchema.parse((await apply(card.id)).json());
    expect(applied.applied).toBe(true);
    expect(applied.changeset).toMatchObject({ status: "applied", undoable: true });
    expect(applied.changeset.items[0]!.state).toBe("applied");
    expect(await lineText(projectId, "l1")).toBe("今晚雾很大,船怕是回不来了。");
    const points = await db.select().from(cShotRestorePoints).where(and(eq(cShotRestorePoints.projectId, projectId), eq(cShotRestorePoints.shotSlug, "light")));
    expect(points.map((p) => p.reason)).toEqual(["assistant"]);
    expect((await apply(card.id)).statusCode).toBe(409);

    const undone = AssistantUndoResultSchema.parse((await undo(card.id)).json());
    expect(undone.done).toBe(true);
    expect(undone.changeset).toMatchObject({ status: "undone", undoable: false });
    expect(undone.changeset.items[0]!.state).toBe("undone");
    expect((await shotOf(projectId)).shot).toEqual(before.shot);
    expect((await undo(card.id)).statusCode).toBe(409);
  });

  it("新建设定条目、改作品标题:应用写进去,撤销删掉新条目、标题还原", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([
      { name: "codex_edit", args: { edits: [{ action: "create", type: "character", name: "阿海", profile: "老周的儿子,十年前出海" }] } },
      { name: "work_edit_meta", args: { title: "雾港灯塔" } },
    ]);
    await turn(threadId, "加一个人物阿海,作品改名雾港灯塔");
    const card = await pendingOf(threadId);
    expect(card.items.map((i) => [i.group.res, i.kind])).toEqual([["codex", "create"], ["project", "set"]]);

    expect(AssistantApplyResultSchema.parse((await apply(card.id)).json()).applied).toBe(true);
    const names = async () => (await db.select({ name: cCodexEntities.name }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId))).map((r) => r.name).sort();
    const title = async () => (await db.select({ title: cProjects.title }).from(cProjects).where(eq(cProjects.id, projectId)))[0]!.title;
    expect(await names()).toEqual(["老周", "阿海"].sort());
    expect(await title()).toBe("雾港灯塔");

    expect(AssistantUndoResultSchema.parse((await undo(card.id)).json()).done).toBe(true);
    expect(await names()).toEqual(["老周"]);
    expect(await title()).toBe("灯塔守夜人");
  });

  it("接着说「再改改」:改的是同一批,同一处只留一项(原 = 最初的,改 = 最后的)", async () => {
    const { threadId } = await fresh();
    script = calling([setLine("l1", "雾大了。")]);
    await turn(threadId, "第一句改改");
    const first = await pendingOf(threadId);
    script = calling([setLine("l1", "雾越来越大了。")]);
    await turn(threadId, "再重一点");
    const second = await pendingOf(threadId);
    expect(second.id).toBe(first.id);
    expect(second.items).toEqual([expect.objectContaining({ before: "今晚有雾。", after: "雾越来越大了。" })]);
  });

  it("写类工具参数不对:错误还给模型,不暂存", async () => {
    const { threadId } = await fresh();
    script = calling([setLine("l_nope", "随便")], "那句台词没找到。");
    const evs = await turn(threadId, "改一句不存在的");
    expect(evs.some((e) => e.type === "changeset")).toBe(false);
    expect(evs.find((e) => e.type === "tool_end")).toMatchObject({ name: "shot_edit", isError: true });
    expect((await detail(threadId)).changesets).toEqual([]);
  });
});

describe("冲突", () => {
  it("应用时同一处已被改过:一项都不写,标出冲突;选跳过冲突项后应用其余", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "shot_edit", args: { shot: "light", edits: [
      { action: "set_line", line: "l1", text: "雾大了。" },
      { action: "set_beat", beat: 1, description: "@老周 提着灯爬上灯塔" },
    ] } }]);
    await turn(threadId, "改一下第一拍");
    const card = await pendingOf(threadId);
    expect(card.items).toHaveLength(2);
    await editLine(projectId, "l1", "今晚有雾。", "我自己改的。");

    const blocked = AssistantApplyResultSchema.parse((await apply(card.id)).json());
    expect(blocked.applied).toBe(false);
    expect(blocked.changeset.status).toBe("pending");
    expect(blocked.changeset.items.map((i) => [i.state, i.current])).toEqual([["conflict", "我自己改的。"], ["pending", null]]);
    expect((await shotOf(projectId)).shot.beats[0]!.description).toBe("@老周 爬上灯塔");

    const done = AssistantApplyResultSchema.parse((await apply(card.id, { skipConflicts: true })).json());
    expect(done.applied).toBe(true);
    expect(done.changeset.items.map((i) => i.state)).toEqual(["skipped", "applied"]);
    expect(await lineText(projectId, "l1")).toBe("我自己改的。");
    expect((await shotOf(projectId)).shot.beats[0]!.description).toBe("@老周 提着灯爬上灯塔");
  });

  it("撤销时这一处之后又被改过:等用户决定;保留现在的或还原成应用前的", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "shot_edit", args: { shot: "light", edits: [
      { action: "set_line", line: "l1", text: "雾大了。" },
      { action: "set_line", line: "l2", text: "船回不来了。" },
    ] } }]);
    await turn(threadId, "两句都改");
    const card = await pendingOf(threadId);
    await apply(card.id);
    await editLine(projectId, "l1", "雾大了。", "后来又改的。");
    await editLine(projectId, "l2", "船回不来了。", "第二句也改了。");

    const partial = AssistantUndoResultSchema.parse((await undo(card.id)).json());
    expect(partial.done).toBe(false);
    expect(partial.changeset).toMatchObject({ status: "applied", undoable: true });
    expect(partial.changeset.items.map((i) => [i.state, i.current])).toEqual([["undo_conflict", "后来又改的。"], ["undo_conflict", "第二句也改了。"]]);

    const [a, b] = partial.changeset.items;
    const finished = AssistantUndoResultSchema.parse((await undo(card.id, { decisions: { [a!.id]: "keep", [b!.id]: "restore" } })).json());
    expect(finished.done).toBe(true);
    expect(finished.changeset.status).toBe("undone");
    expect(finished.changeset.items.map((i) => i.state)).toEqual(["kept", "undone"]);
    expect(await lineText(projectId, "l1")).toBe("后来又改的。");
    expect(await lineText(projectId, "l2")).toBe("船该回来了。");
  });

  it("新一轮开始前:暂存里和最新内容对不上的项去掉,并告诉模型", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "shot_edit", args: { shot: "light", edits: [
      { action: "set_line", line: "l1", text: "雾大了。" },
      { action: "set_line", line: "l2", text: "船回不来了。" },
    ] } }]);
    await turn(threadId, "两句都改");
    await editLine(projectId, "l1", "今晚有雾。", "我先改了。");

    script = ({ step }) => (step === 1 ? { text: "好的。", usage } : { text: "", usage });
    calls.length = 0;
    await turn(threadId, "继续");
    expect(lastUserText(calls[0]!)).toContain("对不上");
    expect(lastUserText(calls[0]!)).toContain("雾大了。");
    const card = await pendingOf(threadId);
    expect(card.items).toEqual([expect.objectContaining({ after: "船回不来了。" })]);
  });
});

describe("放弃、提问、权限", () => {
  it("放弃之后:卡片标为放弃,下一轮告诉模型", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([setLine("l1", "雾大了。")]);
    await turn(threadId, "改第一句");
    const card = await pendingOf(threadId);
    const r = await api("POST", `creator/assistant/changesets/${card.id}/discard`, creator);
    expect(r.statusCode, r.body).toBe(200);
    expect(AssistantChangesetSchema.parse(r.json()).status).toBe("discarded");
    expect((await api("POST", `creator/assistant/changesets/${card.id}/discard`, creator)).statusCode).toBe(409);
    expect(await lineText(projectId, "l1")).toBe("今晚有雾。");

    script = ({ step }) => (step === 1 ? { text: "好。", usage } : { text: "", usage });
    calls.length = 0;
    await turn(threadId, "那算了");
    expect(lastUserText(calls[0]!)).toContain("用户放弃了");
    calls.length = 0;
    await turn(threadId, "嗯");
    expect(lastUserText(calls[0]!)).not.toContain("放弃");
  });

  it("ask_user:这一轮停下等用户,消息里带问题和选项", async () => {
    const { threadId } = await fresh();
    script = () => ({ text: "", toolCalls: [{ name: "ask_user", args: { question: "要改哪一句?", options: ["第一句", "第二句"] } }], usage });
    const evs = await turn(threadId, "改一句");
    const end = evs.at(-1) as Extract<AssistantEvent, { type: "end" }>;
    expect(end.run).toMatchObject({ status: "completed", stopReason: "ask_user", steps: 1 });
    expect(calls).toHaveLength(1);
    const tool = (await detail(threadId)).messages[1]!.tools[0]!;
    expect(tool).toMatchObject({ name: "ask_user", label: "问你", ask: { question: "要改哪一句?", options: ["第一句", "第二句"] } });
  });
});

describe("结构改动", () => {
  const graphOf = async (projectId: string) => {
    const r = await api("GET", `creator/projects/${projectId}/graph?storyline=main`, creator);
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as { graph: Graph; version: number; route: ChapterRoute | null; routeVersion: number };
  };
  const shotRow = async (projectId: string, slug: string) =>
    (await db.select({ title: cShots.title, doc: cShots.doc }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug))))[0];
  const nextOf = (g: Graph, from: string) => g.edges.filter((e) => e.from === from).map((e) => e.to);

  it("新建分镜插在两镜之间:应用插一行分镜,剧情图先存历史(标明小秘书改之前)再保存;撤销删掉这一镜、图回到原样", async () => {
    const { projectId, threadId } = await fresh();
    const before = await graphOf(projectId);
    script = calling([{ name: "shot_create", args: {
      title: "雾里来船", beats: [{ description: "雾里亮起一盏船灯", lines: [{ speaker: "老周", text: "是你吗?" }] }], after: "夜里点灯", before: "天亮",
    } }]);
    await turn(threadId, "点灯和天亮之间加一镜,雾里来了一条船");
    const card = await pendingOf(threadId);
    expect(card.items.map((i) => [i.group.res, i.field, i.kind])).toEqual([["shot", "新建分镜", "create"], ["graph", "加进剧情线", "insert"]]);
    expect(await graphOf(projectId)).toEqual(before);

    expect(AssistantApplyResultSchema.parse((await apply(card.id)).json()).applied).toBe(true);
    const after = await graphOf(projectId);
    expect(after.version).toBe(before.version + 1);
    const node = after.graph.nodes.find((n) => n.kind === "shot" && n.shot !== "light") as Extract<Graph["nodes"][number], { kind: "shot" }>;
    expect(nextOf(after.graph, "n_a")).toEqual([node.id]);
    expect(nextOf(after.graph, node.id)).toEqual(["n_end"]);
    const row = await shotRow(projectId, node.shot);
    expect(row?.title).toBe("雾里来船");
    expect((row?.doc as Shot).beats[0]!.dialogue[0]).toMatchObject({ speaker: "老周", text: "是你吗?" });
    const history = (await api("GET", `creator/projects/${projectId}/graph/history?storyline=main`, creator)).json().items;
    expect(history[0]).toMatchObject({ by: "assistant", graph: before.graph });

    expect(AssistantUndoResultSchema.parse((await undo(card.id)).json()).done).toBe(true);
    expect(await shotRow(projectId, node.shot)).toBeUndefined();
    expect((await graphOf(projectId)).graph).toEqual(before.graph);
  });

  it("应用前别人在剧情页存过图:改动在最新的图上重放,两边的修改都在", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "story_edit", args: { edits: [{ action: "set_edge", from: "夜里点灯", to: "天亮", label: "等到天亮" }] } }]);
    await turn(threadId, "点灯到天亮的连线写上「等到天亮」");
    const card = await pendingOf(threadId);
    const mine = await graphOf(projectId);
    const graph = { ...mine.graph, edges: mine.graph.edges.map((e) => (e.from === "n_start" ? { ...e, label: "开场" } : e)) };
    const saved = await api("PUT", `creator/projects/${projectId}/graph?storyline=main`, creator, { graph, baseVersion: mine.version });
    expect(saved.statusCode, saved.body).toBe(200);

    expect(AssistantApplyResultSchema.parse((await apply(card.id)).json()).applied).toBe(true);
    const now = await graphOf(projectId);
    expect(now.version).toBe(mine.version + 2);
    expect(now.graph.edges.map((e) => e.label ?? null)).toEqual(["开场", "等到天亮"]);
  });

  it("章节路线(ADR-097):分章、归章、打开路线、写条件一轮暂存;应用写进路线自己的版本,剧情图不动;之后在路线页上改过同一处,撤销时先问", async () => {
    const { projectId, threadId } = await fresh();
    script = ({ step }) => [
      { text: "", toolCalls: [{ name: "work_edit_meta", args: { addChapters: [{ title: "守夜" }, { title: "破晓" }], addVariables: [{ key: "logs", type: "number", initial: 0, description: "日志(全局):翻过几页守夜日志" }] } }], usage },
      { text: "", toolCalls: [
        { name: "shot_edit", args: { shot: "light", edits: [{ action: "set_shot", chapter: "守夜" }] } },
        { name: "shot_edit", args: { shot: "dawn", edits: [{ action: "set_shot", chapter: "破晓" }] } },
      ], usage },
      { text: "", toolCalls: [{ name: "route_edit", args: { edits: [
        { action: "switch", on: true },
        { action: "set_chapter", chapter: "破晓", teaser: "天边有一点亮", lockedHint: "还有一页没翻开", condition: { match: "any", when: [{ var: "logs", op: "gte", value: 1 }, { visited: "守夜" }] } },
      ] } }], usage },
      { text: "", toolCalls: [{ name: "story_get", args: {} }], usage },
      { text: "接好了,请在卡片上看一下再应用。", usage },
    ][step - 1]!;
    const evs = await turn(threadId, "分成两章,让玩家自己挑下一章");
    expect(evs.filter((e) => e.type === "tool_end" && e.isError)).toEqual([]);
    const read = JSON.parse((calls.at(-1)!.messages.filter((m) => m.role === "toolResult").at(-1)!.content as { text: string }[])[0]!.text);
    expect(read.chapterRoute).toMatchObject({ on: true, chapters: [{ chapter: "守夜", first: true, next: ["破晓"] }, { chapter: "破晓", after: ["守夜"], comesFrom: ["守夜"], condition: "(logs ≥ 1 或 去过「守夜」)" }] });

    const card = await pendingOf(threadId);
    const item = card.items.find((i) => i.group.res === "route")!;
    expect(item).toMatchObject({ group: { id: "main", title: "章节路线" }, field: "打开章节路线", kind: "create" });
    expect(item.after).toContain("介绍「天边有一点亮」");
    expect((await graphOf(projectId)).route).toBeNull();
    const applied = await apply(card.id);
    expect(applied.statusCode, applied.body).toBe(200);
    expect(AssistantApplyResultSchema.parse(applied.json()).applied).toBe(true);
    const now = await graphOf(projectId);
    expect(now).toMatchObject({ version: 1, routeVersion: 1, route: { on: true, stops: [{}, { teaser: "天边有一点亮", lockedHint: "还有一页没翻开" }] } });

    // 路线页上又改了介绍:撤销打开这一项和现在的对不上,别的照撤
    const edited = { ...now.route!, stops: now.route!.stops.map((s, i) => (i === 1 ? { ...s, teaser: "雾要散了" } : s)) };
    const saved = await api("PUT", `creator/projects/${projectId}/graph/route?storyline=main`, creator, { route: edited, baseVersion: 1 });
    expect(saved.statusCode, saved.body).toBe(200);
    const undone = AssistantUndoResultSchema.parse((await undo(card.id)).json());
    const mark = undone.changeset.items.find((i) => i.group.res === "route")!;
    expect(mark.state).toBe("undo_conflict");
    expect(mark.current).toContain("雾要散了");
    expect((await graphOf(projectId)).route).toMatchObject({ on: true });
  });

  it("删除前查引用:还在台词里说话的人物不让删;暂存时没人用、应用前被用上了的,应用时拦下", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "codex_edit", args: { edits: [{ action: "remove", entity: "老周" }] } }], "老周还在说台词,删不了。");
    const evs = await turn(threadId, "把老周删了");
    expect(evs.find((e) => e.type === "tool_end")).toMatchObject({ name: "codex_edit", isError: true });
    expect((await detail(threadId)).changesets).toEqual([]);

    script = calling([{ name: "codex_edit", args: { edits: [{ action: "create", type: "character", name: "阿海" }] } }]);
    await turn(threadId, "加个人物阿海");
    await apply((await pendingOf(threadId)).id);
    script = calling([{ name: "codex_edit", args: { edits: [{ action: "remove", entity: "阿海" }] } }]);
    await turn(threadId, "阿海还是删了吧");
    const card = await pendingOf(threadId);
    expect(card.items).toEqual([expect.objectContaining({ group: expect.objectContaining({ res: "codex" }), kind: "remove" })]);
    const r = await api("POST", `creator/projects/${projectId}/shots/light/ops`, creator, {
      batchId: randomUUID(), ops: [{ op: "set", target: { kind: "beat", beat: "b1" }, field: "description", old: "@老周 爬上灯塔", value: "@老周 和 @阿海 爬上灯塔" }],
    });
    expect(r.statusCode, r.body).toBe(200);

    const blocked = AssistantApplyResultSchema.parse((await apply(card.id)).json());
    expect(blocked.applied).toBe(false);
    expect(blocked.changeset.items[0]).toMatchObject({ state: "rejected", reason: expect.stringContaining("还有地方在用它") });
    const names = (await db.select({ name: cCodexEntities.name }).from(cCodexEntities).where(eq(cCodexEntities.projectId, projectId))).map((x) => x.name).sort();
    expect(names).toEqual(["老周", "阿海"].sort());
  });

  it("改译文:台词按台词 id 认,前面插了句也对得上;应用写进译文表,撤销还原", async () => {
    const { projectId, threadId } = await fresh();
    await db.update(cProjects).set({ languages: { source: "zh-CN", targets: [{ lang: "en", live: true }] } }).where(eq(cProjects.id, projectId));
    await db.insert(cLocalizations).values({ projectId, lang: "en", key: "shot/light/beat/b1/line/0", kind: "text", value: "Foggy tonight.", source: "今晚有雾。", origin: "human", reviewed: true });
    script = calling([{ name: "l10n_edit", args: { lang: "英语", edits: [
      { entry: "shot/light/line/l1", text: "Thick fog tonight." },
      { entry: "shot/light/line/l2", text: "The boat should be back." },
    ] } }]);
    await turn(threadId, "英文版第一句改成 Thick fog tonight,第二句补上");
    const card = await pendingOf(threadId);
    expect(card.items.map((i) => [i.group.res, i.kind, i.before, i.after])).toEqual([
      ["l10n", "set", "Foggy tonight.", "Thick fog tonight."],
      ["l10n", "insert", null, "The boat should be back."],
    ]);
    const en = async () => Object.fromEntries((await db.select({ key: cLocalizations.key, value: cLocalizations.value }).from(cLocalizations)
      .where(and(eq(cLocalizations.projectId, projectId), eq(cLocalizations.lang, "en")))).map((r) => [r.key, r.value]));

    // 应用之前有人在这一拍开头插了一句:两句台词往后挪,译文跟着台词 id 走
    const r = await api("POST", `creator/projects/${projectId}/shots/light/ops`, creator, {
      batchId: randomUUID(), ops: [{ op: "insert", list: { kind: "lines", beat: "b1" }, item: { id: "l0", speaker: "旁白", text: "海上起了雾。" }, after: null }],
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(AssistantApplyResultSchema.parse((await apply(card.id)).json()).applied).toBe(true);
    expect(await en()).toEqual({ "shot/light/beat/b1/line/1": "Thick fog tonight.", "shot/light/beat/b1/line/2": "The boat should be back." });

    expect(AssistantUndoResultSchema.parse((await undo(card.id)).json()).done).toBe(true);
    expect(await en()).toEqual({ "shot/light/beat/b1/line/1": "Foggy tonight." });
  });

  it("加章节:应用写进作品,撤销去掉", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "work_edit_meta", args: { addChapters: [{ title: "第一夜", epigraph: "雾从海上来" }] } }]);
    await turn(threadId, "加一章「第一夜」");
    const card = await pendingOf(threadId);
    expect(card.items).toEqual([expect.objectContaining({ field: "新加章节", kind: "insert" })]);
    const chapters = async () => ((await db.select({ chapters: cProjects.chapters }).from(cProjects).where(eq(cProjects.id, projectId)))[0]!.chapters as { title: string }[] | null)?.map((c) => c.title) ?? [];
    expect(AssistantApplyResultSchema.parse((await apply(card.id)).json()).applied).toBe(true);
    expect(await chapters()).toEqual(["第一夜"]);
    expect(AssistantUndoResultSchema.parse((await undo(card.id)).json()).done).toBe(true);
    expect(await chapters()).toEqual([]);
  });
});

describe("数据结构升级", () => {
  it("锁定步骤:已应用的不能再撤销(写明原因),待应用的作废;同一次升级再跑不重复", async () => {
    const { threadId } = await fresh();
    script = calling([setLine("l1", "雾大了。")]);
    await turn(threadId, "改第一句");
    const appliedCard = await pendingOf(threadId);
    await apply(appliedCard.id);
    script = calling([setLine("l2", "船回不来了。")]);
    await turn(threadId, "改第二句");
    const pendingCard = await pendingOf(threadId);

    const upgrade = { id: "test-upgrade", reason: "分镜结构升级了,这批修改不能再撤销" };
    const run = (write: boolean) => db.$client.begin((tx) => lockAssistantChangesets(tx as unknown as MigrationTx, { write }, upgrade));
    const dry = await run(false);
    expect(dry.counts["小秘书改动·已应用的不能再撤销"]).toBeGreaterThanOrEqual(1);
    await run(true);
    expect((await run(false)).counts["小秘书改动·已应用的不能再撤销"]).toBe(0);

    const cards = (await detail(threadId)).changesets;
    const locked = cards.find((c) => c.id === appliedCard.id)!;
    expect(locked).toMatchObject({ status: "applied", undoable: false });
    expect(locked.items[0]).toMatchObject({ state: "locked", reason: upgrade.reason });
    expect(cards.find((c) => c.id === pendingCard.id)!.status).toBe("discarded");
    expect((await undo(appliedCard.id)).statusCode).toBe(409);
    expect((await apply(pendingCard.id)).statusCode).toBe(409);
  });
});

describe("管理员对话记录", () => {
  it("按说的话、作品、状态查每一轮;详情有消息、工具参数和结果、改动、模型调用;创作者看不到", async () => {
    const { projectId, threadId } = await fresh();
    const marker = `审计${randomUUID().slice(0, 6)}`;
    script = calling([setLine("l1", "雾更大了。")]);
    const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text: `${marker} 把第一句改得更重一点` });
    expect(r.statusCode, r.body).toBe(201);
    const runId = r.json().id as string;
    await events(runId);
    await apply((await pendingOf(threadId)).id);

    const list = async (q: string, headers = admin) => api("GET", `admin/assistant/runs?${q}`, headers);
    const found = AssistantAuditPageSchema.parse((await list(`q=${encodeURIComponent(marker)}`)).json());
    expect(found.total).toBe(1);
    expect(found.items[0]).toMatchObject({
      id: runId, status: "completed", project: { id: projectId, title: "灯塔守夜人" }, toolCalls: 1, changesets: 1,
      // 这套测试也按 worker 形态跑(ASSISTANT_EXECUTION=worker):那时记着领走它的 worker
      worker: process.env.ASSISTANT_EXECUTION === "worker" ? expect.any(String) : null,
    });
    expect(found.items[0]!.ask).toContain(marker);
    expect(found.sum.costMilli).toBe(found.items[0]!.costMilli);

    // 按作品、状态、日期筛
    expect(AssistantAuditPageSchema.parse((await list(`projectId=${projectId}`)).json()).items.map((i) => i.id)).toEqual([runId]);
    expect((await list(`projectId=${projectId}&status=failed`)).json().total).toBe(0);
    expect((await list(`projectId=${projectId}&from=2000-01-01&to=2000-01-02`)).json().total).toBe(0);
    expect((await list(`userId=${found.items[0]!.user.id}&q=${encodeURIComponent(marker)}`)).json().total).toBe(1);
    expect((await list(`q=${runId}`)).json().total).toBe(1);

    const d = AssistantAuditRunDetailSchema.parse((await api("GET", `admin/assistant/runs/${runId}`, admin)).json());
    expect(d.run.id).toBe(runId);
    expect(d.messages[0]).toMatchObject({ role: "user" });
    expect(d.messages[0]!.text).toContain(marker);
    const tool = d.messages.flatMap((m) => m.tools)[0]!;
    expect(tool).toMatchObject({ name: "shot_edit", isError: false });
    expect(tool.args).toContain("雾更大了");
    expect(tool.result).toBeTruthy();
    expect(d.changesets).toHaveLength(1);
    expect(d.changesets[0]).toMatchObject({ status: "applied" });
    expect(d.calls.length).toBeGreaterThanOrEqual(2);
    expect(d.calls.every((c) => c.origin === "assistant" && c.originRef === runId)).toBe(true);
    // 成本和点数按账本算,和这一轮的模型调用加起来一样
    expect(d.run.costMilli).toBe(d.calls.reduce((n, c) => n + (c.costMilli ?? 0), 0));
    expect(d.run.chatMpt + d.run.creationMpt).toBe(d.calls.reduce((n, c) => n + (c.chargedMpt ?? c.listMpt ?? 0), 0));
    expect(d.limits).toBeTruthy();

    expect((await api("GET", `admin/assistant/runs/${randomUUID()}`, admin)).statusCode).toBe(404);
    expect((await list("page=1", creator)).statusCode).toBe(403);
    expect((await api("GET", `admin/assistant/runs/${runId}`, creator)).statusCode).toBe(403);
  });
});
