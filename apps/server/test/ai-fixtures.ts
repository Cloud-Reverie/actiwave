/**
 * 测试用的渠道、模型(ADR-082)、技能的模型顺序(ADR-083):走后台接口 /api/admin/ai/*,价格用旧测试习惯的毫元写,这里换成成本价目(微元)。
 */
import { randomUUID } from "node:crypto";
import type { PriceTable } from "@actiwave/db/price";
import { cAiSkillModels, cAiSkillSettings } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { asc, eq } from "drizzle-orm";

type Inject = { inject: (input: any) => Promise<any> };
type Headers = Record<string, string>;

const micro = (tiers: Record<string, number>) => Object.fromEntries(Object.entries(tiers).map(([k, v]) => [k, v * 1000]));

/** 成本价目:参数都是毫元(文本是每千 token 的毫元) */
export const cost = {
  chat: (inMilliPerK: number, outMilliPerK: number): PriceTable => [
    { unit: "input_mtok", price: inMilliPerK * 1_000_000 },
    { unit: "output_mtok", price: outMilliPerK * 1_000_000 },
  ],
  image: (milli: number): PriceTable => [{ unit: "image", price: milli * 1000 }],
  call: (milli: number): PriceTable => [{ unit: "call", price: milli * 1000 }],
  kchar: (milliPerK: number): PriceTable => [{ unit: "kchar", price: milliPerK * 1000 }],
  /** 每秒,按分辨率分档 */
  second: (tiers: Record<string, number>): PriceTable => [{ unit: "second", tiers: micro(tiers) }],
  /** 每秒不分档 */
  perSecond: (milli: number): PriceTable => [{ unit: "second", price: milli * 1000 }],
  /** 每百万视频 token,按分辨率分档 */
  videoMtok: (tiers: Record<string, number>): PriceTable => [{ unit: "video_mtok", tiers: micro(tiers) }],
  /** 每条,按时长分档(6s、10s) */
  clip: (tiers: Record<string, number>): PriceTable => [{ unit: "clip", tiers: micro(tiers) }],
};

/** 随机的模型标识 */
export const newModelKey = (prefix = "m") => `${prefix}-${randomUUID().slice(0, 8)}`;

export async function createChannel(
  app: Inject, headers: Headers,
  input: { protocol: string; name?: string; baseUrl?: string; apiKey?: string; currency?: "CNY" | "USD"; vendor?: string },
): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/api/admin/ai/channels", headers, payload: {
    name: input.name ?? randomUUID(), protocol: input.protocol, baseUrl: input.baseUrl ?? `https://${input.protocol}.invalid`,
    apiKey: input.apiKey ?? "not-a-real-key", ...(input.currency ? { currency: input.currency } : {}), ...(input.vendor ? { vendor: input.vendor } : {}),
  } });
  if (r.statusCode !== 201) throw new Error(`建渠道失败 ${r.statusCode} ${r.body}`);
  return r.json().id as string;
}

export async function createModel(
  app: Inject, headers: Headers,
  input: { channelId: string; upstream: string; modality: "chat" | "image" | "video" | "audio" | "embedding"; cost: PriceTable;
    scope?: "creator" | "internal" | "offline"; key?: string; name?: string; note?: string },
): Promise<string> {
  const key = input.key ?? newModelKey(input.modality);
  const r = await app.inject({ method: "POST", url: "/api/admin/ai/models", headers, payload: {
    key, name: input.name ?? input.upstream, modality: input.modality, channelId: input.channelId, upstream: input.upstream,
    cost: input.cost, scope: input.scope ?? "internal", ...(input.note ? { note: input.note } : {}),
  } });
  if (r.statusCode !== 201) throw new Error(`建模型失败 ${r.statusCode} ${r.body}`);
  return key;
}

/**
 * 设技能的模型顺序(ADR-083,走后台接口):第一个是默认模型;extra 是文本技能的参数(不给 = 用代码默认)。
 * 只能设代码技能清单里的技能;清单外的测试技能键用 writeSkillModels 直接写库。
 */
export async function setSkillModels(app: Inject, headers: Headers, skill: string, models: string | string[], extra: { maxTokens?: number; temperature?: number; creatorChoice?: boolean } = {}) {
  const list = typeof models === "string" ? [models] : models;
  const r = await app.inject({ method: "PATCH", url: `/api/admin/ai/skills/${encodeURIComponent(skill)}`, headers, payload: { models: list, defaultModel: list[0] ?? null, ...extra } });
  if (r.statusCode !== 200) throw new Error(`设技能模型失败 ${skill} ${r.statusCode} ${r.body}`);
}

/** 直接写库设技能的模型顺序(第一个是默认模型),整串替换;清单外的技能键也能写 */
export async function writeSkillModels(db: ActiwaveDb, skill: string, models: string[], settings: { creatorChoice?: boolean } = {}) {
  await db.transaction(async (tx) => {
    await tx.insert(cAiSkillSettings).values({ skill, defaultModel: models[0] ?? null, ...settings })
      .onConflictDoUpdate({ target: cAiSkillSettings.skill, set: { defaultModel: models[0] ?? null, ...settings, updatedAt: new Date() } });
    await tx.delete(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
    if (models.length) await tx.insert(cAiSkillModels).values(models.map((modelKey, position) => ({ skill, modelKey, position })));
  });
}

/** 存下技能当前的配置,返回还原函数(测试改了共享的技能配置,结束时放回去) */
export async function snapshotSkill(db: ActiwaveDb, skill: string): Promise<() => Promise<void>> {
  const [settings] = await db.select().from(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill));
  const models = await db.select().from(cAiSkillModels).where(eq(cAiSkillModels.skill, skill)).orderBy(asc(cAiSkillModels.position));
  return async () => {
    await db.transaction(async (tx) => {
      await tx.delete(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
      await tx.delete(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill));
      if (settings) await tx.insert(cAiSkillSettings).values(settings);
      if (models.length) await tx.insert(cAiSkillModels).values(models);
    });
  };
}

/** 清掉技能的配置(模型顺序和设置) */
export async function clearSkill(db: ActiwaveDb, skill: string) {
  await db.transaction(async (tx) => {
    await tx.delete(cAiSkillModels).where(eq(cAiSkillModels.skill, skill));
    await tx.delete(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill));
  });
}

/** 技能现在的默认模型(没配置为 null) */
export async function skillDefault(db: ActiwaveDb, skill: string): Promise<string | null> {
  const [row] = await db.select({ defaultModel: cAiSkillSettings.defaultModel }).from(cAiSkillSettings).where(eq(cAiSkillSettings.skill, skill));
  return row?.defaultModel ?? null;
}
