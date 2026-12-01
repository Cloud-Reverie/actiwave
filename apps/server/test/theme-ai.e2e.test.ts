import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cLlmRoutes, cLlmUsage, cThemePresets } from "@actiwave/db";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { ThemeGenerateResultSchema, THEME_PRESET_LIMIT } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";
import { IMAGE_MAX_BYTES, imageSourceOf } from "../src/modules/themes/themes.service";
import { storage } from "../src/infra/storage";

/**
 * AI 生成主题与我的预设(ADR-053 T7)。真实走路由、预算预占、skill 拼装、结构化解析与归一;
 * 只把渠道实例换成 mock(按请求回固定 JSON),不调用付费模型。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>, plain: Record<string, string>;
let projectId: string;
/** 固定回复,或按本次方向(用户消息全文)回复:三个方向并行各调一次(P-93) */
let reply: string | ((user: string) => string);
let lastRequest: ChatRequest | undefined;
let requests: ChatRequest[] = [];
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);

const candidate = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  reason: "贴合作品气质",
  keywords: ["夜", "雨"],
  mode: "dark",
  palette: { bg: "#0b1220", ink: "#e6edf7", primary: "#3fb8e8", exit: "#2a7fb0", idle: "#3a4658", accent: "#e8b13f" },
  frame: "glow",
  plaque: "terminal",
  track: { style: "glow", meander: false },
  ending: "hex",
  marker: "cursor",
  texture: "rain",
  font: "mono",
  ...extra,
});

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async (role: "admin" | "creator" | null) => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `theme_${role ?? "user"}_${randomUUID().slice(0, 8)}`, password: "password123" } });
    if (role) await app.get(UsersRepository).grantRole(r.json().user.id, role);
    return { authorization: `Bearer ${r.json().accessToken}` };
  };
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  plain = await register(null);
  await app.get(CasbinService).reload();

  const p = await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "雨夜长街", synopsis: "私家侦探追查雨夜失踪案" } });
  projectId = p.json().id;
  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const model = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: "mock-vision", modality: "chat" } });
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${model.json().id}/pricing`, headers: admin, payload: { pricePromptMilli: 1, priceCompletionMilli: 1 } });
  await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill: "work.theme", modelId: model.json().id } });

  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new MockProvider({ reply: (req) => ((lastRequest = req), requests.push(req), typeof reply === "function" ? reply(userOf(req)) : reply) }),
  );
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

const generate = (headers: Record<string, string>, payload: Record<string, unknown> = {}, id = projectId) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${id}/ai/theme`, headers, payload });

describe("AI 生成主题", () => {
  it("三个方向并行各出一套,经归一与检查返回;作品上下文与基线色板进提示词;每次调用各自预占结算", async () => {
    requests = [];
    reply = (user) =>
      JSON.stringify({
        candidates: user.includes("正统方案")
          ? [candidate("夜雨", { player: { title: "poster", choices: "grid" } }), candidate("多余")]
          : user.includes("取色方案")
            ? [candidate("霓虹", { frame: "spiral" })]
            : [candidate("墨巷", { mode: "light", palette: { ...candidate("x").palette, bg: "#f4f1ea", ink: "#f0f0f0" } })],
      });
    const r = await generate(creator, { feeling: "冷峻、潮湿", basePalette: ["#203040", "#c0a080"] });
    expect(r.statusCode).toBe(200);
    const body = ThemeGenerateResultSchema.parse(r.json());
    expect(body.suggestions.map((s) => s.theme.name)).toEqual(["夜雨", "霓虹", "墨巷"]);
    expect(body.suggestions.every((s) => s.theme.source === "ai")).toBe(true);
    expect(body.suggestions[1]!.dropped).toContain("frame");
    expect(body.suggestions[0]!.theme.player).toEqual({ title: "poster", choices: "grid" }); // 播放器版式随候选带回(A11)
    expect(body.suggestions[2]!.corrections.some((c) => c.reason === "contrast")).toBe(true);
    expect(body.imagesUsed).toBe(false); // 作品还没有封面与场景图

    const user = messageText(lastRequest!.messages.find((m) => m.role === "user")!.content);
    expect(user).toContain("雨夜长街");
    expect(user).toContain("私家侦探追查雨夜失踪案");
    expect(user).toContain("冷峻、潮湿");
    expect(user).toContain("#203040");
    expect(user).toContain("swallowtail"); // 形状清单
    expect(user).toContain("title 主菜单：panel（"); // 播放器版式清单，每个取值带说明（ADR-067）
    expect(user).toContain("controls 游戏内控件：buttons（");
    const usage = await db.select().from(cLlmUsage).where(eq(cLlmUsage.skill, "work.theme"));
    expect(usage).toHaveLength(3);
    expect(usage.every((u) => !!u.operationId)).toBe(true);
    expect(requests.map(userOf).map((u) => u.match(/本次方向\(只写这一套\):(.{2})/)?.[1]).sort()).toEqual(["正统", "反差", "取色"].sort());
  });

  it("某个方向失败不影响其余:返回成功的那几套", async () => {
    reply = (user) => (user.includes("反差方案") ? "不是 JSON" : JSON.stringify({ candidates: [candidate(user.includes("正统方案") ? "正统" : "取色")] }));
    const r = await generate(creator);
    expect(r.statusCode).toBe(200);
    expect(ThemeGenerateResultSchema.parse(r.json()).suggestions.map((s) => s.theme.name)).toEqual(["正统", "取色"]);
  });

  it("模型输出无法解析时 502,不留半成品", async () => {
    reply = "抱歉,我只能给出文字描述";
    const r = await generate(creator);
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toMatch(/主题生成失败/);
  });

  it("非本人作品 404;普通用户无创作权限 403;输入越界 400", async () => {
    reply = JSON.stringify({ candidates: [candidate("夜雨")] });
    expect((await generate(other)).statusCode).toBe(404);
    expect((await generate(plain)).statusCode).toBe(403);
    expect((await generate(creator, { basePalette: ["red"] })).statusCode).toBe(400);
  });

  it("未配置模型路由时 503,提示先用预设", async () => {
    const [route] = await db.select().from(cLlmRoutes).where(eq(cLlmRoutes.skill, "work.theme"));
    await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, "work.theme"));
    const r = await generate(creator);
    expect(r.statusCode).toBe(503);
    expect(r.json().message).toMatch(/预设/);
    await db.insert(cLlmRoutes).values(route!);
  });

  it("附图:站内图片读字节转 base64,超限与不支持的格式跳过", async () => {
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const key = `test-theme/${randomUUID()}.png`;
    await storage.put(key, png, "image/png");
    expect(await imageSourceOf(storage.publicUrl(key))).toEqual({ kind: "base64", mediaType: "image/png", data: Buffer.from(png).toString("base64") });
    const big = `test-theme/${randomUUID()}.jpg`;
    await storage.put(big, new Uint8Array(IMAGE_MAX_BYTES + 1), "image/jpeg");
    expect(await imageSourceOf(storage.publicUrl(big))).toBeNull();
    expect(await imageSourceOf(storage.publicUrl(`test-theme/${randomUUID()}.svg`))).toBeNull();
    expect(await imageSourceOf("https://cdn.example.com/a.png")).toEqual({ kind: "url", url: "https://cdn.example.com/a.png" });
    await storage.delete(key);
    await storage.delete(big);
  });
});

describe("我的预设", () => {
  let presetId: string;

  it("存为预设:归一后保存,来源改为 custom,名称以预设名为准", async () => {
    const r = await app.inject({ method: "POST", url: "/api/creator/theme-presets", headers: creator, payload: { name: "我的夜雨", theme: { ...candidate("夜雨"), source: "ai", backdrop: { texture: "rain" }, junk: "<b>" } } });
    expect(r.statusCode).toBe(201);
    expect(r.json().theme).toMatchObject({ name: "我的夜雨", source: "custom", mode: "dark", backdrop: { texture: "rain" } });
    expect(r.json().theme.junk).toBeUndefined();
    presetId = r.json().id;
    const list = await app.inject({ method: "GET", url: "/api/creator/theme-presets", headers: creator });
    expect(list.json().items.map((x: { id: string }) => x.id)).toEqual([presetId]);
    expect((await app.inject({ method: "GET", url: "/api/creator/theme-presets", headers: other })).json().items).toEqual([]);
  });

  it("只能删自己的;普通用户 403;达上限 409", async () => {
    expect((await app.inject({ method: "DELETE", url: `/api/creator/theme-presets/${presetId}`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/creator/theme-presets", headers: plain })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: `/api/creator/theme-presets/${presetId}`, headers: creator })).statusCode).toBe(200);

    const me = await app.inject({ method: "GET", url: "/api/users/me", headers: other });
    await db.insert(cThemePresets).values(Array.from({ length: THEME_PRESET_LIMIT }, (_, i) => ({ ownerId: me.json().id, name: `p${i}`, theme: candidate(`p${i}`) })));
    const r = await app.inject({ method: "POST", url: "/api/creator/theme-presets", headers: other, payload: { name: "再来一个", theme: {} } });
    expect(r.statusCode).toBe(409);
  });
});
