import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cCodexEntities, cProjects, cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantThreadDetailSchema } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书第三期的画布板和生成设置(ADR-089):shot_get 带 board 读画布板和能选的模型,asset_list 列素材,
 * shot_board_edit 改每拍的模型和分辨率、接图(设定图、素材库的图),work_edit_meta 改作品的生成默认。
 * 都是暂存类:进改动卡片,应用时写进分镜和作品(生成默认按作品设置页的规则再查一次),撤销放回原样。
 * 视频模型用 AICloud 渠道(只读能力表,不真的调用),对话模型是按脚本回答的假模型。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
let creatorId: string;
let seedance: string, h3: string, writerA: string, writerB: string;
const restores: Array<() => Promise<void>> = [];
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
    { id: "light", title: "夜里点灯", beats: [
      { id: "b1", description: "@老周 爬上灯塔", durationMs: 6000, dialogue: [{ id: "l1", speaker: "老周", text: "今晚的雾比昨天还大。" }] },
      { id: "b2", description: "灯亮了", durationMs: 6000, dialogue: [] },
    ] },
    { id: "dawn", title: "天亮", beats: [{ id: "b9", description: "雾散了,海上空无一物", durationMs: 6000, dialogue: [] }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `brd_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, role);
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};
const api = (method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method, url: `/api/${url}`, headers, ...(payload ? { payload } : {}) });

async function fresh(): Promise<{ projectId: string; threadId: string }> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  const projectId = imported.json().id as string;
  const t = await api("POST", "creator/assistant/threads", creator, { projectId });
  expect(t.statusCode, t.body).toBe(201);
  return { projectId, threadId: t.json().id as string };
}
async function turn(threadId: string, text: string) {
  const r = await api("POST", `creator/assistant/threads/${threadId}/runs`, creator, { text });
  expect(r.statusCode, r.body).toBe(201);
  const ev = await api("GET", `creator/assistant/runs/${r.json().id}/events`, creator);
  expect(ev.statusCode, ev.body).toBe(200);
}
/** 依次调这些工具(每步一个),最后收尾 */
const steps = (...toolCalls: Array<ScriptedReply["toolCalls"]>) =>
  ({ step }: ScriptedCall): ScriptedReply => (step <= toolCalls.length ? { text: "", toolCalls: toolCalls[step - 1], usage } : { text: "改好了,请在卡片上看一下。", usage });
const toolResults = (call: ScriptedCall) => call.messages.filter((m) => m.role === "toolResult").map((m) => {
  const c = (m as { content?: Array<{ text?: string }> }).content ?? [];
  return c.map((x) => x.text ?? "").join("");
});
const detail = async (threadId: string) => AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
const pending = async (threadId: string) => {
  const cs = (await detail(threadId)).changesets.find((c) => c.status === "pending");
  expect(cs).toBeDefined();
  return cs!;
};
const boardOf = async (projectId: string, slug: string) =>
  (await db.select({ board: cShots.board }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug))))[0]!.board as {
    nodes: Array<{ id: string; kind: string; asset?: { assetId: string } }>;
    beats: Array<{ beatId: string; first?: unknown; refs?: unknown[]; gen?: unknown }>;
  };
const genDefaultsOf = async (projectId: string) => (await db.select({ g: cProjects.genDefaults }).from(cProjects).where(eq(cProjects.id, projectId)))[0]!.g;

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
  for (const skill of ["assistant.chat", "video.beat", "shot.beat.videoprompt", "shot.beat.frame"]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  const aicloud = await createChannel(app, admin, { protocol: "aicloud" });
  await setSkillModels(app, admin, "assistant.chat", await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" }));
  seedance = await createModel(app, admin, { channelId: aicloud, upstream: "doubao-seedance-2-5-test", modality: "video", cost: cost.second({ "720p": 100 }), name: "Seedance 测试", scope: "creator" });
  h3 = await createModel(app, admin, { channelId: aicloud, upstream: "minimax-h3-test", modality: "video", cost: cost.second({ "768P": 100 }), name: "H3 测试", scope: "creator" });
  await setSkillModels(app, admin, "video.beat", [seedance, h3], { creatorChoice: true });
  writerA = await createModel(app, admin, { channelId: mock, upstream: "mock-writer-a", modality: "chat", cost: cost.chat(100, 100), name: "写手甲", scope: "creator" });
  writerB = await createModel(app, admin, { channelId: mock, upstream: "mock-writer-b", modality: "chat", cost: cost.chat(100, 100), name: "写手乙", scope: "creator" });
  await setSkillModels(app, admin, "shot.beat.videoprompt", [writerA, writerB], { creatorChoice: true });
  await setSkillModels(app, admin, "shot.beat.frame", await createModel(app, admin, { channelId: mock, upstream: `brd-image-${randomUUID()}`, modality: "image", cost: cost.image(25), name: "出图测试", scope: "creator" }));
  const original = (AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }).modelOf;
  vi.spyOn(AssistantRunner.prototype as unknown as { modelOf: (c: KernelCandidate, n: number) => KernelModel }, "modelOf")
    .mockImplementation(function (this: unknown, c: KernelCandidate, n: number) {
      const m = original.call(this, c, n);
      return m.api === "scripted" ? { ...m, script: (call: ScriptedCall) => (calls.push(call), script(call)) } : m;
    });
  await api("PATCH", "admin/assistant/settings", admin, { enabled: true, maxSteps: 16, turnCostLimitMilli: 3000, userConcurrency: 1 });
});

beforeEach(() => {
  calls.length = 0;
});

afterAll(async () => {
  vi.restoreAllMocks();
  for (const r of restores) await r();
  await app.close();
  await db.$client.end();
});

describe("画布板与生成设置(暂存类,ADR-089)", () => {
  it("读画布板和素材,改每拍的模型和分辨率、接设定图和素材库的图;应用写进分镜,撤销放回", async () => {
    const { projectId, threadId } = await fresh();
    const [upload] = await db.insert(cAssets).values({ projectId, kind: "image", status: "ready", source: "upload", adopted: true, storageKey: `${projectId}/upload/lighthouse.png`, displayName: "灯塔远景" }).returning();
    const [busy] = await db.insert(cAssets).values({ projectId, kind: "image", status: "generating", source: "ai", provenance: { shotId: "light", beatId: "b1", nodeId: "node_x" } }).returning();
    const [laoZhou] = await db.select({ id: cCodexEntities.slug }).from(cCodexEntities).where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.name, "老周")));

    script = steps(
      [{ name: "asset_list", args: { library: true } }],
      [{ name: "asset_list", args: { shot: "夜里点灯" } }],
      [{ name: "shot_get", args: { shots: ["夜里点灯"], board: true } }],
      [{ name: "shot_board_edit", args: { shot: "夜里点灯", edits: [
        { action: "set_gen", beats: [1], model: "H3 测试", resolution: "2k" },
        { action: "connect", beats: [1], port: "first", image: { entity: "老周" } },
        { action: "connect", beats: "all", port: "refs", image: { asset: upload!.id } },
      ] } }],
      [{ name: "shot_board_edit", args: { shot: "夜里点灯", edits: [{ action: "connect", beats: [2], port: "first", image: { asset: busy!.id } }] } }],
    );
    await turn(threadId, "第一拍换成 H3 的 2K,首帧接老周,参考图用灯塔远景");
    const results = toolResults(calls.at(-1)!);
    const library = JSON.parse(results[0]!);
    expect(library.items).toEqual([expect.objectContaining({ id: upload!.id, kind: "图片", status: "已就绪", name: "灯塔远景", canConnect: true })]);
    const shotAssets = JSON.parse(results[1]!);
    expect(shotAssets.items).toEqual([expect.objectContaining({ id: busy!.id, status: "生成中", where: "第 1 拍的AI 图(节点 node_x)", canConnect: false })]);
    const board = JSON.parse(results[2]!);
    expect(board.videoModels.map((m: { name: string }) => m.name)).toEqual(["Seedance 测试", "H3 测试"]);
    expect(board.shots[0].board.beats[0].gen).toMatchObject({ model: "Seedance 测试", from: "后台默认", resolution: "720p" });
    expect(board.promptModels).toEqual(["写手甲", "写手乙"]);
    expect(JSON.parse(results[3]!).totalPending).toBe(4);
    expect(results[4]).toContain("不是本作品已就绪的图片");

    const cs = await pending(threadId);
    expect(cs.items.map((i) => [i.where, i.field, i.after])).toEqual([
      ["第 1 拍 · 画布板", "本拍生成设置", "H3 测试 · 2K"],
      ["第 1 拍 · 画布板", "首帧", "设定「老周」的定妆照(还没有图)"],
      ["第 1 拍 · 画布板", "参考图", expect.stringMatching(/^图片 node_/)],
      ["第 2 拍 · 画布板", "参考图", expect.stringMatching(/^图片 node_/)],
    ]);
    expect(cs.items[2]!.notes).toContain("在画布板上加一个图片节点接上");

    const applied = await api("POST", `creator/assistant/changesets/${cs.id}/apply`, creator, {});
    expect(applied.statusCode, applied.body).toBe(200);
    const after = await boardOf(projectId, "light");
    const node = after.nodes.find((n) => n.kind === "image")!;
    expect(node.asset).toEqual({ assetId: upload!.id });
    expect(after.beats).toEqual([
      { beatId: "b1", gen: { modelKey: h3, resolution: "2K" }, first: { entity: laoZhou!.id }, refs: [{ node: node.id }] },
      { beatId: "b2", refs: [{ node: node.id }] },
    ]);

    const undone = await api("POST", `creator/assistant/changesets/${cs.id}/undo`, creator, {});
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await boardOf(projectId, "light")).toEqual({ nodes: [], beats: [] });
  });

  it("改作品的生成默认:应用时按作品设置页的规则再查,模型下线了就整批不写;撤销放回", async () => {
    const { projectId, threadId } = await fresh();
    script = steps([{ name: "work_edit_meta", args: { genDefaults: { videoModel: "H3 测试", resolution: "2K", promptModel: "写手乙" } } }]);
    await turn(threadId, "全片换成 H3 的 2K,提示词用写手乙写");
    const cs = await pending(threadId);
    expect(cs.items).toEqual([expect.objectContaining({
      where: "作品", field: "生成默认",
      before: "默认视频模型:跟随后台默认\n默认分辨率:模型默认档\n写提示词的模型:跟随后台默认",
      after: "默认视频模型:H3 测试\n默认分辨率:2K\n写提示词的模型:写手乙",
    })]);
    expect((await api("POST", `creator/assistant/changesets/${cs.id}/apply`, creator, {})).statusCode).toBe(200);
    expect(await genDefaultsOf(projectId)).toEqual({ videoModelKey: h3, resolution: "2K", promptModelKey: writerB });
    // 作品设置页读到的也是它
    const project = await api("GET", `creator/projects/${projectId}`, creator);
    expect(project.json().genDefaults).toEqual({ videoModelKey: h3, resolution: "2K", promptModelKey: writerB });
    expect((await api("POST", `creator/assistant/changesets/${cs.id}/undo`, creator, {})).statusCode).toBe(200);
    expect(await genDefaultsOf(projectId)).toEqual({});

    // 暂存之后模型下线了:应用时整批不写,说明原因
    script = steps([{ name: "work_edit_meta", args: { genDefaults: { videoModel: "H3 测试" } } }]);
    await turn(threadId, "还是换成 H3 吧");
    const again = await pending(threadId);
    expect((await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${h3}`, headers: admin, payload: { scope: "offline" } })).statusCode).toBe(200);
    try {
      const r = await api("POST", `creator/assistant/changesets/${again.id}/apply`, creator, {});
      expect(r.statusCode).toBe(400);
      expect(r.json().message).toContain("已下线");
      expect(await genDefaultsOf(projectId)).toEqual({});
    } finally {
      await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${h3}`, headers: admin, payload: { scope: "creator" } });
    }
  });

  it("单独选了模型的拍不跟着默认变:工具结果和卡片都列出来", async () => {
    const { threadId } = await fresh();
    script = steps(
      [{ name: "shot_board_edit", args: { shot: "天亮", edits: [{ action: "set_gen", beats: [1], model: "Seedance 测试", resolution: "1080p" }] } }],
      [{ name: "work_edit_meta", args: { genDefaults: { videoModel: "H3 测试" } } }],
    );
    await turn(threadId, "天亮这一镜用 1080p,其余换成 H3");
    const results = toolResults(calls.at(-1)!);
    expect(JSON.parse(results[1]!).note).toContain("「天亮」第 1 拍");
    const cs = await pending(threadId);
    expect(cs.items.find((i) => i.field === "生成默认")!.notes[0]).toContain("单独选了模型的拍不跟着变:「天亮」第 1 拍");
  });
});
