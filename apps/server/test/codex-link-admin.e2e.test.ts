/**
 * 接入我的 Codex(ADR-092)第五期:后台的「创作者本机」渠道(概况、设置、不能改不能删)、内置两个模型的价格锁定、
 * 连接器自动更新用的安装包摘要、Codex 全局说明(AGENTS.md)的提示。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAiChannels, cAiPlanFeatures, cCodexLinkJobs } from "@actiwave/db";
import {
  AiChannelInfoSchema, CodexLinkConnectSchema, CodexLinkHeartbeatResultSchema, CodexLinkRedeemResultSchema, CodexLinkStatusSchema, PlanDetailSchema,
  type AiChannelInfo, type PlanDetail,
} from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { joinPlan, planId } from "./credit-fixtures";
import { createChannel } from "./ai-fixtures";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { CodexLinkService } from "../src/modules/codex-link/codex-link.service";
import { LINK_VERSION } from "../src/modules/codex-link/version";
import { env } from "../src/config";

const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let admin: Record<string, string>;
type Person = { id: string; headers: Record<string, string> };
let creator: Person;
let betaPlan: string;
let savedFeatures: string[] = [];
let localChannel: { id: string; options: unknown; name: string };
let deviceToken: string;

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
const MODELS = [{ id: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", efforts: ["low", "medium"], defaultEffort: "low", isDefault: true }];
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const heartbeat = async (payload: Record<string, unknown> = {}) => {
  const res = await app.inject({ method: "POST", url: "/api/codex-link/heartbeat", headers: bearer(deviceToken), payload: { running: [], ...payload } });
  expect(res.statusCode, res.body).toBe(200);
  return CodexLinkHeartbeatResultSchema.parse(res.json());
};
const channels = async () => {
  const res = await app.inject({ method: "GET", url: "/api/admin/ai/channels", headers: admin });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json().items as unknown[]).map((c) => AiChannelInfoSchema.parse(c));
};
const localInfo = async (): Promise<AiChannelInfo> => (await channels()).find((c) => c.protocol === "creator-local")!;
const patchChannel = (id: string, payload: Record<string, unknown>) => app.inject({ method: "PATCH", url: `/api/admin/ai/channels/${id}`, headers: admin, payload });

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("codex_p5_admin"), password: "password123" } });
  admin = { authorization: `Bearer ${r.json().accessToken}` };
  await app.get(UsersRepository).grantRole(r.json().user.id, "admin");
  await app.get(CasbinService).reload();
  betaPlan = await planId(db, "内测创作者");
  savedFeatures = (await db.select().from(cAiPlanFeatures).where(eq(cAiPlanFeatures.planId, betaPlan))).map((f) => f.feature);
  await setFeatures(betaPlan, ["codex.local"]);
  creator = await register("codex_p5");
  await joinPlan(db, creator.id, "内测创作者");
  const [row] = await db.select().from(cAiChannels).where(eq(cAiChannels.protocol, "creator-local"));
  localChannel = { id: row!.id, options: row!.options, name: row!.name };
  const connect = CodexLinkConnectSchema.parse((await app.inject({ method: "POST", url: "/api/creator/codex-link/connect", headers: { ...creator.headers, host: "studio.test" } })).json());
  const token = /--token (cxt_\S+)/.exec(connect.command)![1]!;
  const redeemed = await app.inject({ method: "POST", url: "/api/codex-link/redeem", payload: {
    token, device: { name: "林夏的电脑", os: "darwin", arch: "arm64" }, codexVersion: "0.179.0", linkVersion: "0.1.0", planType: "plus", models: MODELS, agentsMdBytes: 2048,
  } });
  expect(redeemed.statusCode, redeemed.body).toBe(201);
  deviceToken = CodexLinkRedeemResultSchema.parse(redeemed.json()).deviceToken;
});
afterAll(async () => {
  await db.update(cAiChannels).set({ options: localChannel.options as Record<string, number>, name: localChannel.name, enabled: true }).where(eq(cAiChannels.id, localChannel.id));
  await setFeatures(betaPlan, savedFeatures);
  await truncateUsers();
  await app.close();
  await db.$client.end();
});

describe("后台渠道页:创作者本机", () => {
  it("列表里是内置渠道:在线台数、开放的套餐和人数、24 小时任务和失败原因(取消的不算)", async () => {
    const base = { userId: creator.id, kind: "text" as const, skill: "character.bio", payload: {}, deadlineAt: new Date() };
    const before = (await localInfo()).local!.day;
    await db.insert(cCodexLinkJobs).values([
      { ...base, status: "done", claimedAt: new Date(), finishedAt: new Date() },
      { ...base, status: "failed", errorCode: "quota", error: "usage limit", claimedAt: new Date(), finishedAt: new Date() },
      { ...base, status: "expired", errorCode: "timeout", finishedAt: new Date() },
      { ...base, status: "cancelled", errorCode: "cancelled", finishedAt: new Date() },
    ]);
    const c = await localInfo();
    expect(c).toMatchObject({ builtin: true, modelCount: 2, enabled: true });
    const local = c.local!;
    expect(local.devices.linked).toBeGreaterThanOrEqual(1);
    expect(local.devices.online).toBeGreaterThanOrEqual(1);
    expect(local.plans).toEqual(expect.arrayContaining([expect.objectContaining({ id: betaPlan, name: "内测创作者" })]));
    expect(local.plans.find((p) => p.id === betaPlan)!.users).toBeGreaterThanOrEqual(1);
    expect(local.day.jobs - before.jobs).toBe(3);
    expect(local.day.failed - before.failed).toBe(2);
    const labels = local.day.reasons.map((r) => r.label);
    expect(labels).toEqual(expect.arrayContaining(["ChatGPT 用量已达上限", "电脑没连上"]));
    expect(local.link).toEqual({ version: LINK_VERSION, minVersion: "0.1.0" });
    expect(local.options).toMatchObject({ textTimeoutSec: expect.any(Number), textLanes: expect.any(Number) });
    // 其他渠道没有这些
    expect((await channels()).filter((x) => x.protocol !== "creator-local").every((x) => !x.builtin && x.local === null)).toBe(true);
  });

  it("改设置:在范围内生效(连接器下一次心跳拿到),超出范围不收", async () => {
    expect((await patchChannel(localChannel.id, { options: { textLanes: 3, offlineWaitSec: 60 } })).statusCode).toBe(200);
    expect((await localInfo()).local!.options).toMatchObject({ textLanes: 3, offlineWaitSec: 60 });
    expect((await heartbeat()).settings.textLanes).toBe(3);
    expect((await patchChannel(localChannel.id, { options: { textLanes: 9 } })).statusCode).toBe(400);
    expect((await patchChannel(localChannel.id, { options: { nope: 1 } })).statusCode).toBe(400);
    expect((await localInfo()).local!.options.textLanes).toBe(3);
  });

  it("协议、地址、密钥、币种不能改;不能删;改名和停用可以;测试连通报电脑台数", async () => {
    for (const payload of [{ baseUrl: "https://example.com" }, { apiKey: "sk-nope" }, { currency: "USD" }, { protocol: "mock" }]) {
      const res = await patchChannel(localChannel.id, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().message).toContain("平台内置渠道");
    }
    const del = await app.inject({ method: "DELETE", url: `/api/admin/ai/channels/${localChannel.id}`, headers: admin });
    expect(del.statusCode).toBe(400);
    expect(del.json().message).toContain("不能删");
    expect((await patchChannel(localChannel.id, { name: "创作者本机(测试)" })).statusCode).toBe(200);
    const probe = await app.inject({ method: "POST", url: `/api/admin/ai/channels/${localChannel.id}/test`, headers: admin });
    expect(probe.json()).toMatchObject({ ok: true, kind: "probe" });
    expect(probe.json().message).toMatch(/已连接 \d+ 台电脑,在线 \d+ 台/);
    // 停用 = 暂停:电脑保持连接,创作者暂时用不了
    expect((await patchChannel(localChannel.id, { enabled: false })).statusCode).toBe(200);
    expect((await status(creator)).device).not.toBeNull();
    expect((await patchChannel(localChannel.id, { enabled: true })).statusCode).toBe(200);
    // 其他渠道没有可调的设置
    const mock = await createChannel(app, admin, { protocol: "mock" });
    expect((await patchChannel(mock, { options: { textLanes: 2 } })).statusCode).toBe(400);
  });

  it("内置的两个模型:价格固定为 0,不能删、不能复制,渠道上不能新增模型;开放范围可以改", async () => {
    const price = await app.inject({ method: "PATCH", url: "/api/admin/ai/models/codex-local-text", headers: admin, payload: { cost: [{ unit: "input_mtok", price: 1 }, { unit: "output_mtok", price: 1 }] } });
    expect(price.statusCode).toBe(400);
    expect(price.json().message).toContain("价格固定为 0");
    expect((await app.inject({ method: "PATCH", url: "/api/admin/ai/models/codex-local-image", headers: admin, payload: { discountPermille: 500 } })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: "/api/admin/ai/models/codex-local-text", headers: admin })).statusCode).toBe(400);
    const mock = await createChannel(app, admin, { protocol: "mock" });
    expect((await app.inject({ method: "POST", url: "/api/admin/ai/models/codex-local-text/copy", headers: admin, payload: { channelId: mock, key: "codex-copy", name: "复制" } })).statusCode).toBe(400);
    const create = await app.inject({ method: "POST", url: "/api/admin/ai/models", headers: admin, payload: {
      key: "codex-extra", name: "多一个", modality: "chat", channelId: localChannel.id, upstream: "gpt-x", cost: [{ unit: "input_mtok", price: 0 }, { unit: "output_mtok", price: 0 }],
    } });
    expect(create.statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/api/admin/ai/models/codex-local-text", headers: admin, payload: { scope: "internal" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "PATCH", url: "/api/admin/ai/models/codex-local-text", headers: admin, payload: { scope: "creator", note: "用自己的 ChatGPT 额度" } })).statusCode).toBe(200);
  });
});

describe("连接器", () => {
  it("心跳带最新版安装包的摘要;平台上没有这个包时为 null(连接器就不更新)", async () => {
    const service = app.get(CodexLinkService) as unknown as { pkgSha: unknown };
    const saved = env.CODEX_LINK_PKG_DIR;
    const dir = mkdtempSync(join(tmpdir(), "codex-link-pkg-"));
    try {
      (env as { CODEX_LINK_PKG_DIR: string }).CODEX_LINK_PKG_DIR = dir;
      service.pkgSha = null;
      expect((await heartbeat()).settings).toMatchObject({ latestVersion: LINK_VERSION, latestSha256: null });
      const bytes = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3]);
      writeFileSync(join(dir, `codex-link-${LINK_VERSION}.tgz`), bytes);
      service.pkgSha = null;
      expect((await heartbeat()).settings.latestSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    } finally {
      (env as { CODEX_LINK_PKG_DIR: string }).CODEX_LINK_PKG_DIR = saved;
      service.pkgSha = null;
    }
  });

  it("Codex 全局说明(AGENTS.md):兑换和心跳报的大小显示在「自带模型」页;删掉后为 null", async () => {
    expect((await status(creator)).device?.agentsMdBytes).toBe(2048);
    await heartbeat({ agentsMdBytes: null });
    expect((await status(creator)).device?.agentsMdBytes).toBeNull();
    await heartbeat({ agentsMdBytes: 512 });
    expect((await status(creator)).device?.agentsMdBytes).toBe(512);
    await heartbeat({});
    expect((await status(creator)).device?.agentsMdBytes).toBe(512);
  });
});
