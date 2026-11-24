import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AnthropicProvider, AnthropicRefusalError } from "./anthropic";
import { generateStructured } from "./types";

/** 假客户端:记录请求参数,返回给定的最终消息 */
function fakeClient(message: Record<string, unknown>) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          calls.push(params);
          return {
            finalMessage: async () => message,
            async *[Symbol.asyncIterator]() {
              yield { type: "content_block_delta", delta: { type: "text_delta", text: "你好" } };
            },
          };
        },
      },
    },
  };
  return { client: client as never, calls };
}

const ok = (text: string) => ({
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  stop_details: null,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 },
});

describe("AnthropicProvider", () => {
  it("system 合并为顶层、图片转 image 块、开启服务端回退", async () => {
    const { client, calls } = fakeClient(ok("好"));
    const p = new AnthropicProvider({ apiKey: "test" }, client);
    const r = await p.chat({
      model: "claude-opus-5-5",
      effort: "high",
      messages: [
        { role: "system", content: "你是配色师" },
        { role: "user", content: [{ type: "image", source: { kind: "base64", mediaType: "image/png", data: "AAAA" } }, { type: "image", source: { kind: "url", url: "https://x/y.jpg" } }, { type: "text", text: "配色" }] },
        { role: "system", content: "只输出 JSON" },
      ],
    });
    const sent = calls[0]!;
    expect(sent.system).toBe("你是配色师\n\n只输出 JSON");
    expect(sent.fallbacks).toBe("default");
    expect(sent.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(sent.output_config).toEqual({ effort: "high" });
    expect((sent.messages as { content: unknown[] }[])[0]!.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
      { type: "image", source: { type: "url", url: "https://x/y.jpg" } },
      { type: "text", text: "配色" },
    ]);
    expect(r).toEqual({ content: "好", usage: { promptTokens: 105, completionTokens: 20 }, finishReason: "stop" });
  });

  it("拒答时报错,不返回半截内容", async () => {
    const { client } = fakeClient({ ...ok("部分"), stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" } });
    const p = new AnthropicProvider({ apiKey: "test" }, client);
    await expect(p.chat({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toBeInstanceOf(AnthropicRefusalError);
  });

  it("结构化输出:按 schema 约束,不追加提示词", async () => {
    const { client, calls } = fakeClient(ok('{"name":"雨夜","colors":["#112233"]}'));
    const p = new AnthropicProvider({ apiKey: "test" }, client);
    const schema = z.object({ name: z.string(), colors: z.array(z.string()) });
    const { data } = await generateStructured(p, { model: "m", messages: [{ role: "user", content: "x" }] }, schema);
    expect(data.name).toBe("雨夜");
    const sent = calls[0]!;
    expect((sent.output_config as { format: { type: string } }).format.type).toBe("json_schema");
    expect(sent.system).toBeUndefined();
  });

  it("流式:逐段转发正文,结束带用量", async () => {
    const { client } = fakeClient(ok("你好"));
    const p = new AnthropicProvider({ apiKey: "test" }, client);
    const events = [];
    for await (const e of p.stream({ model: "m", messages: [{ role: "user", content: "x" }] })) events.push(e);
    expect(events).toEqual([{ type: "delta", text: "你好" }, { type: "done", usage: { promptTokens: 105, completionTokens: 20 } }]);
  });
});
