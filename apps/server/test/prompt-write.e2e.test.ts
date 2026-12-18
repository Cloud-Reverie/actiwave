import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiChannels, cAiModels, cLlmUsage } from "@actiwave/db";
import { eq } from "drizzle-orm";
import { MockProvider, messageText, type ChatRequest, type ChatResult } from "@actiwave/llm";
import { PromptWriteResultSchema } from "@actiwave/api";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers } from "./helpers";
import { cost, createChannel, createModel, newModelKey, setSkillModels, snapshotSkill, writeSkillModels } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";

/**
 * AI 写提示词(修订 ADR-026,分镜改版第 2B 期):服务端写好后作为一个操作写入,带指纹;
 * 写提示词可选的文本模型、作品选的模型;冲突不写入;停止;别人的作品。
 * 真实走路由、skill 拼装、操作服务;只把渠道实例换成 mock,不调用付费模型。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let projectId: string;
/** 写提示词的默认模型(仅限技能内部,但它是默认,创作者也能点名) */
let routeModel: string;
/** 后台开放给创作者的文本模型 */
let pickable: string;
/** 仅限技能内部、也不是默认的文本模型:创作者不能点名 */
let hidden: string;
/** 作品默认的视频模型(海螺 2.3,提示词上限 2000 字):别的测试文件建的 video.beat 路由不影响这里的字数上限 */
let hailuoKey: string;
/** 最近一次发给模型的用户消息和模型名 */
let lastUser = "";
let lastModel = "";
let reply = "AI 写的提示词";
/** 设了就等它放行(或请求被中断) */
let gate: Promise<void> | undefined;
let entered: () => void = () => {};

class GatedProvider extends MockProvider {
  override async chat(req: ChatRequest): Promise<ChatResult> {
    lastUser = messageText(req.messages.find((m) => m.role === "user")!.content);
    lastModel = req.model;
    if (gate) {
      entered();
      await Promise.race([
        gate,
        new Promise<never>((_, reject) => req.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
      ]);
    }
    return { content: reply, usage: { promptTokens: 10, completionTokens: 10 } };
  }
}

const script = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: { title: "灯市", synopsis: "上元夜", stylePrompt: "工笔重彩" },
  codex: [{ type: "character", name: "林照", profile: "少卿", visual: { prompt: "青衫" } }],
  storylines: [
    {
      id: "main",
      title: "主线",
      graph: { nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: "lane" }, { id: "n_end", kind: "ending", shot: "end" }], edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_end" }] },
    },
  ],
  shots: [
    {
      id: "lane",
      title: "灯巷",
      intent: "让玩家决定信不信她",
      beats: [
        { id: "b1", description: "@林照 提灯走进巷口", durationMs: 4000 },
        { id: "b2", description: "@林照 回头", dialogue: [{ id: "l1", speaker: "林照", text: "跟上" }] },
      ],
    },
    { id: "end", title: "灯灭", beats: [{ description: "灯灭了" }] },
  ],
});

const write = (payload: Record<string, unknown>, headers = creator, id = projectId) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${id}/shots/lane/prompt-write`, headers, payload: { writeId: randomUUID(), mode: "write", ...payload } });
const shot = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/lane`, headers: creator })).json();
const ops = (list: unknown[]) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/lane/ops`, headers: creator, payload: { batchId: randomUUID(), ops: list } });

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async (role: "admin" | "creator") => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `pw_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    return { authorization: `Bearer ${r.json().accessToken}` };
  };
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  await app.get(CasbinService).reload();

  const imported = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: script() } });
  expect(imported.statusCode, JSON.stringify(imported.json())).toBe(201);
  projectId = imported.json().id;

  const mock = await createChannel(app, admin, { protocol: "mock", baseUrl: "https://mock.local" });
  routeModel = await createModel(app, admin, { channelId: mock, upstream: "mock-route", modality: "chat", cost: cost.chat(1, 1) });
  pickable = await createModel(app, admin, { channelId: mock, upstream: "mock-pick", modality: "chat", cost: cost.chat(4, 16) });
  hidden = await createModel(app, admin, { channelId: mock, upstream: "mock-hidden", modality: "chat", cost: cost.chat(1, 1) });
  // 两个 AI 图片节点:一个画第 2 拍结束时的画面,一个没有归属
  const added = await ops([
    { op: "insert", list: { kind: "nodes" }, item: { id: "node_end", kind: "imageAi", owner: { beatId: "b2", when: "end" } }, after: null },
    { op: "insert", list: { kind: "nodes" }, item: { id: "node_free", kind: "imageAi" }, after: "node_end" },
  ]);
  expect(added.json().outcomes.map((o: { status: string }) => o.status)).toEqual(["applied", "applied"]);
  const minimax = await createChannel(app, admin, { protocol: "minimax" });
  hailuoKey = await createModel(app, admin, { channelId: minimax, upstream: "MiniMax-Hailuo-2.3", name: "Hailuo 2.3", modality: "video",
    cost: cost.clip({ "6s": 2000, "10s": 4000 }), scope: "creator" });
  // 创作者只能选技能模型顺序里的模型(ADR-083):写提示词的两个技能共用一个选择器
  await setSkillModels(app, admin, "video.beat", hailuoKey);
  const defaults = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { genDefaults: { videoModelKey: hailuoKey } } }));
  expect(defaults.statusCode, defaults.body).toBe(200);
  await setSkillModels(app, admin, "shot.beat.videoprompt", [routeModel, pickable, hidden]);
  await setSkillModels(app, admin, "shot.beat.imageprompt", routeModel);
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(() => new GatedProvider());
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

describe("写提示词可选的文本模型", () => {
  const list = async () => (await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator })).json().items as Array<Record<string, unknown>>;
  const keys = async () => (await list()).map((m) => m.key);
  const setModel = (key: string, payload: Record<string, unknown>, headers = admin) =>
    app.inject({ method: "PATCH", url: `/api/admin/ai/models/${key}`, headers, payload });

  it("开放给创作者的才进列表,写提示词的默认模型也在(标缺省、排第一);带一句特点和写一次的估价", async () => {
    expect(await keys()).not.toContain(pickable);
    expect(await keys()).not.toContain(hidden);
    const r = await setModel(pickable, { scope: "creator", note: "快,便宜" });
    expect(r.statusCode, r.body).toBe(200);
    const items = await list();
    expect(items.find((m) => m.key === pickable)).toEqual({ key: pickable, label: "mock-pick", note: "快,便宜", estimateMilli: 34, isDefault: false });
    expect(items[0]).toMatchObject({ key: routeModel, isDefault: true });
    const admins = (await app.inject({ method: "GET", url: "/api/admin/ai/models", headers: admin })).json().items as Array<Record<string, unknown>>;
    expect(admins.find((m) => m.key === pickable)).toMatchObject({ scope: "creator", note: "快,便宜", usable: true, known: true });
    expect(admins.find((m) => m.key === routeModel)).toMatchObject({ scope: "internal", skills: ["shot.beat.imageprompt", "shot.beat.videoprompt"] });
    expect((await setModel("no-such-model", { scope: "creator" })).statusCode).toBe(404);
    expect((await setModel(pickable, { scope: "internal" }, creator)).statusCode).toBe(403);
  });

  it("价目不全的建不了;aicloud 文本模型能开放;协议跑不了文本的开放不了,早先开了的也不进列表", async () => {
    const aicloud = await createChannel(app, admin, { protocol: "aicloud" });
    const bad = await app.inject({ method: "POST", url: "/api/admin/ai/models", headers: admin, payload: {
      key: newModelKey("chat"), name: "DeepSeek", modality: "chat", channelId: aicloud, upstream: "deepseek-v4.1-flash-1214",
      cost: [{ unit: "input_mtok", price: 2_000_000 }], scope: "creator" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toContain("输出");
    const chat = await createModel(app, admin, { channelId: aicloud, upstream: "deepseek-v4.1-flash-1214", modality: "chat", cost: cost.chat(2, 8), scope: "creator" });
    expect(await keys()).not.toContain(chat); // 还不在技能的模型顺序里
    await setSkillModels(app, admin, "shot.beat.videoprompt", [routeModel, pickable, hidden, chat]);
    expect(await keys()).toContain(chat);
    // 收回总是可以的
    expect((await setModel(chat, { scope: "internal" })).statusCode).toBe(200);
    expect(await keys()).not.toContain(chat);

    // 库里有一个工厂认不出的渠道协议(后台建不出来,直接写库):开放不了,早先开了的也不进列表
    const [odd] = await db.insert(cAiChannels).values({ name: randomUUID(), protocol: "videoonly", baseUrl: "https://odd.invalid", apiKeyEnc: "x" }).returning({ id: cAiChannels.id });
    const oddKey = newModelKey("odd");
    await db.insert(cAiModels).values({ key: oddKey, name: "odd-chat", modality: "chat", channelId: odd!.id, upstream: "odd-chat", cost: cost.chat(1, 1), costVersion: "v" });
    const r = await setModel(oddKey, { scope: "creator" });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain("videoonly");
    await db.update(cAiModels).set({ scope: "creator" }).where(eq(cAiModels.key, oddKey));
    await writeSkillModels(db, "shot.beat.videoprompt", [routeModel, pickable, hidden, chat, oddKey]);
    expect(await keys()).not.toContain(oddKey);
    await db.update(cAiModels).set({ scope: "internal" }).where(eq(cAiModels.key, oddKey));
    await writeSkillModels(db, "shot.beat.videoprompt", [routeModel, pickable, hidden]);
  });
});

describe("AI 图片节点可选的出图模型", () => {
  it("开放给创作者、能力表认识的才列出;shot.beat.frame 的默认模型也在,标缺省、排第一", async () => {
    const list = async () => (await app.inject({ method: "GET", url: "/api/creator/image-models", headers: creator })).json().items as Array<Record<string, unknown>>;
    const minimax = await createChannel(app, admin, { protocol: "minimax" });
    const aicloud = await createChannel(app, admin, { protocol: "aicloud" });
    const image = (channelId: string, upstream: string, price: number, scope: "creator" | "internal" = "creator") =>
      createModel(app, admin, { channelId, upstream, modality: "image", cost: cost.image(price), scope });
    const open = await image(minimax, "image-01", 25);
    const internal = await image(minimax, "image-01-internal", 25, "internal");
    const h3 = await image(aicloud, "MiniMax-H3-Image", 300);
    const routed = await image(minimax, "image-01-route", 30, "internal");
    // 能力表不认识的出图模型开放不了
    const unsupported = await app.inject({ method: "POST", url: "/api/admin/ai/models", headers: admin, payload: {
      key: newModelKey("image"), name: "seedance", modality: "image", channelId: aicloud, upstream: "doubao-seedance-2-5-260628", cost: cost.image(300), scope: "creator" } });
    expect(unsupported.statusCode).toBe(400);
    expect(unsupported.json().message).toContain("能力表");
    // 测试文件共用一个库:借用技能 shot.beat.frame 的配置,结束时还原。选择器只列技能模型顺序里的:默认 + 开放给创作者的
    const restore = await snapshotSkill(db, "shot.beat.frame");
    try {
      await setSkillModels(app, admin, "shot.beat.frame", [routed, internal, open, h3]);
      const items = await list();
      const keys = items.map((m) => m.key);
      expect(keys).toContain(open);
      expect(keys).not.toContain(internal);
      expect(items.find((m) => m.key === h3)).toMatchObject({ label: "MiniMax-H3-Image", isDefault: false, perImageMilli: 300, subjectRefs: 1 });
      expect(items[0]).toMatchObject({ key: routed, label: "image-01-route", isDefault: true, perImageMilli: 30 });
      expect(items.find((m) => m.key === open)).toMatchObject({ label: "image-01", isDefault: false, perImageMilli: 25, subjectRefs: 1 });
      expect((await app.inject({ method: "GET", url: "/api/creator/image-models" })).statusCode).toBe(401);
    } finally {
      await restore();
    }
  });
});

describe("用量流水", () => {
  it("列最近的 100 条,新的在前", async () => {
    // 比库里已有的都新(放在将来),测完删掉,不影响别的测试文件
    const base = Date.parse("2099-01-01T00:00:00Z");
    const rows = await db.insert(cLlmUsage).values(Array.from({ length: 105 }, (_, i) => ({ skill: "usage.order.test", model: `m${i}`, createdAt: new Date(base + i * 1000) }))).returning({ id: cLlmUsage.id });
    try {
      const items = (await app.inject({ method: "GET", url: "/api/admin/llm/usage", headers: admin })).json().items as Array<{ model: string; createdAt: string }>;
      expect(items).toHaveLength(100);
      expect(items[0]).toMatchObject({ model: "m104", createdAt: new Date(base + 104_000).toISOString() });
      expect(items[99]).toMatchObject({ model: "m5" });
      expect(items.map((u) => u.createdAt)).toEqual([...items.map((u) => u.createdAt)].sort().reverse());
    } finally {
      await db.delete(cLlmUsage).where(eq(cLlmUsage.skill, "usage.order.test"));
      expect(rows).toHaveLength(105);
    }
  });
});

describe("AI 写视频提示词", () => {
  it("写好后服务端直接写入:AI 写、带指纹,版本号加一;读到导演意图、@ 到的设定和字数上限", async () => {
    const before = await shot();
    reply = "```\n林照提灯走进巷口,镜头缓缓推近\n```";
    const r = await write({ target: { kind: "beat", beatId: "b1" } });
    expect(r.statusCode, r.body).toBe(200);
    const body = PromptWriteResultSchema.parse(r.json());
    expect(body).toMatchObject({ status: "applied", text: "林照提灯走进巷口,镜头缓缓推近", revision: before.revision + 1 });
    expect(body.op).toMatchObject({ op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", value: { src: "ai", text: "林照提灯走进巷口,镜头缓缓推近" } });
    expect(body.op).not.toHaveProperty("old");
    const vp = (await shot()).shot.beats[0].videoprompt;
    expect(vp).toEqual((body.op as { value: unknown }).value);
    expect(Object.keys(vp.sourceHash).sort()).toEqual(["beat", "entities", "shot", "style"]);
    expect(lastModel).toBe("mock-route");
    expect(lastUser).toContain("镜头意图:让玩家决定信不信她");
    expect(lastUser).toContain("林照(角色):少卿;青衫");
    expect(lastUser).toContain("视觉风格:工笔重彩");
    expect(lastUser).toContain("字数上限:1800 字");
    expect(lastUser).toContain("创作者的草稿:(没有");
  });

  it("选模型:这次带的要在可选列表里(默认模型也能点名);作品选的模型下线后拦下来,不悄悄换", async () => {
    expect((await write({ target: { kind: "beat", beatId: "b1" }, modelKey: hidden })).statusCode).toBe(400);
    expect((await write({ target: { kind: "beat", beatId: "b1" }, modelKey: routeModel })).statusCode).toBe(200);
    expect(lastModel).toBe("mock-route");
    expect((await write({ target: { kind: "beat", beatId: "b1" }, modelKey: pickable })).statusCode).toBe(200);
    expect(lastModel).toBe("mock-pick");

    const patch = async (genDefaults: Record<string, unknown>) =>
      app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { genDefaults: { videoModelKey: hailuoKey, ...genDefaults } } }));
    expect((await patch({ promptModelKey: hidden })).statusCode).toBe(400);
    expect((await patch({ promptModelKey: pickable })).statusCode).toBe(200);
    await write({ target: { kind: "beat", beatId: "b2" } });
    expect(lastModel).toBe("mock-pick");
    // 后台把它下线:作品选的不能再用,拦下来让创作者换一个(ADR-082)
    await app.inject({ method: "PATCH", url: `/api/admin/ai/models/${pickable}`, headers: admin, payload: { scope: "offline" } });
    const blocked = await write({ target: { kind: "beat", beatId: "b2" } });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().message).toBe("作品默认的写提示词模型「mock-pick」已下线,请在作品设置里换一个模型");
    expect((await patch({})).statusCode).toBe(200);
    await write({ target: { kind: "beat", beatId: "b2" } });
    expect(lastModel).toBe("mock-route");
    expect(lastUser).toContain("前一拍:第 1 拍:@林照 提灯走进巷口");
  });

  it("润色:在现在存着的那段上写,草稿进用户消息;还没有内容时不能润色", async () => {
    const now = (await shot()).shot.beats[0].videoprompt;
    const mine = { src: "mine", text: "我自己写的一段", writtenAt: "2026-12-17T00:00:00.000Z" };
    expect((await ops([{ op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", old: now, value: mine }])).json().outcomes[0].status).toBe("applied");
    reply = "润色过的";
    const r = await write({ target: { kind: "beat", beatId: "b1" }, mode: "polish" });
    expect(r.json()).toMatchObject({ status: "applied", op: { old: mine, value: { src: "ai", text: "润色过的" } } });
    expect(lastUser).toContain("创作者的草稿:我自己写的一段");

    const cleared = (await shot()).shot.beats[0].videoprompt;
    await ops([{ op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", old: cleared }]);
    expect((await write({ target: { kind: "beat", beatId: "b1" }, mode: "polish" })).statusCode).toBe(400);
  });

  it("写的时候这段提示词被别处改了:冲突,不写入,把文字交回", async () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const started = new Promise<void>((r) => (entered = r));
    reply = "迟到的 AI 稿";
    const pending = write({ target: { kind: "beat", beatId: "b1" } });
    await started;
    const mine = { src: "mine", text: "我先改了", writtenAt: "2026-12-17T00:00:00.000Z" };
    expect((await ops([{ op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", value: mine }])).json().outcomes[0].status).toBe("applied");
    release();
    gate = undefined;
    expect((await pending).json()).toEqual({ status: "conflict", text: "迟到的 AI 稿", warnings: [] });
    expect((await shot()).shot.beats[0].videoprompt).toEqual(mine);
  });

  it("停止:正在等模型的中断,不写入;只能停自己发起的", async () => {
    gate = new Promise(() => {});
    const started = new Promise<void>((r) => (entered = r));
    const writeId = randomUUID();
    const before = (await shot()).shot.beats[1].videoprompt;
    const pending = app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/lane/prompt-write`, headers: creator, payload: { writeId, mode: "write", target: { kind: "beat", beatId: "b2" } } });
    await started;
    const cancel = (headers: Record<string, string>) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/prompt-writes/${writeId}/cancel`, headers });
    expect((await cancel(other)).json()).toEqual({ cancelled: false });
    expect((await cancel(creator)).json()).toEqual({ cancelled: true });
    expect((await pending).json()).toEqual({ status: "cancelled", warnings: [] });
    gate = undefined;
    expect((await shot()).shot.beats[1].videoprompt).toEqual(before);
    expect((await cancel(creator)).json()).toEqual({ cancelled: false });
  });
});

describe("AI 写画面提示词", () => {
  it("写到 AI 图片节点上,按归属的拍和画面时刻写;没有归属的只能润色;不在了是 gone", async () => {
    reply = "巷尾的灯影";
    const r = await write({ target: { kind: "node", nodeId: "node_end" } });
    expect(r.json()).toMatchObject({ status: "applied", op: { target: { kind: "node", node: "node_end" }, field: "prompt", value: { src: "ai", text: "巷尾的灯影" } } });
    expect(lastUser).toContain("画面时刻:这一拍结束时的画面");
    expect(lastUser).toContain("前一拍:第 1 拍");
    const node = (await shot()).board.nodes.find((n: { id: string }) => n.id === "node_end");
    expect(Object.keys(node.prompt.sourceHash).sort()).toEqual(["beat", "entities", "prev", "shot", "style"]);

    expect((await write({ target: { kind: "node", nodeId: "node_free" } })).statusCode).toBe(400);
    expect((await write({ target: { kind: "node", nodeId: "nowhere" } })).json()).toEqual({ status: "gone", warnings: [] });
    expect((await write({ target: { kind: "beat", beatId: "nowhere" } })).json()).toEqual({ status: "gone", warnings: [] });
  });

  it("别人的作品:404", async () => {
    expect((await write({ target: { kind: "beat", beatId: "b1" } }, other)).statusCode).toBe(404);
  });
});
