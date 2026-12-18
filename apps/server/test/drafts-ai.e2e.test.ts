import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cLlmRoutes, cLlmUsage } from "@actiwave/db";
import { MockProvider, messageText, type ChatRequest } from "@actiwave/llm";
import { CodexEntryDraftSchema, CodexLabelsDraftSchema, EchoesDraftSchema, EndingHintDraftSchema, RecapDraftSchema } from "@actiwave/api";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, saveShot } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { LlmService } from "../src/modules/llm/llm.service";

/**
 * 图鉴与结局文字的 AI 起草(ADR-063 C4)。真实走路由、预算预占、skill 拼装、结构化解析与截断;
 * 只把渠道实例换成 mock(按 skill 回固定 JSON),不调用付费模型。起草不写库。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const SKILL_KEYS = ["codex.bio", "work.codexLabels", "ending.hint", "ending.echoes", "chapter.recap"];
let app: NestFastifyApplication;
let admin: Record<string, string>, creator: Record<string, string>, other: Record<string, string>, plain: Record<string, string>;
let projectId: string;
let nemo: string;
/** 按 skill(用户消息里的特征段)回复 */
let reply: (user: string) => string;
let lastUser = "";
const userOf = (req: ChatRequest) => messageText(req.messages.find((m) => m.role === "user")!.content);

const script = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: {
    title: "鹦鹉螺号",
    synopsis: "1868 年,一头海怪在大洋出没",
    variables: [{ key: "trust", type: "number", initial: 0, min: -3, max: 3 }],
  },
  codex: [
    { type: "character", name: "尼摩", profile: "鹦鹉螺号船长,沉默寡言", visual: { prompt: "黑须,深色制服" } },
    { type: "scene", name: "甲板", visual: { prompt: "夜晚甲板" } },
    { type: "item", name: "手稿", visual: { prompt: "泛黄的手稿" } },
  ],
  storylines: [
    {
      id: "main",
      title: "主线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_deck", kind: "shot", shot: "deck" },
          { id: "n_with", kind: "ending", shot: "with" },
          { id: "n_away", kind: "ending", shot: "away" },
        ],
        edges: [
          { from: "n_start", to: "n_deck" },
          { from: "n_deck", to: "n_with", guard: { var: "trust", op: "gte", value: 1 } },
          { from: "n_deck", to: "n_away" },
        ],
      },
    },
  ],
  shots: [
    {
      id: "deck",
      title: "甲板夜谈",
      beats: [{ id: "b1", description: "@尼摩 站在 @甲板 上", dialogue: [{ id: "line_t1", speaker: "尼摩", text: "你愿意留下吗?" }] }],
      choices: [
        {
          anchorBeat: "b1",
          narration: "尼摩在等你的回答",
          options: [
            { label: "留下", effects: [{ key: "trust", op: "add", value: 1 }] },
            { label: "沉默", effects: [] },
          ],
        },
      ],
    },
    { id: "with", title: "同行", summary: "你留在了船上", beats: [{ description: "和 @尼摩 一起下潜" }] },
    { id: "away", title: "离开", beats: [{ description: "独自上岸" }] },
  ],
});

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const register = async (role: "admin" | "creator" | null) => {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: `draft_${role ?? "user"}_${randomUUID().slice(0, 8)}`, password: "password123" } });
    if (role) await app.get(UsersRepository).grantRole(r.json().user.id, role);
    return { authorization: `Bearer ${r.json().accessToken}` };
  };
  admin = await register("admin");
  creator = await register("creator");
  other = await register("creator");
  plain = await register(null);
  await app.get(CasbinService).reload();

  const imported = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script: script() } });
  expect(imported.statusCode, JSON.stringify(imported.json())).toBe(201);
  projectId = imported.json().id;
  const codex = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers: creator });
  nemo = (codex.json().entities as Array<{ slug: string; name: string }>).find((e) => e.name === "尼摩")!.slug;

  const provider = await app.inject({ method: "POST", url: "/api/admin/llm/providers", headers: admin, payload: { name: randomUUID(), type: "mock", baseUrl: "https://mock.local", apiKey: "mock-only" } });
  const model = await app.inject({ method: "POST", url: "/api/admin/llm/models", headers: admin, payload: { providerId: provider.json().id, model: "mock-chat", modality: "chat" } });
  await app.inject({ method: "PATCH", url: `/api/admin/llm/models/${model.json().id}/pricing`, headers: admin, payload: { pricePromptMilli: 1, priceCompletionMilli: 1 } });
  for (const skill of SKILL_KEYS) {
    const r = await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers: admin, payload: { skill, modelId: model.json().id } });
    expect(r.statusCode).toBeLessThan(300);
  }

  vi.spyOn(LlmService.prototype as unknown as { instantiate: () => unknown }, "instantiate").mockImplementation(
    () => new MockProvider({ reply: (req) => ((lastUser = userOf(req)), reply(lastUser)) }),
  );
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await db.$client.end();
});

const post = (path: string, headers: Record<string, string>, payload: Record<string, unknown> = {}, id = projectId) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${id}/ai/${path}`, headers, payload });

describe("AI 起草图鉴资料", () => {
  it("设定、出场片段与表单里没保存的文字进提示词;超长截断;不写库", async () => {
    reply = () => JSON.stringify({ title: "鹦鹉螺号的船长", intro: "他".repeat(50), bio: "一位沉默的船长。" });
    const r = await post("codex-entry", creator, { slug: nemo, current: { title: "旧头衔" } });
    expect(r.statusCode).toBe(200);
    const body = CodexEntryDraftSchema.parse(r.json());
    expect(body).toEqual({ title: "鹦鹉螺号的船长", intro: "他".repeat(40), bio: "一位沉默的船长。", snippets: 2 });
    expect(lastUser).toContain("条目:尼摩(人物)");
    expect(lastUser).toContain("鹦鹉螺号船长,沉默寡言");
    expect(lastUser).toContain("「甲板夜谈」尼摩 站在 甲板 上 尼摩:你愿意留下吗?");
    expect(lastUser).toContain("头衔:旧头衔");
    const codex = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers: creator });
    expect((codex.json().entities as Array<{ slug: string; player: unknown }>).find((e) => e.slug === nemo)!.player ?? null).toBeNull();
  });

  it("结构化设定字段:只收本类型的键,空项去掉、超长截断、其他键保留;写进起草提示词", async () => {
    const before = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers: creator });
    const card = (before.json().entities as Array<{ slug: string; revision: number }>).find((e) => e.slug === nemo)!;
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/creator/projects/${projectId}/codex/${nemo}`,
      headers: creator,
      payload: { baseRevision: card.revision, text: { identity: " 船长 ", age: "", personality: "冷".repeat(130), location: "不是人物的键" } },
    });
    expect(patch.statusCode, JSON.stringify(patch.json())).toBe(200);
    expect(patch.json().text).toEqual({ identity: "船长", personality: "冷".repeat(120) });
    reply = () => JSON.stringify({ title: "船长", intro: "沉默的人", bio: "一位沉默的船长。" });
    const r = await post("codex-entry", creator, { slug: nemo });
    expect(r.statusCode).toBe(200);
    expect(lastUser).toContain("身份:船长;性格:冷");
    const cleared = await app.inject({
      method: "PATCH",
      url: `/api/creator/projects/${projectId}/codex/${nemo}`,
      headers: creator,
      payload: { baseRevision: patch.json().revision, text: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().text).toBeUndefined();
  });

  it("条目不存在或作品不属于你 404;普通用户 403;输入越界 400", async () => {
    expect((await post("codex-entry", creator, { slug: "ent_nope" })).statusCode).toBe(404);
    expect((await post("codex-entry", other, { slug: nemo })).statusCode).toBe(404);
    expect((await post("codex-entry", plain, { slug: nemo })).statusCode).toBe(403);
    expect((await post("codex-entry", creator, { slug: nemo, current: { intro: "长".repeat(41) } })).statusCode).toBe(400);
  });

  it("模型输出无法解析时 502;只有头衔、没有正文也算没给出", async () => {
    reply = () => "抱歉,我只能给出文字描述";
    const bad = await post("codex-entry", creator, { slug: nemo });
    expect(bad.statusCode).toBe(502);
    expect(bad.json().message).toMatch(/起草失败/);
    reply = () => JSON.stringify({ title: "船长", intro: " ", bio: "" });
    expect((await post("codex-entry", creator, { slug: nemo })).statusCode).toBe(502);
  });
});

describe("AI 起草图鉴名称", () => {
  it("各分类的条目进提示词;至多三套,每项截到 8 字,空套丢掉", async () => {
    reply = () =>
      JSON.stringify({
        sets: [
          { title: "海图志", character: "船上人", item: "随身物", scene: "航迹", custom: "海语" },
          { title: "一二三四五六七八九十", character: " " },
          {},
          { title: "深海录" },
          { title: "第四套" },
        ],
      });
    const r = await post("codex-labels", creator, { feeling: "冷峻" });
    expect(r.statusCode).toBe(200);
    const body = CodexLabelsDraftSchema.parse(r.json());
    expect(body.sets).toEqual([
      { title: "海图志", character: "船上人", item: "随身物", scene: "航迹", custom: "海语" },
      { title: "一二三四五六七八" },
      { title: "深海录" },
    ]);
    expect(lastUser).toContain("- 人物(1):尼摩");
    expect(lastUser).toContain("- 词条:(暂无)");
    expect(lastUser).toContain("冷峻");
  });
});

describe("AI 起草结局提示", () => {
  it("路径分析的候选进提示词;推荐的分镜在候选里才收,基调按枚举收", async () => {
    reply = () => JSON.stringify({ hint: "若当时沉默,或许会独自看见岸上的灯火", hintShot: "deck", tone: "good" });
    const r = await post("ending-hint", creator, { shot: "with", storyline: "main" });
    expect(r.statusCode).toBe(200);
    expect(EndingHintDraftSchema.parse(r.json())).toEqual({ hint: "若当时沉默,或许会独自看见岸上的灯火", hintShot: "deck", tone: "good", candidates: 1 });
    expect(lastUser).toContain("标题:同行\n简介:你留在了船上");
    expect(lastUser).toContain("deck|甲板夜谈|走到本结局时选「留下」;走到其他结局时选「沉默」(→《离开》)");
    expect(lastUser).toContain("- 离开");

    reply = () => JSON.stringify({ hint: "换".repeat(70), hintShot: "away", tone: "great" });
    const loose = EndingHintDraftSchema.parse((await post("ending-hint", creator, { shot: "with" })).json());
    expect(loose).toEqual({ hint: "换".repeat(60), hintShot: null, tone: null, candidates: 1 });
  });

  it("不是结局的分镜 400;剧情流里没有这个结局也 400", async () => {
    expect((await post("ending-hint", creator, { shot: "deck" })).statusCode).toBe(400);
    expect((await post("ending-hint", creator, { shot: "with", storyline: "side" })).statusCode).toBe(400);
  });
});

describe("AI 起草回响(C7)", () => {
  it("说话人清单与走到这里的选法进提示词;只收清单里的人物(写名字也认),每人一条,去掉 @ 后截到 120 字", async () => {
    reply = () =>
      JSON.stringify({
        echoes: [
          { speaker: nemo, text: `你留下来了。@甲板 上的风,${"浪".repeat(130)}` },
          { speaker: "尼摩", text: "同一个人的第二句" },
          { speaker: "ghost", text: "不在清单里" },
        ],
      });
    const r = await post("echoes", creator, { shot: "with", storyline: "main" });
    expect(r.statusCode, r.body).toBe(200);
    const draft = EchoesDraftSchema.parse(r.json());
    expect(draft.echoes).toHaveLength(1);
    expect(draft.echoes[0]!.speaker).toBe(nemo);
    expect(draft.echoes[0]!.text).toBe(`你留下来了。甲板 上的风,${"浪".repeat(130)}`.slice(0, 120));
    expect(lastUser).toContain(`${nemo}|尼摩|设定:鹦鹉螺号船长,沉默寡言|片段:`);
    expect(lastUser).toContain("「甲板夜谈」选了「留下」");
    expect(lastUser).toContain("标题:同行");
  });

  it("不是结局的分镜 400;模型给的说话人都不在清单里 502", async () => {
    expect((await post("echoes", creator, { shot: "deck" })).statusCode).toBe(400);
    reply = () => JSON.stringify({ echoes: [{ speaker: "ghost", text: "……" }] });
    expect((await post("echoes", creator, { shot: "with" })).statusCode).toBe(502);
  });
});

describe("AI 起草章节结算(ADR-064 E3)", () => {
  it("本章各幕、变量与说话人进提示词;说话人不在候选、条件形状不对或引用没声明的变量的整条丢掉;截断", async () => {
    const patch = async (url: string, payload: Record<string, unknown>) =>
      app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}${url}`, headers: creator, payload }));
    expect((await patch("", { chapters: [{ id: "ch_ship", title: "登船", epigraph: "海怪原来是一艘船" }, { id: "ch_empty", title: "空章" }] })).statusCode).toBe(200);
    expect((await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/deck`, headers: creator, payload: { chapter: "ch_ship" } })).statusCode).toBe(200);

    reply = () =>
      JSON.stringify({
        event: `登上了鹦鹉螺号@甲板${"浪".repeat(70)}`,
        quotes: [
          { speaker: nemo, text: "你留下来,是对的。", condition: { var: "trust", op: "gte", value: 1 } },
          { speaker: "尼摩", text: "海会替你记住今晚。" },
          { speaker: nemo, text: "没声明的变量", condition: { var: "courage", op: "gte", value: 1 } },
          { speaker: nemo, text: "类型不对", condition: { var: "trust", op: "eq", value: "高" } },
          { speaker: nemo, text: "形状不对", condition: { trust: 1 } },
          { speaker: "ghost", text: "不在清单里" },
          { speaker: nemo, text: "条件写成 null 当没写", condition: null },
        ],
      });
    const r = await post("recap", creator, { chapter: "ch_ship" });
    expect(r.statusCode, r.body).toBe(200);
    const draft = RecapDraftSchema.parse(r.json());
    expect(draft.event).toBe(`登上了鹦鹉螺号甲板${"浪".repeat(70)}`.slice(0, 60));
    expect(draft.quotes).toEqual([
      { speaker: nemo, text: "你留下来,是对的。", condition: { var: "trust", op: "gte", value: 1 } },
      { speaker: nemo, text: "海会替你记住今晚。" },
      { speaker: nemo, text: "条件写成 null 当没写" },
    ]);
    expect(draft).toMatchObject({ scenes: 1, dropped: 4 });
    expect(lastUser).toContain("本章:第 1 章「登船」\n题记:海怪原来是一艘船");
    expect(lastUser).toContain("甲板夜谈|内容:尼摩 站在 甲板 上 尼摩:你愿意留下吗?|选项:「留下」(trust+1) / 「沉默」");
    expect(lastUser).toContain("trust|-|number|0|-3~3|-|本章改过");
    expect(lastUser).toContain(`${nemo}|尼摩|设定:鹦鹉螺号船长,沉默寡言|片段:`);
  });

  it("章节不存在 404;这一章还没有分镜 400;评语全不合格 502", async () => {
    expect((await post("recap", creator, { chapter: "ch_none" })).statusCode).toBe(404);
    expect((await post("recap", creator, { chapter: "ch_empty" })).statusCode).toBe(400);
    reply = () => JSON.stringify({ event: "完成", quotes: [{ speaker: "ghost", text: "……" }] });
    expect((await post("recap", creator, { chapter: "ch_ship" })).statusCode).toBe(502);
  });
});

describe("计量与未开放", () => {
  it("每次起草都记用量(带 skill)", async () => {
    const usage = await db.select().from(cLlmUsage).where(inArray(cLlmUsage.skill, SKILL_KEYS));
    expect(new Set(usage.map((u) => u.skill))).toEqual(new Set(SKILL_KEYS));
  });

  it("未配置模型路由时 503", async () => {
    await db.delete(cLlmRoutes).where(eq(cLlmRoutes.skill, "work.codexLabels"));
    const r = await post("codex-labels", creator);
    expect(r.statusCode).toBe(503);
    expect(r.json().message).toMatch(/暂未开放/);
  });
});
