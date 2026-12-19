/**
 * 统一价目表的契约(ADR-082,形状与算法见 @actiwave/db/price)。单独成叶子模块:llm.ts、assets.ts、creator.ts 都引用它。
 * 成本价目的单价是渠道币种的微元(百万分之一元 / 美元)。
 */
import { z } from "zod";
import { CURRENCIES, PRICE_MAX, PRICE_UNITS } from "@actiwave/db/price";

/** 网页端显示和校验价目用(后台配价、创作端估价) */
export { CURRENCIES, MODALITY_UNITS, PRICE_MAX, PRICE_UNITS, UNIT_LABEL, checkPriceTable, discounted, formatPoints, priceAmount, saleFromCost, MPT_PER_POINT } from "@actiwave/db/price";
export type { Currency, PriceEntry, PriceModality, PriceTable, PriceUnit } from "@actiwave/db/price";

const Amount = z.number().int().min(0).max(PRICE_MAX);

export const PriceEntrySchema = z
  .object({
    unit: z.enum(PRICE_UNITS),
    price: Amount.optional(),
    tiers: z.record(z.string().min(1).max(40), Amount).optional(),
  })
  .strict();
export const PriceTableSchema = z.array(PriceEntrySchema).min(1).max(10);
export type PriceTableInput = z.infer<typeof PriceTableSchema>;

export const CurrencySchema = z.enum(CURRENCIES);

/**
 * 创作端估价用的售价(ADR-085):价目表的单价是千分之一点,和受理时冻结的售价同一份;discountPermille 是模型折扣
 * (限时活动,千分比)。额度池和套餐的折扣在选额度池时再乘。
 */
export const ModelPriceSchema = z.object({ table: PriceTableSchema.or(z.array(PriceEntrySchema).length(0)), discountPermille: z.number().int() });
export type ModelPrice = z.infer<typeof ModelPriceSchema>;
