import { describe, expect, it } from "vitest";
import { channelBillApi, fetchAicloudBills, yuanToMicro } from "./bills";

describe("渠道账单接口", () => {
  it("只有 AICloud 官方网关有账单接口", () => {
    expect(channelBillApi("aicloud", "https://aicloud-api.jdocloud.com")).toBe(true);
    expect(channelBillApi("aicloud", "https://aicloud-api.jdocloud.com/v1")).toBe(true);
    expect(channelBillApi("aicloud", "https://jdo-image-test.example.com")).toBe(false);
    expect(channelBillApi("minimax", "https://api.minimax.cn")).toBe(false);
    expect(channelBillApi("aicloud", "不是地址")).toBe(false);
  });

  it("金额字符串按字符串折成微元,不经过浮点", () => {
    expect(yuanToMicro("5.4082")).toBe(5_408_200);
    expect(yuanToMicro("0.014252")).toBe(14_252);
    expect(yuanToMicro("3.78574")).toBe(3_785_740);
    expect(yuanToMicro("0.00")).toBe(0);
    expect(yuanToMicro("0.0000005")).toBe(1);
    expect(yuanToMicro("12")).toBe(12_000_000);
    expect(() => yuanToMicro("abc")).toThrow();
  });

  it("翻页读完,同一天同一模型的几行合并", async () => {
    const calls: string[] = [];
    const pages = [
      { currency: "CNY", has_more: true, data: [
        { billing_period: "2026-12-16", model: "deepseek/deepseek-v4.1-flash", request_count: 4, input_tokens: 54925, output_tokens: 462, usage: 55387, usage_unit: "token", original_amount: "0.014252", settlement_amount: "0.014252" },
      ] },
      { currency: "CNY", has_more: false, data: [
        { billing_period: "2026-12-16", model: "deepseek/deepseek-v4.1-flash", request_count: 1, input_tokens: 10, output_tokens: 5, usage: 15, usage_unit: "token", original_amount: "0.000100", settlement_amount: "0.000100" },
        { billing_period: "2026-12-17", model: "doubao-seedance-2-5-260628", request_count: 1, usage: 77260, usage_unit: "token", original_amount: "5.4082", settlement_amount: "3.78574" },
      ] },
    ];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push(url);
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
      return new Response(JSON.stringify(pages[calls.length - 1]), { status: 200 });
    }) as unknown as typeof fetch;
    const rows = await fetchAicloudBills({ baseUrl: "https://aicloud-api.jdocloud.com/v1", apiKey: "sk-test", from: "2026-12-01", to: "2026-12-18", fetch: fake });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("https://aicloud-api.jdocloud.com/v1/billing/apikey/bills?start_date=2026-12-01&end_date=2026-12-18&granularity=day&page=1");
    expect(rows).toHaveLength(2);
    const ds = rows.find((r) => r.model.startsWith("deepseek"))!;
    expect(ds).toMatchObject({ day: "2026-12-16", requests: 5, originalMicro: 14_352, settledMicro: 14_352 });
    expect(ds.usage).toMatchObject({ inputTokens: 54935, outputTokens: 467 });
    expect(rows.find((r) => r.model.startsWith("doubao"))).toMatchObject({ originalMicro: 5_408_200, settledMicro: 3_785_740 });
  });

  it("接口报错时抛出,不吞", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 })) as unknown as typeof fetch;
    await expect(fetchAicloudBills({ baseUrl: "https://aicloud-api.jdocloud.com", apiKey: "x", from: "2026-12-01", to: "2026-12-02", fetch: fake }))
      .rejects.toThrow(/401.*invalid api key/);
  });
});
