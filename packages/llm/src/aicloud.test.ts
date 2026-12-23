import { afterEach, describe, expect, it, vi } from "vitest";
import { AICloudChatProvider, aicloudChatBase, aicloudContextWindow } from "./aicloud";
import { createChatProvider, supportsChat } from "./index";

/** 假 fetch:记录请求,按 stream 返回 SSE 或 JSON(形状取自 2026-12-18 对 deepseek-v4.1-flash-1214 的真实响应) */
function fakeFetch(reply: { sse?: string[]; json?: unknown; status?: number }) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    const status = reply.status ?? 200;
    if (reply.sse) {
      const text = reply.sse.map((d) => `data: ${d}\n\n`).join("");
      return new Response(text, { status, headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response(JSON.stringify(reply.json ?? {}), { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const chunk = (delta: Record<string, unknown>, completion: number, finish: string | null = null) =>
  JSON.stringify({
    object: "chat.completion.chunk",
    model: "deepseek/deepseek-v4.1-flash-1214",
    choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: finish }],
    usage: { prompt_tokens: 71, completion_tokens: completion, total_tokens: 71 + completion },
  });

describe("AICloud 文本模型(OpenAI 兼容)", () => {
  it("上下文长度按模型系列认,换日期版本、带厂商前缀都认;不认识的不猜", () => {
    expect(aicloudContextWindow("deepseek-v4.1-flash-1214")).toBe(1_000_000);
    expect(aicloudContextWindow("deepseek/deepseek-v4-pro")).toBe(1_000_000);
    expect(aicloudContextWindow("qwen4-max")).toBe(1_000_000);
    expect(aicloudContextWindow("glm-4.6v")).toBeUndefined();
  });

  it("渠道填网关根、误填 /v1 或 /v3 都发到 {根}/v1/chat/completions", async () => {
    expect(aicloudChatBase("https://aicloud-api.jdocloud.com")).toBe("https://aicloud-api.jdocloud.com/v1");
    expect(aicloudChatBase("https://aicloud-api.jdocloud.com/v1/")).toBe("https://aicloud-api.jdocloud.com/v1");
    expect(aicloudChatBase("https://aicloud-api.jdocloud.com/v3")).toBe("https://aicloud-api.jdocloud.com/v1");
    expect(aicloudChatBase(undefined)).toBe("https://aicloud-api.jdocloud.com/v1");
    const calls = fakeFetch({ sse: [chunk({ content: "好" }, 1, "stop"), "[DONE]"] });
    await new AICloudChatProvider({ apiKey: "k", baseUrl: "https://gw.example/v3" }).chat({ model: "deepseek-v4.1-flash-1214", messages: [{ role: "user", content: "hi" }], maxTokens: 4000 });
    expect(calls[0]!.url).toBe("https://gw.example/v1/chat/completions");
    expect(calls[0]!.body).toMatchObject({ model: "deepseek-v4.1-flash-1214", stream: true, max_tokens: 4000, stream_options: { include_usage: true } });
  });

  it("思考段在 reasoning_content 里,不进正文;usage 取最后一个 chunk 的累计值", async () => {
    fakeFetch({
      sse: [
        chunk({ reasoning_content: "我们需要" }, 1),
        chunk({ reasoning_content: "写一段画面" }, 20),
        chunk({ content: "元宵夜," }, 40),
        chunk({ content: "灯楼下灯火摇曳。" }, 66, "stop"),
        "[DONE]",
      ],
    });
    const p = new AICloudChatProvider({ apiKey: "k" });
    const out = await p.chat({ model: "deepseek-v4.1-flash-1214", messages: [{ role: "user", content: "写" }] });
    expect(out).toEqual({ content: "元宵夜,灯楼下灯火摇曳。", usage: { promptTokens: 71, completionTokens: 66 } });

    fakeFetch({ sse: [chunk({ reasoning_content: "想" }, 1), chunk({ content: "正文" }, 3, "stop")] });
    const events = [];
    for await (const ev of p.stream({ model: "deepseek-v4.1-flash-1214", messages: [{ role: "user", content: "写" }] })) events.push(ev);
    expect(events).toEqual([
      { type: "delta", text: "正文" },
      { type: "done", usage: { promptTokens: 71, completionTokens: 3 } },
    ]);
  });

  it("非流式直取:读 message.content,忽略 reasoning_content,带 finish_reason", async () => {
    fakeFetch({
      json: {
        choices: [{ message: { role: "assistant", content: "{\"a\":1}", reasoning_content: "想一想" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 38, completion_tokens: 20 },
      },
    });
    const out = await new AICloudChatProvider({ apiKey: "k" }).chatDirect({ model: "m", messages: [{ role: "user", content: "x" }] });
    expect(out).toEqual({ content: "{\"a\":1}", usage: { promptTokens: 38, completionTokens: 20 }, finishReason: "stop" });
  });

  it("出错:HTTP 非 2xx、200 里的 error 对象都报出来,带渠道名", async () => {
    fakeFetch({ status: 402, json: { error: { code: "insufficient_quota", message: "额度不足" } } });
    const p = new AICloudChatProvider({ apiKey: "k" });
    await expect(p.chat({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/AICloud stream 402: .*insufficient_quota/);
    fakeFetch({ sse: [JSON.stringify({ error: { code: "upstream_error", message: "上游超时" } })] });
    await expect(p.chat({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("AICloud: upstream_error 上游超时");
    fakeFetch({ json: { error: { message: "model is required", code: "missing_model" } } });
    await expect(p.chatDirect({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("AICloud: missing_model model is required");
  });

  it("带图片直接报错,不静默丢图", async () => {
    const calls = fakeFetch({ sse: [] });
    await expect(
      new AICloudChatProvider({ apiKey: "k" }).chat({ model: "m", messages: [{ role: "user", content: [{ type: "image", source: { kind: "url", url: "https://x/a.png" } }] }] }),
    ).rejects.toThrow("AICloud 渠道不支持图片");
    expect(calls).toHaveLength(0);
  });

  it("工厂与能力:aicloud 能跑文本", () => {
    expect(createChatProvider("aicloud", { apiKey: "k" })).toBeInstanceOf(AICloudChatProvider);
    expect(() => createChatProvider("aicloud")).toThrow(/需要配置/);
    expect(supportsChat("aicloud")).toBe(true);
    expect(supportsChat("doubao")).toBe(false);
    expect(new AICloudChatProvider({ apiKey: "k" }).capabilities()).toEqual({ temperature: true, streaming: true });
  });
});
