import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiLedger, cAssets, cAssistantRuns, cCodexEntities, cShots } from "@actiwave/db";
import type { KernelModel, ScriptedCall, ScriptedReply } from "@actiwave/assistant-kernel";
import { AssistantEventSchema, AssistantRunSchema, AssistantThreadDetailSchema, type AssistantEvent } from "@actiwave/api";
import { createStorage } from "@actiwave/storage";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { AssistantRunner } from "../src/modules/assistant/runner";
import { MediaActions } from "../src/modules/assistant/media";
import type { KernelCandidate } from "../src/modules/llm/llm.service";
import { cost, createChannel, createModel, setSkillModels, snapshotSkill } from "./ai-fixtures";
import { joinPlan, resetControl } from "./credit-fixtures";

/**
 * 小秘书第三期的媒体生成(ADR-089):media_generate 出确认卡(逐拍、逐句列出会不会生成和预估点数),这一轮停在确认;
 * 确认时这几镜有没应用的改动就不能确认,内容变了就不执行;受理走手动批量同一个方法,任务来源记 assistant、记在动作轮名下;
 * 进度从任务状态算,受理后告诉模型一次进度、全部结束后再告诉一次;配音生成好之后由服务端写回台词(原文变了不写)。
 * 小秘书的模型换成按脚本回答的假模型;图片、视频、配音的渠道是 mock,任务不跑 agent,测试里直接把任务标成生成好。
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
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `med_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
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

/** 一部新作品(老周有音色)和它上面的一个对话 */
async function fresh(): Promise<{ projectId: string; threadId: string }> {
  const imported = await api("POST", "creator/projects/import", creator, { script: work() });
  expect(imported.statusCode, imported.body).toBe(201);
  const projectId = imported.json().id as string;
  await db.update(cCodexEntities).set({ doc: sql`jsonb_set(${cCodexEntities.doc}, '{audio}', '{"voice":"minimax:male-qn-jingying"}'::jsonb)` })
    .where(eq(cCodexEntities.projectId, projectId));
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

/** 模拟 agent 生成好:临时文件放进存储,任务标成 ready */
async function finish(assetIds: string[]) {
  for (const id of assetIds) {
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, id));
    const ext = row!.kind === "audio" ? "mp3" : row!.kind === "video" ? "mp4" : "png";
    const key = `${row!.projectId}/tmp/${id}.${ext}`;
    await storage.put(key, new Uint8Array([1, 2, 3, 4]));
    await db.update(cAssets).set({ status: "ready", storageKey: key }).where(eq(cAssets.id, id));
  }
}
const lineVoice = async (projectId: string, lineId: string) => {
  const [row] = await db.select({ doc: cShots.doc }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
  const doc = row!.doc as { beats: Array<{ dialogue: Array<{ id: string; text: string; voice?: { asset: { assetId: string }; text: string } }> }> };
  return doc.beats.flatMap((b) => b.dialogue).find((l) => l.id === lineId);
};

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
  for (const skill of ["assistant.chat", "shot.beat.frame", "video.beat", "tts.dialogue"]) restores.push(await snapshotSkill(db, skill));
  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  await setSkillModels(app, admin, "assistant.chat", await createModel(app, admin, { channelId: mock, upstream: "mock-chat", modality: "chat", cost: cost.chat(100, 100), name: "模拟对话" }));
  await setSkillModels(app, admin, "shot.beat.frame", await createModel(app, admin, { channelId: mock, upstream: `med-image-${randomUUID()}`, modality: "image", cost: cost.image(25) }));
  await setSkillModels(app, admin, "video.beat", await createModel(app, admin, { channelId: mock, upstream: `med-video-${randomUUID()}`, modality: "video", cost: cost.clip({ "6s": 2000, "10s": 4000 }) }));
  await setSkillModels(app, admin, "tts.dialogue", await createModel(app, admin, { channelId: mock, upstream: `med-voice-${randomUUID()}`, modality: "audio", cost: cost.kchar(300) }));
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

describe("媒体生成(需确认,ADR-089)", () => {
  it("出首帧:卡上逐拍列出、预估点数;确认后整批受理,任务记在动作轮名下;进度先说一次,全部好了再说一次", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "media_generate", args: { kind: "frame", shots: [{ shot: "夜里点灯" }] } }]);
    const proposeEvents = await turn(threadId, "给第一镜出首帧");
    expect(calls).toHaveLength(1);
    const end = proposeEvents.find((e) => e.type === "end");
    expect(end?.type === "end" && end.run.stopReason).toBe("confirm");

    const { callId, action } = await lastCard(threadId);
    expect(action).toMatchObject({ kind: "media_generate", media: "frame", shots: [{ id: "light", title: "夜里点灯" }], pending: false, short: false, answers: {} });
    if (action.kind !== "media_generate") throw new Error();
    expect(action.items.map((i) => [i.beatId, i.category])).toEqual([["b1", "go"], ["b2", "go"]]);
    expect(action.count).toBe(2);
    expect(action.estimateMpt).toBeGreaterThan(0);
    expect(action.pool?.name).toBe("创作池");
    expect(await db.select().from(cAssets).where(eq(cAssets.projectId, projectId))).toHaveLength(0);

    const r = await confirm(threadId, callId);
    expect(r.statusCode, r.body).toBe(201);
    const run = AssistantRunSchema.parse(r.json());
    expect(run.action).toEqual({ kind: "media_generate", callId, lang: null, media: "frame" });
    const evs = await events(run.id);
    const finished = evs.find((e) => e.type === "end");
    expect(finished?.type === "end" && finished.run).toMatchObject({ status: "completed", steps: 0, chatMpt: 0 });
    const assets = await db.select().from(cAssets).where(eq(cAssets.projectId, projectId));
    expect(assets.length).toBeGreaterThanOrEqual(2);
    expect(assets.every((a) => (a.provenance as { originRunId?: string }).originRunId === run.id)).toBe(true);
    const ledger = await db.select({ origin: cAiLedger.origin, ref: cAiLedger.originRef }).from(cAiLedger).where(eq(cAiLedger.originRef, run.id));
    expect(ledger.length).toBe(assets.length);
    expect(ledger.every((l) => l.origin === "assistant")).toBe(true);

    let state = (await detail(threadId)).actions[0]!;
    expect(state).toMatchObject({ callId, media: "frame", status: "done", total: assets.length, progress: { ready: 0, failed: 0, pending: assets.length } });
    expect(state.spentMpt).toBeGreaterThan(0);
    expect((await confirm(threadId, callId)).statusCode).toBe(409);

    script = say("好的");
    await turn(threadId, "出得怎么样了");
    expect(lastUserText(calls.at(-1)!)).toContain(`受理了 ${assets.length} 个生成任务`);
    expect(lastUserText(calls.at(-1)!)).toContain("还有");
    await turn(threadId, "嗯");
    expect(lastUserText(calls.at(-1)!)).not.toContain("出首帧");

    await finish(assets.map((a) => a.id));
    state = (await detail(threadId)).actions[0]!;
    expect(state.progress).toEqual({ ready: assets.length, failed: 0, pending: 0, written: 0, changed: 0 });
    // 模拟 agent 结算:后台对话记录里这一轮的成本和点数按账本算(轮次记录里只有受理时的数)
    await db.update(cAiLedger).set({ status: "settled", costMilli: 170, chargedMpt: sql`coalesce(${cAiLedger.listMpt}, 0) + 1000` })
      .where(and(eq(cAiLedger.origin, "assistant"), eq(cAiLedger.originRef, run.id)));
    const settled = await db.select({ charged: cAiLedger.chargedMpt }).from(cAiLedger).where(eq(cAiLedger.originRef, run.id));
    const audit = (await api("GET", `admin/assistant/runs/${run.id}`, admin)).json() as { run: { costMilli: number; chatMpt: number; creationMpt: number } };
    expect(audit.run).toMatchObject({ costMilli: 170 * assets.length, chatMpt: 0, creationMpt: settled.reduce((n, l) => n + Number(l.charged), 0) });
    await turn(threadId, "好了吗");
    expect(lastUserText(calls.at(-1)!)).toContain("已经全部结束");
    expect(lastUserText(calls.at(-1)!)).toContain("首帧口");
    await turn(threadId, "谢谢");
    expect(lastUserText(calls.at(-1)!)).not.toContain("出首帧");
  });

  it("生成视频:没接图的拍缺省跳过;卡上选「直接出」再确认才受理;同一镜的新卡让旧卡过期", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "media_generate", args: { kind: "video", shots: [{ shot: "light", beats: [1] }] } }]);
    await turn(threadId, "第一拍出视频");
    const first = await lastCard(threadId);
    if (first.action.kind !== "media_generate") throw new Error();
    expect(first.action.items.map((i) => [i.beatId, i.category])).toEqual([["b1", "noImage"]]);
    expect(first.action.count).toBe(0);

    script = calling([{ name: "media_generate", args: { kind: "video", shots: [{ shot: "light", beats: [1] }], answers: { noImage: "go" } } }]);
    await turn(threadId, "没图也直接出");
    const second = await lastCard(threadId);
    if (second.action.kind !== "media_generate") throw new Error();
    expect(second.action.answers).toEqual({ noImage: "go" });
    expect(second.action.count).toBe(1);
    expect((await confirm(threadId, first.callId)).statusCode).toBe(409);

    const r = await confirm(threadId, second.callId, { answers: { noImage: "go" } });
    expect(r.statusCode, r.body).toBe(201);
    await events(r.json().id);
    const assets = await db.select().from(cAssets).where(eq(cAssets.projectId, projectId));
    expect(assets.map((a) => a.kind)).toEqual(["video"]);
    expect((await detail(threadId)).actions.at(-1)).toMatchObject({ media: "video", total: 1, progress: { pending: 1 } });
  });

  it("配音:配好的句子不重配;确认后受理,生成好之后服务端写回台词;台词改过的不写", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([{ name: "media_generate", args: { kind: "voice", shots: [{ shot: "夜里点灯" }] } }]);
    await turn(threadId, "给第一镜配音");
    const card = await lastCard(threadId);
    if (card.action.kind !== "media_generate") throw new Error();
    expect(card.action.items.map((i) => [i.lineId, i.category, i.text])).toEqual([["l1", "go", "今晚的雾比昨天还大。"], ["l2", "go", "船怕是回不来了。"]]);
    expect(card.action.items[0]!.amount).toBe(10);

    const r = await confirm(threadId, card.callId);
    expect(r.statusCode, r.body).toBe(201);
    const runId = r.json().id as string;
    await events(runId);
    const [run] = await db.select().from(cAssistantRuns).where(eq(cAssistantRuns.id, runId));
    const voices = (run!.action as { voices: Array<{ assetId: string; lineId: string; state: string }> }).voices;
    expect(voices.map((v) => [v.lineId, v.state])).toEqual([["l1", "pending"], ["l2", "pending"]]);
    const ledger = await db.select({ origin: cAiLedger.origin }).from(cAiLedger).where(eq(cAiLedger.originRef, runId));
    expect(ledger.map((l) => l.origin)).toEqual(["assistant", "assistant"]);

    // 第二句生成完之前被人改了
    await db.update(cShots).set({ doc: sql`jsonb_set(${cShots.doc}, '{beats,0,dialogue,1,text}', '"船总会回来的。"'::jsonb)` })
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, "light")));
    const media = app.get(MediaActions);
    await media.followVoices();
    expect((await lineVoice(projectId, "l1"))?.voice).toBeUndefined();
    await finish(voices.map((v) => v.assetId));
    await media.followVoices();
    expect((await lineVoice(projectId, "l1"))?.voice).toEqual({ asset: { assetId: voices[0]!.assetId }, text: "今晚的雾比昨天还大。" });
    expect((await lineVoice(projectId, "l2"))?.voice).toBeUndefined();
    const adopted = await db.select({ adopted: cAssets.adopted }).from(cAssets).where(inArray(cAssets.id, voices.map((v) => v.assetId)));
    expect(adopted.every((a) => a.adopted)).toBe(true);
    expect((await detail(threadId)).actions.at(-1)?.progress).toEqual({ ready: 2, failed: 0, pending: 0, written: 1, changed: 1 });
    await media.followVoices(); // 再跑一次不动

    script = say("好的");
    await turn(threadId, "配好了吗");
    const note = lastUserText(calls.at(-1)!);
    expect(note).toContain("写回台词 1 句");
    expect(note).toContain("1 句生成好时台词已经改了");

    // 再提一次:配好的那句不重配,改过的那句照配
    script = calling([{ name: "media_generate", args: { kind: "voice", shots: [{ shot: "light" }] } }]);
    await turn(threadId, "再配一次");
    const again = await lastCard(threadId);
    if (again.action.kind !== "media_generate") throw new Error();
    expect(again.action.items.map((i) => [i.lineId, i.category])).toEqual([["l1", "done"], ["l2", "go"]]);
    expect(again.action.count).toBe(1);
  });

  it("先改台词再配音:卡按改过的台词算,改动没应用不能确认,应用之后可以;放弃改动后卡不能用", async () => {
    const { projectId, threadId } = await fresh();
    script = calling([
      { name: "shot_edit", args: { shot: "light", edits: [{ action: "set_line", line: "l2", text: "船一定会回来。" }] } },
      { name: "media_generate", args: { kind: "voice", shots: [{ shot: "light", lines: ["l2"] }] } },
    ]);
    await turn(threadId, "第二句改成「船一定会回来。」再配音");
    const card = await lastCard(threadId);
    if (card.action.kind !== "media_generate") throw new Error();
    expect(card.action.pending).toBe(true);
    expect(card.action.items.map((i) => [i.lineId, i.category, i.text, i.named])).toEqual([["l2", "go", "船一定会回来。", true]]);

    const blocked = await confirm(threadId, card.callId);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().message).toContain("还没应用");

    const changeset = (await detail(threadId)).changesets.at(-1)!;
    const applied = await api("POST", `creator/assistant/changesets/${changeset.id}/apply`, creator, {});
    expect(applied.statusCode, applied.body).toBe(200);
    const r = await confirm(threadId, card.callId);
    expect(r.statusCode, r.body).toBe(201);
    await events(r.json().id);
    const [asset] = await db.select().from(cAssets).where(eq(cAssets.projectId, projectId));
    expect((asset!.provenance as { text: string }).text).toBe("船一定会回来。");

    // 放弃改动的情况:卡上是改过的台词,库里还是原来的,确认时重算对不上
    const other = await fresh();
    script = calling([
      { name: "shot_edit", args: { shot: "light", edits: [{ action: "set_line", line: "l1", text: "雾散了。" }] } },
      { name: "media_generate", args: { kind: "voice", shots: [{ shot: "light", lines: ["l1"] }] } },
    ]);
    await turn(other.threadId, "改一句再配音");
    const stale = await lastCard(other.threadId);
    const cs = (await detail(other.threadId)).changesets.at(-1)!;
    expect((await api("POST", `creator/assistant/changesets/${cs.id}/discard`, creator)).statusCode).toBe(200);
    const res = await confirm(other.threadId, stale.callId);
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain("内容在出卡之后变了");
    expect(await db.select().from(cAssets).where(eq(cAssets.projectId, other.projectId))).toHaveLength(0);
  });

  it("一项都生成不了时不出卡,把原因告诉模型", async () => {
    const { threadId } = await fresh();
    script = calling([{ name: "media_generate", args: { kind: "voice", shots: [{ shot: "天亮" }] } }]);
    await turn(threadId, "给天亮这镜配音");
    const tools = (await detail(threadId)).messages.flatMap((m) => m.tools);
    expect(tools.at(-1)).toMatchObject({ name: "media_generate", isError: true });
    expect(tools.some((t) => t.action)).toBe(false);
  });
});
