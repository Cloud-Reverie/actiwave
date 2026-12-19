/**
 * 模型折扣的有效期(ADR-085):没写到期时间一直有效;过了到期时间按不打折算(受理时冻结,已受理的不受影响)。
 */
import { describe, expect, it } from "vitest";
import { modelDiscount } from "@actiwave/db/ai";

describe("模型折扣有效期", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  it("没有到期时间:折扣一直有效", () => {
    expect(modelDiscount({ discountPermille: 800, discountUntil: null }, now)).toBe(800);
  });
  it("到期之前有效,到点起按原价", () => {
    expect(modelDiscount({ discountPermille: 800, discountUntil: new Date("2026-12-18T12:00:01Z") }, now)).toBe(800);
    expect(modelDiscount({ discountPermille: 800, discountUntil: now }, now)).toBe(1000);
    expect(modelDiscount({ discountPermille: 800, discountUntil: new Date("2026-12-01T00:00:00Z") }, now)).toBe(1000);
  });
});
