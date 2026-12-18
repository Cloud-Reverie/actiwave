/**
 * 测试用的渠道、模型、默认模型(ADR-082):走后台接口 /api/admin/ai/*,价格用旧测试习惯的毫元写,这里换成成本价目(微元)。
 */
import { randomUUID } from "node:crypto";
import type { PriceTable } from "@actiwave/db/price";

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

export async function setRoute(app: Inject, headers: Headers, skill: string, modelKey: string, extra: { maxTokens?: number; temperature?: number } = {}) {
  const r = await app.inject({ method: "PUT", url: "/api/admin/llm/routes", headers, payload: { skill, modelKey, ...extra } });
  if (r.statusCode !== 200) throw new Error(`设默认模型失败 ${skill} ${r.statusCode} ${r.body}`);
}
