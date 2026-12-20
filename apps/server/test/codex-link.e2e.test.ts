/**
 * 接入我的 Codex(ADR-092)第一期:套餐功能权限、连接口令、电脑凭证、任务长轮询,
 * 以及真的连接器(packages/codex-link 的 Runner)对着假 Codex 跑完一个文字任务。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiPlanFeatures, cCodexLinkDevices, cCodexLinkJobs } from "@actiwave/db";
import { CodexLinkConnectSchema, CodexLinkRedeemResultSchema, CodexLinkStatusSchema, PlanDetailSchema, PlanPreviewSchema, type PlanDetail } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { joinPlan, planId } from "./credit-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { CodexLinkService } from "../src/modules/codex-link/codex-link.service";
import { env } from "../src/config";

const FAKE_CODEX = resolve(__dirname, "../../../packages/codex-link/test/fake-codex.mjs");
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let link: CodexLinkService;
let admin: Record<string, string>;
type Person = { id: string; headers: Record<string, string> };
let creator: Person, outsider: Person;
let betaPlan: string;
let savedFeatures: string[] = [];

async function register(prefix: string): Promise<Person> {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(prefix), password: "password123" } });
  const headers = { authorization: `Bearer ${r.json().accessToken}` };
  expect((await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers, payload: {} })).statusCode).toBe(201);
  return { id: r.json().user.id, headers };
}
const plan = async (id: string) => PlanDetailSchema.parse((await app.inject({ method: "GET", url: `/api/admin/ai/plans/${id}`, headers: admin })).json());
const inputOf = (p: PlanDetail, features: string[]) => ({
  name: p.name, note: p.note, discountPermille: p.discountPermille, features,
  pools: p.pools.map((x) => ({ poolTypeId: x.poolTypeId, pointsMpt: x.pointsMpt, period: x.period, discountPermille: x.discountPermille })),
});
async function setFeatures(id: string, features: string[]) {
  const res = await app.inject({ method: "PUT", url: `/api/admin/ai/plans/${id}`, headers: admin, payload: { ...inputOf(await plan(id), features), reason: "测试:功能权限" } });
  expect(res.statusCode, res.body).toBe(200);
}
const status = async (p: Person) => CodexLinkStatusSchema.parse((await app.inject({ method: "GET", url: "/api/creator/codex-link/status", headers: p.headers })).json());
async function connect(p: Person): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: { ...p.headers, host: "studio.test" } });
  expect(res.statusCode, res.body).toBe(201);
  const body = CodexLinkConnectSchema.parse(res.json());
  return /--token (cxt_\S+)/.exec(body.command)![1]!;
}
const MODELS = [{ id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", efforts: ["low", "medium"], defaultEffort: "low", isDefault: true }];
async function redeem(token: string, linkVersion = "0.1.0") {
  return app.inject({ method: "POST", url: "/api/codex-link/redeem", payload: { token, device: { name: "测试电脑", os: "darwin", arch: "arm64" }, codexVersion: "0.0.0-fake", linkVersion, planType: "plus", models: MODELS } });
}
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  link = app.get(CodexLinkService);
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("codex_admin"), password: "password123" } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, "admin");
  await app.get(CasbinService).reload();
  betaPlan = await planId(db, "内测创作者");
  savedFeatures = (await db.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, betaPlan))).map((f) => f.feature);
  creator = await register("codex_creator");
  outsider = await register("codex_outsider");
  await joinPlan(db, creator.id, "内测创作者");
  await joinPlan(db, outsider.id, "免费");
});
afterAll(async () => {
  await setFeatures(betaPlan, savedFeatures);
  await truncateUsers();
  // 连接器的 fetch 会留着空闲的长连接,关应用前先断掉
  app.getHttpServer().closeAllConnections?.();
  await app.close();
});

describe("套餐功能权限", () => {
  it("新套餐、老套餐默认都不开;清单来自代码", async () => {
    const p = await plan(betaPlan);
    expect(p.features).toEqual([]);
    expect(p.featureCatalog.map((f) => f.key)).toEqual(["codex.local"]);
    expect((await status(creator)).allowed).toBe(false);
    const res = await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: creator.headers });
    expect(res.statusCode).toBe(403);
  });

  it("打开:预览说开启,保存后套餐里的人能连,记一条改动", async () => {
    const preview = PlanPreviewSchema.parse((await app.inject({ method: "POST", url: `/api/admin/ai/plans/${betaPlan}/preview`, headers: admin, payload: inputOf(await plan(betaPlan), ["codex.local"]) })).json());
    expect(preview.features).toEqual([expect.objectContaining({ key: "codex.local", change: "on", connected: 0 })]);
    await setFeatures(betaPlan, ["codex.local"]);
    const p = await plan(betaPlan);
    expect(p.features).toEqual(["codex.local"]);
    expect(p.changes[0]?.summary).toContain("开启功能「自带模型 · 我电脑上的 Codex」");
    expect((await status(creator)).allowed).toBe(true);
    expect((await status(outsider)).allowed).toBe(false);
  });

  it("不认识的功能不能存", async () => {
    const res = await app.inject({ method: "PUT", url: `/api/admin/ai/plans/${betaPlan}`, headers: admin, payload: { ...inputOf(await plan(betaPlan), ["nope"]), reason: "测试:乱填" } });
    expect(res.statusCode).toBe(400);
  });
});

describe("连接口令和电脑", () => {
  it("那段话里有安装命令和一次性口令;口令只能用一次,用过或过期都换不到凭证", async () => {
    const res = await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: { ...creator.headers, host: "studio.test" } });
    const body = CodexLinkConnectSchema.parse(res.json());
    expect(body.command).toMatch(/^npx -y --package=http:\/\/studio\.test\/api\/codex-link\/pkg\/codex-link-\d+\.\d+\.\d+\.tgz codex-link install --server http:\/\/studio\.test --token cxt_/);
    expect(body.paragraph).toContain(body.command);
    expect(body.paragraph).toContain("10 分钟内有效");
    // 连接器会读的东西和自动更新都要事先说明(创作者的 Codex 会拿安装包核对)
    expect(body.paragraph).toContain("AGENTS.md 的大小");
    expect(body.paragraph).toContain("自动更新");
    const token = /--token (cxt_\S+)/.exec(body.command)![1]!;
    expect((await redeem("cxt_not-a-real-token-at-all")).statusCode).toBe(400);
    const first = await redeem(token);
    expect(first.statusCode, first.body).toBe(201);
    const again = await redeem(token);
    expect(again.statusCode).toBe(400);
    expect(again.json().message).toContain("已经用过");
    const s = await status(creator);
    expect(s.device).toMatchObject({ name: "测试电脑", online: true, planType: "plus", outdated: false, models: MODELS });
    expect(s.prefs).toMatchObject({ createOn: true, assistantOn: true });
  });

  it("再连一台:旧电脑的凭证作废(410),新口令让旧口令失效", async () => {
    const oldToken = CodexLinkRedeemResultSchema.parse((await redeem(await connect(creator))).json()).deviceToken;
    const unused = await connect(creator);
    const latest = await connect(creator);
    expect((await redeem(unused)).statusCode).toBe(400);
    const fresh = CodexLinkRedeemResultSchema.parse((await redeem(latest)).json());
    const gone = await app.inject({ method: "POST", url: "/api/codex-link/heartbeat", headers: bearer(oldToken), payload: { running: [] } });
    expect(gone.statusCode).toBe(410);
    expect(gone.json()).toMatchObject({ code: "revoked", reason: "replaced" });
    const ok = await app.inject({ method: "POST", url: "/api/codex-link/heartbeat", headers: bearer(fresh.deviceToken), payload: { running: [] } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await db.select().from(cCodexLinkDevices).where(and(eq(cCodexLinkDevices.userId, creator.id), isNull(cCodexLinkDevices.revokedAt)))).toHaveLength(1);
  });

  it("第一版只收 macOS:别的系统换不到凭证,口令还能再用", async () => {
    const token = await connect(creator);
    const res = await app.inject({ method: "POST", url: "/api/codex-link/redeem", payload: { token, device: { name: "办公室电脑", os: "win32", arch: "x64" }, codexVersion: "0.0.0-fake", linkVersion: "0.1.0", planType: "plus", models: MODELS } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("只支持 macOS");
    expect((await redeem(token)).statusCode).toBe(201);
  });

  it("没有凭证或凭证不对:401", async () => {
    expect((await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", payload: { free: { text: 1, image: 0, step: 0 } } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer("cxl_nope"), payload: { free: { text: 1, image: 0, step: 0 } } })).statusCode).toBe(401);
  });

  it("连接器版本太旧:领不到任务(426)", async () => {
    const old = CodexLinkRedeemResultSchema.parse((await redeem(await connect(creator), "0.0.1")).json());
    const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(old.deviceToken), payload: { free: { text: 1, image: 0, step: 0 } } });
    expect(res.statusCode).toBe(426);
    expect((await status(creator)).device?.outdated).toBe(true);
  });

  it("设置:改一项,其余保持默认", async () => {
    const res = await app.inject({ method: "PUT", url: "/api/creator/codex-link/prefs", headers: creator.headers, payload: { assistantOn: false, createModel: "gpt-6.2-sol", createEffort: "medium" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ createOn: true, createModel: "gpt-6.2-sol", createEffort: "medium", assistantOn: false, assistantModel: null, assistantEffort: null });
    expect((await app.inject({ method: "PUT", url: "/api/creator/codex-link/prefs", headers: creator.headers, payload: {} })).statusCode).toBe(400);
  });
});

describe("任务", () => {
  let deviceToken: string;
  beforeAll(async () => {
    deviceToken = CodexLinkRedeemResultSchema.parse((await redeem(await connect(creator))).json()).deviceToken;
  });
  const next = () => app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 1, image: 0, step: 0 } } });
  const payload = { instructions: "你是生成器", input: "雾夜码头", outputSchema: null };

  it("排队 → 长轮询领走 → 交结果 → 等的一方拿到", async () => {
    const id = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", payload, model: "gpt-6.2-sol", effort: "low" });
    const claimed = await next();
    expect(claimed.statusCode, claimed.body).toBe(200);
    expect(claimed.json().job).toMatchObject({ id, kind: "text", model: "gpt-6.2-sol", effort: "low", payload });
    const waiting = link.wait(id);
    const res = await app.inject({ method: "POST", url: `/api/codex-link/jobs/${id}/result`, headers: bearer(deviceToken),
      payload: { ok: true, text: "好的", model: "gpt-6.2-sol", effort: "low", usage: null, ms: 12 } });
    expect(res.statusCode, res.body).toBe(200);
    const done = await waiting;
    expect(done).toMatchObject({ status: "done", result: { text: "好的" } });
    // 结束了的任务再交结果:409
    expect((await app.inject({ method: "POST", url: `/api/codex-link/jobs/${id}/result`, headers: bearer(deviceToken), payload: { ok: false, code: "codex", message: "x" } })).statusCode).toBe(409);
  });

  it("长轮询挂着时来了任务:马上醒", async () => {
    const polling = next();
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    const id = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", payload });
    const res = await polling;
    expect(res.json().job?.id).toBe(id);
    expect(Date.now() - t0).toBeLessThan(3_000);
    await link.cancel(id, "测试结束");
  });

  it("取消的任务:心跳告诉连接器停掉;租约过了没续的算电脑断开", async () => {
    const a = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", payload });
    expect((await next()).json().job.id).toBe(a);
    await link.cancel(a, "不要了");
    const hb = await app.inject({ method: "POST", url: "/api/codex-link/heartbeat", headers: bearer(deviceToken), payload: { running: [a] } });
    expect(hb.json().cancel).toEqual([a]);
    const b = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", payload });
    expect((await next()).json().job.id).toBe(b);
    await db.update(cCodexLinkJobs).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(cCodexLinkJobs.id, b));
    await link.sweep();
    expect(await link.wait(b)).toMatchObject({ status: "failed", errorCode: "offline" });
  });

  it("过了期限没人领:过期", async () => {
    const id = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", payload });
    await db.update(cCodexLinkJobs).set({ deadlineAt: new Date(Date.now() - 1000) }).where(eq(cCodexLinkJobs.id, id));
    expect(await link.wait(id)).toMatchObject({ status: "expired", errorCode: "timeout" });
  });

  it("出图任务这一版不领(连接器报 image 0 个空位)", async () => {
    const id = await link.enqueue({ userId: creator.id, kind: "image", skill: "test.skill", payload });
    const res = await app.inject({ method: "POST", url: "/api/codex-link/jobs/next", headers: bearer(deviceToken), payload: { free: { text: 0, image: 0, step: 0 } } });
    expect(res.json().job).toBeNull();
    await link.cancel(id, "测试结束");
  });
});

describe("真的连接器 × 假 Codex", () => {
  it("连上 → 跑完一个文字任务 → 套餐关掉功能 → 连接器收到作废,自己停下", async () => {
    await app.listen(0, "127.0.0.1");
    const server = (await app.getUrl()).replace("[::1]", "127.0.0.1");
    process.env.CODEX_LINK_HOME = mkdtempSync(join(tmpdir(), "codex-link-home-"));
    const { Runner } = await import("../../../packages/codex-link/lib/runner.js");
    const { CONFIG } = await import("../../../packages/codex-link/lib/paths.js");
    const { existsSync } = await import("node:fs");
    const redeemed = CodexLinkRedeemResultSchema.parse((await redeem(await connect(creator))).json());
    writeFileSync(CONFIG, JSON.stringify({ server, deviceToken: redeemed.deviceToken, codexPath: FAKE_CODEX }));
    const runner = new Runner({ config: { server, deviceToken: redeemed.deviceToken, codexPath: FAKE_CODEX, deviceName: "测试电脑" }, version: "0.1.0" });
    const running = runner.run();

    const id = await link.enqueue({ userId: creator.id, kind: "text", skill: "test.skill", model: "gpt-6.2-sol", effort: "medium",
      payload: { instructions: "你是生成器", input: "雾夜码头", outputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] } } });
    const done = await link.wait(id);
    expect(done.status, done.error ?? "").toBe("done");
    expect(JSON.parse((done.result as { text: string }).text)).toEqual({ prompt: "fake prompt: 雾夜码头" });
    expect(done.result).toMatchObject({ model: "gpt-6.2-sol", effort: "medium", usage: { inputTokens: 20, outputTokens: 10 } });
    // 连接器报上来的模型(假 Codex 的,隐藏的不报)
    await runner.heartbeat(true);
    expect((await status(creator)).device?.models.map((m) => m.id)).toEqual(["gpt-6.3-astra", "gpt-6.2-sol"]);

    const preview = PlanPreviewSchema.parse((await app.inject({ method: "POST", url: `/api/admin/ai/plans/${betaPlan}/preview`, headers: admin, payload: inputOf(await plan(betaPlan), []) })).json());
    expect(preview.features).toEqual([expect.objectContaining({ key: "codex.local", change: "off", connected: 1 })]);
    const queued = await link.enqueue({ userId: creator.id, kind: "image", skill: "test.skill", payload: { instructions: "", input: "", outputSchema: null } });
    await setFeatures(betaPlan, []);
    expect(await link.wait(queued)).toMatchObject({ status: "cancelled" });
    expect((await status(creator)).device).toBeNull();
    expect((await plan(betaPlan)).changes[0]?.summary).toContain("关闭功能「自带模型 · 我电脑上的 Codex」（断开 1 台电脑）");
    await runner.heartbeat().catch((e: Error) => runner.handleGone(e));
    await Promise.race([running, new Promise((r) => setTimeout(r, 10_000))]);
    expect(runner.stopping.signal.aborted).toBe(true);
    expect(existsSync(CONFIG)).toBe(false);
  }, 30_000);
});

describe("安装包", () => {
  it("只给 codex-link-<版本>.tgz;没有就 404", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codex-link-pkg-"));
    writeFileSync(join(dir, "codex-link-0.1.0.tgz"), Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
    const saved = env.CODEX_LINK_PKG_DIR;
    (env as { CODEX_LINK_PKG_DIR: string }).CODEX_LINK_PKG_DIR = dir;
    try {
      const ok = await app.inject({ method: "GET", url: "/api/codex-link/pkg/codex-link-0.1.0.tgz" });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["content-type"]).toBe("application/gzip");
      expect((await app.inject({ method: "GET", url: "/api/codex-link/pkg/codex-link-9.9.9.tgz" })).statusCode).toBe(404);
      expect((await app.inject({ method: "GET", url: "/api/codex-link/pkg/..%2Fsecret.tgz" })).statusCode).toBe(404);
    } finally {
      (env as { CODEX_LINK_PKG_DIR: string }).CODEX_LINK_PKG_DIR = saved;
    }
  });
});
