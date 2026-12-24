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
 * 小秘书直接操作的第一批(ADR-095):voice_list、voice_set 给所有人物和旁白选配音音色,shots_set 一次设很多个分镜的
 * 时长、过渡和配乐。都是暂存类:进改动卡片,应用时写进设定、作品信息和分镜,撤销放回原样。对话模型是按脚本回答的假模型。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>;
const restores: Array<() => Promise<void>> = [];
let script: (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;
const calls: ScriptedCall[] = [];
const usage = { input: 100, output: 50 };

const line = (id: string, speaker: string, text: string) => ({ id, speaker, text });
const work = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯塔守夜人", synopsis: "海边灯塔里,守夜人等一艘不会回来的船" },
  codex: [{ type: "character", name: "老周", profile: "守了三十年灯塔", visual: { prompt: "" } }, { type: "character", name: "阿宁", profile: "十七岁,来找父亲", visual: { prompt: "" } }],
  storylines: [{ id: "main", title: "主线", graph: {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "light" }, { id: "n_end", kind: "ending", shot: "dawn" }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }],
  } }],
  shots: [
    { id: "light", title: "夜里点灯", beats: [
      { id: "b1", description: "@老周 爬上灯塔", durationMs: 6000, dialogue: [line("l1", "老周", "今晚的雾比昨天还大。"), line("l2", "阿宁", "你见过那艘船吗?")] },
      { id: "b2", description: "灯亮了", durationMs: 5000, dialogue: [line("l3", "旁白", "灯亮了。")] },
    ] },
    { id: "dawn", title: "天亮", beats: [{ id: "b9", description: "雾散了,海上空无一物", durationMs: 6000, dialogue: [] }] },
  ],
});

const register = async (role: "admin" | "creator") => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `bat_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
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
const pending = async (threadId: string) => {
  const detail = AssistantThreadDetailSchema.parse((await api("GET", `creator/assistant/threads/${threadId}`, creator)).json());
  const cs = detail.changesets.find((c) => c.status === "pending");
  expect(cs).toBeDefined();
  return cs!;
};
const act = async (id: string, what: "apply" | "undo", body: Record<string, unknown> = {}) => {
  const r = await api("POST", `creator/assistant/changesets/${id}/${what}`, creator, body);
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const narratorOf = async (projectId: string) => (await db.select({ v: cProjects.narratorVoice }).from(cProjects).where(eq(cProjects.id, projectId)))[0]!.v;
const audioOf = async (projectId: string, name: string) =>
  ((await db.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.name, name))))[0]!.doc as { audio?: unknown }).audio;
const shotOf = async (projectId: string, slug: string) =>
  (await db.select({ doc: cShots.doc }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug))))[0]!.doc as { bgm?: unknown; beats: Array<{ durationMs: number; transition?: string }> };

beforeAll(async () => {
  await truncateUsers();
  await resetControl(db);
  app = await createTestApp();
  admin = (await register("admin")).headers;
  const c = await register("creator");
  creator = c.headers;
  await joinPlan(db, c.id, "内测创作者");
  await app.get(CasbinService).reload();
  restores.push(await snapshotSkill(db, "assistant.chat"));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  await setSkillModels(app, admin, "assistant.chat", await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" }));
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

describe("选配音音色(ADR-095)", () => {
  it("一次给所有人物和旁白选好:卡片上写音色的名字、带试听的 id;音色没应用时不出配音卡;应用写进设定和作品,撤销放回", async () => {
    const { projectId, threadId } = await fresh();
    script = steps(
      [{ name: "voice_list", args: {} }],
      [{ name: "voice_set", args: { voices: [{ who: "老周", voice: "沉稳高管" }, { who: "阿宁", voice: "少女" }, { who: "旁白", voice: "电台男主播" }] } }],
      [{ name: "media_generate", args: { kind: "voice", shots: [{ shot: "夜里点灯" }] } }],
    );
    await turn(threadId, "给每个角色都选好音色,然后配音");
    const results = toolResults(calls.at(-1)!);
    const list = JSON.parse(results[0]!);
    expect(list.characters.map((c: { who: string; voice: unknown; lines: number }) => [c.who, c.voice, c.lines])).toEqual([["老周", null, 1], ["阿宁", null, 1]]);
    expect(results[2]).toContain("配音音色这一轮刚改过、还没应用");

    const cs = await pending(threadId);
    expect(cs.items.map((i) => [i.group.res, i.where, i.field, i.before])).toEqual([
      ["codex", "老周", "配音音色", null], ["codex", "阿宁", "配音音色", null], ["project", "旁白", "旁白音色", null],
    ]);
    expect(cs.items[0]!.after).toContain("沉稳高管");
    expect(cs.items.every((i) => i.voice?.startsWith("minimax:"))).toBe(true);
    expect(await narratorOf(projectId)).toBeNull();

    expect((await act(cs.id, "apply")).applied).toBe(true);
    expect(await audioOf(projectId, "老周")).toEqual({ voice: cs.items[0]!.voice });
    expect(await narratorOf(projectId)).toBe(cs.items[2]!.voice);

    // 应用之后旁白又被换掉:撤销时这一项要用户定,「今」写音色的名字
    await db.update(cProjects).set({ narratorVoice: cs.items[0]!.voice! }).where(eq(cProjects.id, projectId));
    const undone = await act(cs.id, "undo");
    expect(undone.done).toBe(false);
    expect(undone.changeset.items[2]).toMatchObject({ state: "undo_conflict", current: cs.items[0]!.after });
    expect(await audioOf(projectId, "老周")).toBeUndefined();
    expect((await act(cs.id, "undo", { decisions: { [cs.items[2]!.id]: "restore" } })).done).toBe(true);
    expect(await narratorOf(projectId)).toBeNull();
  });
});

describe("批量设置分镜(ADR-095)", () => {
  it("全片每拍 5 秒、第一拍黑场、同一首配乐:应用写进每个分镜,撤销放回;别的作品的音频用不了", async () => {
    const { projectId, threadId } = await fresh();
    const other = await fresh();
    const audio = { kind: "audio" as const, status: "ready" as const, source: "upload" as const, adopted: true };
    const [song] = await db.insert(cAssets).values({ projectId, ...audio, storageKey: `${projectId}/assets/a.mp3`, displayName: "海雾.mp3" }).returning();
    await db.insert(cAssets).values({ projectId: other.projectId, ...audio, storageKey: `${other.projectId}/assets/b.mp3`, displayName: "别的作品.mp3" });
    // 生成的配音不是配乐,不列
    await db.insert(cAssets).values({ projectId, kind: "audio", status: "ready", source: "ai", adopted: true, storageKey: `${projectId}/ai/tts.mp3`, displayName: "配音" });
    const before = [await shotOf(projectId, "light"), await shotOf(projectId, "dawn")];

    script = steps(
      [{ name: "asset_list", args: { library: true, kind: "audio" } }],
      [{ name: "shots_set", args: { shots: "all", bgm: "别的作品" } }],
      [{ name: "shots_set", args: { shots: "all", set: { durationSec: 5 }, bgm: "海雾" } }],
      [{ name: "shots_set", args: { shots: "all", beats: "first", set: { transition: "black" } } }],
    );
    await turn(threadId, "全片每拍改成 5 秒,第一拍黑场进,配乐都用海雾");
    const results = toolResults(calls.at(-1)!);
    expect(JSON.parse(results[0]!).items).toEqual([expect.objectContaining({ id: song!.id, kind: "音频", name: "海雾.mp3" })]);
    expect(results[1]).toContain("素材库里没有音频「别的作品」");

    const cs = await pending(threadId);
    expect(cs.items.map((i) => [i.group.title, i.where, i.field, i.before, i.after])).toEqual([
      ["夜里点灯", "这一镜", "配乐", null, "海雾.mp3"],
      ["夜里点灯", "第 1 拍", "时长", "6 秒", "5 秒"],
      ["天亮", "这一镜", "配乐", null, "海雾.mp3"],
      ["天亮", "第 1 拍", "时长", "6 秒", "5 秒"],
      ["夜里点灯", "第 1 拍", "过渡", "淡入淡出", "黑场渐亮"],
      ["天亮", "第 1 拍", "过渡", "淡入淡出", "黑场渐亮"],
    ]);
    expect((await act(cs.id, "apply")).applied).toBe(true);
    const light = await shotOf(projectId, "light");
    expect(light.beats.map((b) => [b.durationMs, b.transition])).toEqual([[5000, "black"], [5000, undefined]]);
    expect(light.bgm).toEqual({ asset: { assetId: song!.id } });
    expect((await act(cs.id, "undo")).done).toBe(true);
    expect([await shotOf(projectId, "light"), await shotOf(projectId, "dawn")]).toEqual(before);
  });
});
