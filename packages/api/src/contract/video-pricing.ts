/**
 * 视频模型的分档价格(ADR-078)。单独成叶子模块:llm.ts 与 budget.ts 互相引用,
 * 放在任一方都会在模块求值时拿到 undefined。
 * rates 的值是千分之一元(milli):unit=second 时为每秒价,unit=mtoken 时为每百万 token 价;
 * 键是分辨率(大小写不敏感,如 720p / 768P / 2K)。
 */
import { z } from "zod";

export const VideoPricingSchema = z.object({
  unit: z.enum(["second", "mtoken"]),
  rates: z.record(z.string().min(1).max(16), z.number().int().min(0).max(2_000_000_000))
    .refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 12, "至少配一档分辨率的价格,最多 12 档"),
});
export type VideoPricing = z.infer<typeof VideoPricingSchema>;
