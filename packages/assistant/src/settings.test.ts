import { describe, expect, it } from "vitest";
import { AssistantSettingsPatchSchema, defaultSettings, readSettings, turnLimits } from "./settings";

describe("小秘书设置", () => {
  it("改设置只带给出的项,省掉的项不填默认值", () => {
    expect(AssistantSettingsPatchSchema.parse({})).toEqual({});
    expect(AssistantSettingsPatchSchema.parse({ maxSteps: 8 })).toEqual({ maxSteps: 8 });
    expect(AssistantSettingsPatchSchema.safeParse({ maxSteps: 0 }).success).toBe(false);
    expect(AssistantSettingsPatchSchema.safeParse({ enabled: "yes" }).success).toBe(false);
  });

  it("读库:不合法或缺的项用默认值,其他项照旧", () => {
    const { settings, invalid } = readSettings({ enabled: true, maxSteps: 999, effort: "high", unknown: 1 });
    expect(settings).toEqual({ ...defaultSettings(), enabled: true, effort: "high" });
    expect(invalid).toEqual(["maxSteps"]);
    expect(readSettings(null).settings).toEqual(defaultSettings());
  });

  it("套餐覆盖步数上限和费用软上限", () => {
    const plan = "00000000-0000-4000-8000-000000000001";
    const settings = { ...defaultSettings(), planOverrides: { [plan]: { maxSteps: 4 } } };
    expect(turnLimits(settings, plan)).toMatchObject({ maxSteps: 4, turnCostLimitMilli: 3000 });
    expect(turnLimits(settings, null).maxSteps).toBe(16);
  });
});
