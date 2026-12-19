/**
 * 结算对着真实渠道的样本测(ADR-078):scripts/check-video-channels.mjs 把渠道原样返回的查询结果存成样本
 * (packages/generation/fixtures/video-channels/*.json),这里把样本喂给线上同一份适配器解析出用量,
 * 再走线上同一份结算函数,核对三件事:用量解析得出来;按 token 计价的结算等于 用量 × 单价;
 * 受理时按时长和分辨率估的 token 不比实际少太多(预占不够会让额度被超用)。
 * 样本要等真实渠道跑过才有;没有样本时只跑下面那一条按文档响应形状写的用例。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GenerationContext } from "@actiwave/db";
import type { PriceTable } from "@actiwave/db/price";
import { estimateVideoTokens, generationActual } from "@actiwave/db/budget";
import { AICloudVideoGenerator } from "@actiwave/generation";

const FIXTURES = resolve(__dirname, "../../../../../packages/generation/fixtures/video-channels");

interface Fixture {
  case: string;
  provider: string;
  model: string;
  request: { durationSec: number; resolution: string };
  responses: Array<{ method: string; path: string; status: number; body: unknown }>;
}

const contextOf = (cost: PriceTable): GenerationContext => ({
  protocol: "aicloud", baseUrl: "", upstream: "m", modelKey: "m", channelId: "00000000-0000-0000-0000-000000000000", currency: "CNY", cost, costVersion: "v1",
});
// 单价只影响算术,不影响要核对的关系:Seedance 按百万 token(官方 7 折),H3 按秒;单价是毫元(价目表里 ×1000 成微元)
const SEEDANCE_PRICING = { "480p": 49000, "720p": 49000, "1080p": 53900 };
const H3_PRICING = { "768P": 500, "2K": 800 };
const micro = (rates: Record<string, number>) => Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, v * 1000]));

afterEach(() => vi.unstubAllGlobals());

/** 把样本里最后一条查询响应交给适配器解析,拿到线上会写进 appliedRequest.usage 的用量 */
async function usageFrom(f: Pick<Fixture, "model" | "responses">) {
  const last = [...f.responses].reverse().find((r) => r.method === "GET");
  if (!last) throw new Error("样本里没有查询响应");
  vi.stubGlobal("fetch", async () => ({ ok: last.status < 400, status: last.status, text: async () => JSON.stringify(last.body) }) as Response);
  const status = await new AICloudVideoGenerator({ apiKey: "fixture", baseUrl: "https://aicloud.invalid", model: f.model }).query("fixture-task");
  return status;
}

function settle(f: Pick<Fixture, "model" | "request">, usage: { completionTokens?: number } | undefined) {
  const seedance = /seedance/i.test(f.model);
  const input = { durationSec: f.request.durationSec, resolution: f.request.resolution,
    appliedRequest: { durationSec: f.request.durationSec, resolution: f.request.resolution, ...(usage ? { usage } : {}) } };
  const cost: PriceTable = seedance ? [{ unit: "video_mtok", tiers: micro(SEEDANCE_PRICING) }] : [{ unit: "second", tiers: micro(H3_PRICING) }];
  return generationActual(contextOf(cost), "video", input);
}

function checkFixture(f: Fixture, status: Awaited<ReturnType<typeof usageFrom>>) {
  expect(status.status, `${f.case}:样本里的任务没有成功,不能拿来测结算`).toBe("succeeded");
  if (/seedance/i.test(f.model)) {
    const tokens = status.usage?.completionTokens;
    expect(tokens, `${f.case}:Seedance 要回报 completion_tokens,结算靠它`).toBeGreaterThan(0);
    const rate = Object.entries(SEEDANCE_PRICING).find(([k]) => k.toLowerCase() === f.request.resolution.toLowerCase())![1];
    expect(settle(f, status.usage)).toBe(Math.ceil((tokens! * rate) / 1_000_000));
    // 预占按估算:估少超过一成说明公式和渠道对不上,要改估算或按秒计价
    expect(tokens!, `${f.case}:实际 token 比受理时的估算多一成以上`).toBeLessThanOrEqual(estimateVideoTokens(f.request.durationSec, f.request.resolution) * 1.1);
  } else {
    // 按秒计价的模型不依赖用量:实际提交的秒数 × 单价
    const rate = Object.entries(H3_PRICING).find(([k]) => k.toLowerCase() === f.request.resolution.toLowerCase())![1];
    expect(settle(f, status.usage)).toBe(rate * f.request.durationSec);
  }
}

describe("真实渠道样本的结算(ADR-078)", () => {
  it("按文档响应形状写的 Seedance 样本:用量解析、按 token 结算、估算不偏少", async () => {
    // 不是真实返回:形状照 AICloud 调用手册的查询响应写,数值取火山方舟算例(720p 5 秒 108000 token)
    const f: Fixture = { case: "doc-shape", provider: "aicloud", model: "doubao-seedance-2-5-260628", request: { durationSec: 5, resolution: "720p" },
      responses: [{ method: "GET", path: "/v3/bytedance-cn/metered/contents/generations/tasks/x", status: 200,
        body: { id: "x", status: "succeeded", content: { video_url: "/media/v.mp4" }, usage: { completion_tokens: 108000, total_tokens: 108000 } } }] };
    const status = await usageFrom(f);
    expect(status.usage).toEqual({ completionTokens: 108000, totalTokens: 108000 });
    checkFixture(f, status);
    expect(settle(f, status.usage)).toBe(5292);
  });

  const files = existsSync(FIXTURES) ? readdirSync(FIXTURES).filter((n) => n.endsWith(".json")) : [];
  const aicloud = files.map((n) => ({ name: n, f: JSON.parse(readFileSync(join(FIXTURES, n), "utf8")) as Fixture }))
    .filter(({ f }) => f.provider === "aicloud");
  it.skipIf(aicloud.length === 0).each(aicloud)("渠道样本 $name", async ({ f }) => {
    checkFixture(f, await usageFrom(f));
  });
});
