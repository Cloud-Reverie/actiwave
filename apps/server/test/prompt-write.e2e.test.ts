import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cLlmModels, cLlmProviders, cLlmRoutes, cLlmUsage } from "@actiwave/db";
import { eq } from "drizzle-orm";
import { MockProvider, messageText, type ChatRequest, type ChatResult } from "@actiwave/llm";
import { PromptWriteResultSchema } from "@actiwave/api";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers } from "./helpers";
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
let routeModel: string;
let pickable: string;
/** 作品默认的视频模型(海螺 2.3,提示词上限 2000 字):别的测试文件建的 video.beat 路由不影响这里的字数上限 */
let hailuoId: string;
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

  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const model = async (name: string) => (await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: name, modality: "chat" } })).json().id as string;
  routeModel = await model("mock-route");
  pickable = await model("mock-pick");
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${pickable}/pricing`, headers: admin, payload: { pricePromptMilli: 4, priceCompletionMilli: 16 } });
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${routeModel}/pricing`, headers: admin, payload: { pricePromptMilli: 1, priceCompletionMilli: 1 } });
  // 两个 AI 图片节点:一个画第 2 拍结束时的画面,一个没有归属
  const added = await ops([
    { op: "insert", list: { kind: "nodes" }, item: { id: "node_end", kind: "imageAi", owner: { beatId: "b2", when: "end" } }, after: null },
    { op: "insert", list: { kind: "nodes" }, item: { id: "node_free", kind: "imageAi" }, after: "node_end" },
  ]);
  expect(added.json().outcomes.map((o: { status: string }) => o.status)).toEqual(["applied", "applied"]);
  const minimax = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "minimax", baseUrl: "https://minimax.invalid", apiKey: "not-a-real-key" } });
  hailuoId = (await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: minimax.json().id, model: "MiniMax-Hailuo-2.3", modality: "video" } })).json().id;
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${hailuoId}/pricing`, headers: admin, payload: { priceVideo6Milli: 2000, priceVideo10Milli: 4000 } });
  const defaults = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { genDefaults: { videoModelId: hailuoId } } }));
  expect(defaults.statusCode, defaults.body).toBe(200);
  for (const skill of ["shot.beat.videoprompt", "shot.beat.imageprompt"]) {
    const r = await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill, modelId: routeModel } });
    expect(r.statusCode).toBeLessThan(300);
  }
  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(() => new GatedProvider());
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

describe("写提示词可选的文本模型", () => {
  it("后台开了「创作者可选」才进列表;带一句特点和写一次的估价;只有文本模型能开", async () => {
    const list = async () => (await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator })).json().items as Array<Record<string, unknown>>;
    expect((await list()).map((m) => m.id)).not.toContain(pickable);
    const r = await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${pickable}/creator`, headers: admin, payload: { creatorSelectable: true, creatorNote: "快,便宜" } });
    expect(r.statusCode).toBe(200);
    expect((await list()).find((m) => m.id === pickable)).toEqual({ id: pickable, label: "mock-pick", note: "快,便宜", estimateMilli: 34, isDefault: false });
    const admins = (await app.inject({ method: "GET", url: "/api/admin/llm/models", headers: admin })).json().items as Array<Record<string, unknown>>;
    expect(admins.find((m) => m.id === pickable)).toMatchObject({ creatorSelectable: true, creatorNote: "快,便宜" });
    expect((await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${randomUUID()}/creator`, headers: admin, payload: { creatorSelectable: true, creatorNote: null } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${pickable}/creator`, headers: creator, payload: { creatorSelectable: false, creatorNote: null } })).statusCode).toBe(403);
  });

  it("没配输入、输出单价的开不了「创作者可选」;配了价的 aicloud 文本模型能开;渠道类型跑不了文本的不进列表", async () => {
    const list = async () => ((await app.inject({ method: "GET", url: "/api/creator/text-models", headers: creator })).json().items as Array<{ id: string }>).map((m) => m.id);
    const aicloud = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "aicloud", baseUrl: "https://aicloud.invalid", apiKey: "not-a-real-key" } });
    const chat = (await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: aicloud.json().id, model: "deepseek-v4.1-flash-1214", modality: "chat" } })).json().id as string;
    const open = () => app.inject({ method: "PATCH", url: `/api/admin/llm/models/${chat}/creator`, headers: admin, payload: { creatorSelectable: true, creatorNote: null } });
    let r = await open();
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain("单价");
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${chat}/pricing`, headers: admin, payload: { pricePromptMilli: 2, priceCompletionMilli: null } });
    expect((await open()).statusCode).toBe(400);
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${chat}/pricing`, headers: admin, payload: { pricePromptMilli: 2, priceCompletionMilli: 8 } });
    r = await open();
    expect(r.statusCode).toBe(200);
    expect(await list()).toContain(chat);
    // 关掉总是可以的
    expect((await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${chat}/creator`, headers: admin, payload: { creatorSelectable: false, creatorNote: null } })).statusCode).toBe(200);
    expect(await list()).not.toContain(chat);

    // 早先开了、后来单价被清掉的,列表里也没有
    await db.update(cLlmModels).set({ creatorSelectable: true, priceCompletionMilli: null }).where(eq(cLlmModels.id, chat));
    expect(await list()).not.toContain(chat);
    await db.update(cLlmModels).set({ creatorSelectable: false }).where(eq(cLlmModels.id, chat));

    // 库里有一个工厂认不出的渠道类型(管理端建不出来,直接写库):开不了,早先开了的也不进列表
    const [odd] = await db.insert(cLlmProviders).values({ name: randomUUID(), type: "videoonly", baseUrl: "https://odd.invalid", apiKeyEnc: "x" }).returning({ id: cLlmProviders.id });
    const [oddModel] = await db.insert(cLlmModels).values({ providerId: odd!.id, model: "odd-chat", modality: "chat", pricePromptMilli: 1, priceCompletionMilli: 1 }).returning({ id: cLlmModels.id });
    r = await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${oddModel!.id}/creator`, headers: admin, payload: { creatorSelectable: true, creatorNote: null } });
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toContain("videoonly");
    await db.update(cLlmModels).set({ creatorSelectable: true }).where(eq(cLlmModels.id, oddModel!.id));
    expect(await list()).not.toContain(oddModel!.id);
    await db.update(cLlmModels).set({ creatorSelectable: false }).where(eq(cLlmModels.id, oddModel!.id));
  });
});

describe("AI 图片节点可选的出图模型", () => {
  it("启用中、渠道和模型能出图、配了每张单价的才列出;shot.beat.frame 路由上的是缺省、排第一", async () => {
    const list = async () => (await app.inject({ method: "GET", url: "/api/creator/image-models", headers: creator })).json().items as Array<Record<string, unknown>>;
    const minimaxName = randomUUID();
    const minimax = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: minimaxName, type: "minimax", baseUrl: "https://minimax.invalid", apiKey: "not-a-real-key" } });
    const aicloud = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "aicloud", baseUrl: "https://aicloud.invalid", apiKey: "not-a-real-key" } });
    const image = async (providerId: string, name: string, price?: number) => {
      const id = (await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId, model: name, modality: "image" } })).json().id as string;
      if (price !== undefined) await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${id}/pricing`, headers: admin, payload: { pricePerImageMilli: price } });
      return id;
    };
    const priced = await image(minimax.json().id, "image-01", 25);
    const unpriced = await image(minimax.json().id, "image-01-unpriced");
    const h3 = await image(aicloud.json().id, "MiniMax-H3-Image", 300);
    const unsupported = await image(aicloud.json().id, "doubao-seedance-2-5-260628", 300);
    const routed = await image(minimax.json().id, "image-01-route", 30);
    // 测试文件共用一个库:借用 shot.beat.frame 路由,结束时还原
    const [before] = await db.select({ modelId: cLlmRoutes.modelId }).from(cLlmRoutes).where(eq(cLlmRoutes.skill, "shot.beat.frame"));
    try {
      const route = await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "shot.beat.frame", modelId: routed } });
      expect(route.statusCode).toBeLessThan(300);

      const items = await list();
      const ids = items.map((m) => m.id);
      expect(ids).toContain(priced);
      expect(ids).not.toContain(unpriced);
      expect(ids).not.toContain(unsupported);
      expect(items.find((m) => m.id === h3)).toMatchObject({ model: "MiniMax-H3-Image", isDefault: false, perImageMilli: 300, subjectRefs: 1 });
      expect(items[0]).toMatchObject({ id: routed, model: "image-01-route", isDefault: true, perImageMilli: 30 });
      expect(items.find((m) => m.id === priced)).toMatchObject({ model: "image-01", providerName: minimaxName, isDefault: false, perImageMilli: 25, subjectRefs: 1 });
      expect((await app.inject({ method: "GET", url: "/api/creator/image-models" })).statusCode).toBe(401);
    } finally {
      if (before) await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "shot.beat.frame", modelId: before.modelId } });
      else await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, "shot.beat.frame"));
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

  it("选模型:这次带的要在可选列表里;作品选的写提示词模型在列表里才用", async () => {
    expect((await write({ target: { kind: "beat", beatId: "b1" }, modelId: routeModel })).statusCode).toBe(400);
    expect((await write({ target: { kind: "beat", beatId: "b1" }, modelId: pickable })).statusCode).toBe(200);
    expect(lastModel).toBe("mock-pick");

    const patch = async (genDefaults: Record<string, unknown>) =>
      app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { genDefaults: { videoModelId: hailuoId, ...genDefaults } } }));
    expect((await patch({ promptModelId: routeModel })).statusCode).toBe(400);
    expect((await patch({ promptModelId: pickable })).statusCode).toBe(200);
    await write({ target: { kind: "beat", beatId: "b2" } });
    expect(lastModel).toBe("mock-pick");
    // 后台关掉之后,作品选的不再用,回到路由上的
    await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${pickable}/creator`, headers: admin, payload: { creatorSelectable: false, creatorNote: null } });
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
