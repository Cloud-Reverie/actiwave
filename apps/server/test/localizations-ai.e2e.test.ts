import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cLlmRoutes } from "@actiwave/db";
import { l10nKey } from "@actiwave/dsl";
import { LocalizationAiResultSchema } from "@actiwave/api";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";

/**
 * AI 翻译作品内容(ADR-074 第 2 期):真实走路由、预算、skill 拼装与结构化解析,只把渠道换成 mock。
 * 先译名字做词表、再按批译正文;漏写的 @ 引用补上;人写的不动、AI 译的原文改了重译;同时只跑一轮。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>;
let projectId: string;
let lin: string;
let deck: string;
let modelId: string;

const NAMES: Record<string, string> = { 灯市: "Lantern Night", 林照: "Lin Zhao", 宫门: "Palace Gate", 路人: "Passerby", 阿照: "Zhao" };
let lastUser = "";
let calls = 0;
/** 按条目 id 改写回复(缺省:名字查表,正文前加 EN:) */
let tweak: (item: { id: string; text: string }) => string | null = (item) => item.text;
let delayMs = 0;
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);
const reply = (user: string) => {
  const items = user
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l) as { id: string; text: string });
  const out = items.flatMap((i) => {
    const text = NAMES[i.text] ?? (i.text.includes("\n") ? i.text.split("\n").map((t) => NAMES[t] ?? t).join("\n") : `EN:${i.text}`);
    const tweaked = tweak({ id: i.id, text });
    return tweaked === null ? [] : [{ id: Number(i.id), text: tweaked }];
  });
  return JSON.stringify({ items: out });
};

const api = (suffix: string, id = projectId) => `/api/creator/projects/${id}${suffix}`;
const translate = (headers = creator, lang = "en", id = projectId) => app.inject({ method: "POST", url: api(`/localizations/${lang}/ai`, id), headers, payload: {} });
const getEn = async () =>
  (await app.inject({ method: "GET", url: api("/localizations/en"), headers: creator })).json() as {
    units: Array<{ key: string; value: string | null; status: string; origin?: string; reviewed?: boolean; issues?: unknown[] }>;
    counts: { total: number; done: number; stale: number; missing: number };
  };
const valueOf = async (key: string) => (await getEn()).units.find((u) => u.key === key);

const script = () => ({
  format: "actiwave.script",
  schemaVersion: 1,
  project: { title: "灯市", synopsis: "上元夜,一封没有署名的信" },
  codex: [
    { type: "character", name: "林照", profile: "少卿", visual: { prompt: "青衫" }, player: { aliases: ["阿照"] } },
    { type: "scene", name: "宫门", visual: { prompt: "朱红宫门" } },
  ],
  storylines: [
    {
      id: "main",
      title: "主线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_deck", kind: "shot", shot: "deck" },
          { id: "n_end", kind: "ending", shot: "dawn" },
        ],
        edges: [
          { from: "n_start", to: "n_deck" },
          { from: "n_deck", to: "n_end" },
        ],
      },
    },
  ],
  shots: [
    {
      id: "deck",
      title: "灯下",
      beats: [
        { id: "b1", description: "@宫门 外，@林照 等在灯下" },
        { id: "b2", description: "对话", dialogue: [{ id: "line_t1", speaker: "林照", text: "你来了。" }, { id: "line_t2", speaker: "路人", text: "让一让！" }] },
      ],
    },
    { id: "dawn", title: "天明", beats: [{ id: "b3", description: "天亮了" }] },
  ],
});

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async (role: "admin" | "creator") => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `l10nai_${role}_${randomUUID().slice(0, 8)}`, password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, role);
    return { authorization: `Bearer ${r.json().accessToken}` };
  };
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  await app.get(CasbinService).reload();

  const imported = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: script() } });
  expect(imported.statusCode, imported.body).toBe(201);
  projectId = imported.json().id;
  const codex = (await app.inject({ method: "GET", url: api("/codex"), headers: creator })).json().entities as Array<{ slug: string; name: string }>;
  lin = codex.find((e) => e.name === "林照")!.slug;
  deck = "deck"; // 剧本导入保留分镜 id

  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const model = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: "mock-chat", modality: "chat" } });
  modelId = model.json().id;
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${modelId}/pricing`, headers: admin, payload: { pricePromptMilli: 1, priceCompletionMilli: 1 } });

  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new MockProvider({ reply: (req) => ((calls += 1), (lastUser = userOf(req)), reply(lastUser)), get delayMs() { return delayMs; } }),
  );
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

describe("AI 翻译作品内容 e2e(ADR-074 第 2 期)", () => {
  it("没加英文 400;别人的作品 404;没配模型 503", async () => {
    expect((await translate()).statusCode).toBe(400);
    const r = await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { languages: { source: "zh", targets: [{ lang: "en", live: false }] } } }));
    expect(r.statusCode, r.body).toBe(200);
    expect((await translate(other)).statusCode).toBe(404);
    await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, "work.translate"));
    const off = await translate();
    expect(off.statusCode).toBe(503);
    expect(off.json().message).toContain("AI 翻译暂未开放");
    const route = await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "work.translate", modelId } });
    expect(route.statusCode).toBeLessThan(300);
  });

  it("人写的译文先存一条:AI 不会动它", async () => {
    const r = await app.inject({ method: "PUT", url: api("/localizations/en"), headers: creator, payload: { entries: [{ key: l10nKey.shot(deck, "title"), value: "Under the Lamps" }] } });
    expect(r.statusCode, r.body).toBe(200);
  });

  it("第一批只译名字(作品名、名字、别称、临时说话人),词表还空着", async () => {
    const r = await translate();
    expect(r.statusCode, r.body).toBe(200);
    const body = LocalizationAiResultSchema.parse(r.json());
    expect(body.phase).toBe("names");
    expect(body.translated).toBe(5);
    expect(lastUser).toContain("(还没有,这一批就是名字)");
    expect(lastUser).toContain("从中文译成英文");
    expect(lastUser).toContain('"where":"设定集人物「林照」· 名字"');
    expect((await valueOf(l10nKey.entity(lin, "name")))).toMatchObject({ value: "Lin Zhao", status: "done", origin: "ai", reviewed: false });
    expect((await valueOf(l10nKey.entity(lin, "aliases")))?.value).toBe("Zhao");
    expect((await valueOf(l10nKey.speaker("路人")))?.value).toBe("Passerby");
    expect(body.remaining).toBeGreaterThan(0);
  });

  it("正文照词表译;@ 引用以 @{名字} 给模型,漏写的按名字补上;没译回来的留到下一轮", async () => {
    const narration = l10nKey.narration(deck, "b1");
    tweak = (item) => {
      if (item.text.startsWith("EN:@{宫门}")) return "Outside the Palace Gate, Lin Zhao waits beneath the lamps.";
      if (item.text === "EN:你来了。") return null; // 模型漏了这一条
      return item.text;
    };
    const r = await translate();
    expect(r.statusCode, r.body).toBe(200);
    const body = LocalizationAiResultSchema.parse(r.json());
    expect(body.phase).toBe("text");
    expect(lastUser).toContain("林照 → Lin Zhao");
    expect(lastUser).toContain("阿照 → Zhao");
    expect(lastUser).toContain('"text":"@{宫门} 外，@{林照} 等在灯下"');
    expect(lastUser).toContain('"where":"分镜「灯下」· 旁白"');
    expect(body.issues).toEqual([]);
    expect((await valueOf(narration))?.value).toBe("Outside the @{Palace Gate}, @{Lin Zhao} waits beneath the lamps.");
    expect((await valueOf(l10nKey.line(deck, "b2", 0)))?.status).toBe("missing");
    expect((await valueOf(l10nKey.shot(deck, "title")))).toMatchObject({ value: "Under the Lamps", origin: "human" });
    expect(body.remaining).toBe(1);

    tweak = (item) => item.text;
    const next = LocalizationAiResultSchema.parse((await translate()).json());
    expect(next).toMatchObject({ phase: "text", translated: 1, remaining: 0 });
    expect(next.counts.missing).toBe(0);
    expect((await valueOf(l10nKey.line(deck, "b2", 0)))?.value).toBe("EN:你来了。");

    const before = calls;
    expect(LocalizationAiResultSchema.parse((await translate()).json())).toMatchObject({ phase: "done", translated: 0, remaining: 0 });
    expect(calls).toBe(before); // 没有要译的就不调模型
  });

  it("原文改了:AI 译的重译,人写的留着标「原文已改」", async () => {
    const patch = await app.inject(
      await freshEditRequest(app, {
        method: "PATCH",
        url: api(`/shots/${deck}`),
        headers: creator,
        payload: {
          title: "灯下重逢",
          beats: [
            { id: "b1", description: "@宫门 外，@林照 独自等在灯下" },
            { id: "b2", description: "对话", dialogue: [{ id: "line_t3", speaker: "林照", text: "你来了。" }, { id: "line_t4", speaker: "路人", text: "让一让！" }] },
          ],
        },
      }),
    );
    expect(patch.statusCode, patch.body).toBe(200);
    expect((await valueOf(l10nKey.narration(deck, "b1")))?.status).toBe("stale");
    const r = LocalizationAiResultSchema.parse((await translate()).json());
    expect(r).toMatchObject({ phase: "text", translated: 1, remaining: 0 });
    expect((await valueOf(l10nKey.narration(deck, "b1")))).toMatchObject({ value: "EN:@{宫门} 外，@{林照} 独自等在灯下", status: "done" });
    expect((await valueOf(l10nKey.shot(deck, "title")))).toMatchObject({ value: "Under the Lamps", status: "stale", origin: "human" });
  });

  it("同一部作品同时只跑一轮:第二个请求 409", async () => {
    await app.inject({ method: "PUT", url: api("/localizations/en"), headers: creator, payload: { entries: [{ key: l10nKey.narration(deck, "b1"), value: null }] } });
    delayMs = 300;
    try {
      const [a, b] = await Promise.all([translate(), new Promise((r) => setTimeout(r, 50)).then(() => translate())]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
      expect((a.statusCode === 409 ? a : b).json().message).toContain("正在翻译");
    } finally {
      delayMs = 0;
    }
    expect((await getEn()).counts.missing).toBe(0);
  });

  it("译完后发布包带上英文叠加层(开放英文后能发布)", async () => {
    // 剩下的 stale 是人写的标题:不拦发布(只有没译的才拦)
    const live = await app.inject(await freshEditRequest(app, { method: "PATCH", url: api(""), headers: creator, payload: { languages: { source: "zh", targets: [{ lang: "en", live: true }] } } }));
    expect(live.statusCode, live.body).toBe(200);
    const pub = await app.inject({ method: "POST", url: api("/publish"), headers: creator, payload: { idempotencyKey: randomUUID() } });
    expect(pub.statusCode, pub.body).toBeLessThan(300);
  });

  it("翻译页点名重译:人写的也重译成 AI 未校对;不存在的条目 400;一次最多 40 条", async () => {
    const title = l10nKey.shot(deck, "title");
    const bad = await app.inject({ method: "POST", url: api("/localizations/en/ai"), headers: creator, payload: { keys: ["shot/nope/title"] } });
    expect(bad.statusCode).toBe(400);
    const many = await app.inject({ method: "POST", url: api("/localizations/en/ai"), headers: creator, payload: { keys: Array.from({ length: 41 }, (_v, i) => `k${i}`) } });
    expect(many.statusCode).toBe(400);
    const r = await app.inject({ method: "POST", url: api("/localizations/en/ai"), headers: creator, payload: { keys: [title] } });
    expect(r.statusCode, r.body).toBe(200);
    expect(LocalizationAiResultSchema.parse(r.json())).toMatchObject({ phase: "text", translated: 1 });
    expect(lastUser).toContain('"text":"灯下重逢"');
    expect(await valueOf(title)).toMatchObject({ value: "EN:灯下重逢", status: "done", origin: "ai", reviewed: false });
  });
});
