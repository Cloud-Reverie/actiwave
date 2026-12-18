/**
 * 页面上的本拍生成设置(@actiwave/canvas-model 的 gen-settings.ts)提前算给人看的时长和估价,
 * 必须和服务端受理时的取整(@actiwave/generation)、预占点数(@actiwave/db/budget 的 quotePoints,ADR-085)一样。
 */
import { describe, expect, it } from "vitest";
import { estimateVideoPoints, snapDurationSec } from "@actiwave/canvas-model";
import type { GenerationContext } from "@actiwave/db";
import { saleFromCost, type PriceTable } from "@actiwave/db/price";
import { quotePoints } from "@actiwave/db/budget";
import { snapVideoDuration, videoCapabilitiesOf } from "@actiwave/generation";

const MODELS: Array<[string, string]> = [
  ["aicloud", "doubao-seedance-2-5-260628"],
  ["aicloud", "MiniMax-H3"],
  ["minimax", "MiniMax-Hailuo-2.3"],
  ["minimax", "S2V-01"],
];
const SECONDS = [0.4, 1, 2, 3.5, 4, 5.5, 6, 7.9, 8, 9.5, 10, 12, 15, 16, 29.6, 31, 60];

describe("页面的生成设置和服务端同一套算法", () => {
  it("时长取整", () => {
    for (const [type, model] of MODELS) {
      const caps = videoCapabilitiesOf(type, model);
      expect(caps, `${type}/${model}`).not.toBeNull();
      for (const sec of SECONDS) expect(snapDurationSec(sec, caps!), `${model} ${sec}s`).toBe(snapVideoDuration(sec, caps!));
    }
  });

  it("估价 = 受理时预占的点数(标价和乘了模型折扣的)", () => {
    const tables: PriceTable[] = [
      [{ unit: "video_mtok", tiers: { "480p": 49_000_000, "720p": 49_000_000, "1080p": 53_900_000 } }],
      [{ unit: "second", tiers: { "768P": 500_000, "2K": 800_000 } }],
      [{ unit: "clip", tiers: { "6s": 2_000_000, "10s": 4_000_000 } }],
    ];
    for (const table of tables) {
      for (const [currency, coefficient, discountPermille] of [["CNY", 1000, 1000], ["USD", 1000, 1000], ["CNY", 1500, 800]] as const) {
        const sale = saleFromCost(table, currency, coefficient, 7000);
        const context: GenerationContext = { protocol: "mock", baseUrl: "", upstream: "m", modelKey: "m", channelId: "00000000-0000-0000-0000-000000000000",
          currency, cost: table, costVersion: "v1", sale, saleVersion: "s1", discountPermille, usdRatePermille: 7000 };
        const tiers = table[0]!.unit === "clip" ? [undefined] : [...Object.keys(table[0]!.tiers!), undefined];
        for (const res of tiers) {
          for (const sec of [4, 5, 6, 10, 15]) {
            let server: { listMpt: number; mpt: number } | undefined;
            try {
              const q = quotePoints(context, "video", { inputBytes: 0, video: { durationSec: sec, ...(res ? { resolution: res } : {}) } });
              server = { listMpt: q.listMpt, mpt: q.modelMpt };
            } catch { server = undefined; }
            expect(estimateVideoPoints({ table: sale, discountPermille }, sec, res), `${table[0]!.unit} ${currency} ${coefficient} ${res} ${sec}s`).toEqual(server);
          }
        }
      }
    }
  });
});
