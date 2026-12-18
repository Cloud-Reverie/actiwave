import { describe, expect, it, vi, afterEach } from "vitest";
import { z } from "zod";
import {
  MockProvider,
  MiniMaxProvider,
  createChatProvider,
  degradeChatRequest,
  extractJsonObjects,
  generateStructured,
  streamOrChat,
  stripThink,
  ThinkFilter,
  type LLMProvider,
} from "./index";
import { parseSSEChunk } from "./openai-compatible";

describe("stripThink / ThinkFilter", () => {
  it("剥离完整与多个 think 段", () => {
    expect(stripThink("<think>思考</think>答案")).toBe("答案");
    expect(stripThink("<think>a</think>前<think>b</think>后")).toBe("前后");
    expect(stripThink("没有think")).toBe("没有think");
  });

  it("ThinkFilter:tag 跨 delta 分裂时正文仍正确流出", () => {
    const f = new ThinkFilter();
    let out = "";
    for (const d of ["<th", "ink>秘密", "思考</th", "ink> visible", " tail"]) out += f.push(d);
    out += f.end();
    expect(out).toBe(" visible tail");
  });

  it("ThinkFilter:无 think 时原样通过", () => {
    const f = new ThinkFilter();
    expect(f.push("he") + f.push("llo") + f.end()).toBe("hello");
  });
});

describe("MockProvider", () => {
  it("chat 回显 + usage", async () => {
    const p = new MockProvider();
    const r = await p.chat({ model: "m", messages: [{ role: "user", content: "hi" }] });
    expect(r.content).toBe("echo:hi");
    expect(r.usage?.completionTokens).toBeGreaterThan(0);
  });

  it("stream 分片重组等于全文", async () => {
    const p = new MockProvider({ reply: "一二三四五六七八" });
    let out = "";
    for await (const ev of p.stream({ model: "m", messages: [{ role: "user", content: "x" }] })) {
      if (ev.type === "delta") out += ev.text;
    }
    expect(out).toBe("一二三四五六七八");
  });
});

describe("generateStructured", () => {
  it("mock 回 JSON → zod 解析通过", async () => {
    const p = new MockProvider({ reply: '```json\n{"name":"沈砚","age":32}\n```' });
    const out = await generateStructured(
      p,
      { model: "m", messages: [{ role: "user", content: "出个人物" }] },
      z.object({ name: z.string(), age: z.number() }),
    );
    // ADR-041:回传 {data, usage}(此前旁路不记流水)
    expect(out.data).toEqual({ name: "沈砚", age: 32 });
    expect(out.usage).toBeDefined();
  });

  it("输出不符 schema → 报错含路径", async () => {
    const p = new MockProvider({ reply: '{"name":"沈砚"}' });
    await expect(
      generateStructured(
        p,
        { model: "m", messages: [] },
        z.object({ name: z.string(), age: z.number() }),
      ),
    ).rejects.toThrow("age");
  });
});

describe("parseSSEChunk(MiniMax 流式协议)", () => {
  it("delta 与 usage 解析", () => {
    expect(parseSSEChunk('{"choices":[{"delta":{"content":"你"}}]}')).toEqual({ content: "你" });
    expect(
      parseSSEChunk('{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}'),
    ).toEqual({ content: "", usage: { promptTokens: 10, completionTokens: 5 } });
  });
});

// ---------- 能力声明与降级(ADR-031) ----------

describe("capabilities + degradeChatRequest + 工厂", () => {
  it("MiniMax/Mock 能力全开;maxOutputTokens 缺省=不限;只有 Mock 收图片", () => {
    expect(new MiniMaxProvider({ apiKey: "sk" }).capabilities()).toEqual({ temperature: true, streaming: true });
    expect(new MockProvider().capabilities()).toEqual({ temperature: true, streaming: true, vision: true });
  });

  it("MiniMax 遇到图片直接报错,不静默丢图", async () => {
    const p = new MiniMaxProvider({ apiKey: "sk", baseUrl: "http://127.0.0.1:9" });
    await expect(
      p.chat({ model: "m", messages: [{ role: "user", content: [{ type: "image", source: { kind: "url", url: "https://x/a.png" } }] }] }),
    ).rejects.toThrow("不支持图片");
  });

  it("降级:模型不收 temperature → 丢弃;maxTokens 超上限 → clamp;干净通过零记录", () => {
    const caps = { temperature: false, streaming: true, maxOutputTokens: 4096 };
    const r = degradeChatRequest({ model: "r1", messages: [], temperature: 0.7, maxTokens: 12000 }, caps);
    expect(r.degradations).toEqual([
      { field: "temperature", from: "0.7", to: "丢弃(模型不支持 temperature)" },
      { field: "maxTokens", from: "12000", to: "4096(模型上限)" },
    ]);
    expect(r.request.temperature).toBeUndefined();
    expect(r.request.maxTokens).toBe(4096);
    const openCaps = { temperature: true, streaming: true, maxOutputTokens: 4096 };
    const pass = degradeChatRequest({ model: "m3", messages: [], temperature: 0.8, maxTokens: 1000 }, openCaps);
    expect(pass.degradations).toHaveLength(0);
    expect(pass.request.temperature).toBe(0.8);
  });

  it("streamOrChat:不支持流式的 provider 降级为 chat 单 delta 流", async () => {
    const fake: LLMProvider = {
      name: "no-stream",
      capabilities: () => ({ temperature: true, streaming: false }),
      chat: async () => ({ content: "完整正文", usage: { promptTokens: 2, completionTokens: 4 } }),
      stream: async function* () {
        throw new Error("不该走到这");
      },
    };
    const events = [];
    for await (const ev of streamOrChat(fake, { model: "m", messages: [] })) events.push(ev);
    expect(events).toEqual([
      { type: "delta", text: "完整正文" },
      { type: "done", usage: { promptTokens: 2, completionTokens: 4 } },
    ]);
  });

  it("工厂:minimax/mock 正确映射,未知类型显式抛错", () => {
    expect(createChatProvider("minimax", { apiKey: "sk" })).toBeInstanceOf(MiniMaxProvider);
    expect(createChatProvider("mock")).toBeInstanceOf(MockProvider);
    expect(() => createChatProvider("openai")).toThrow(/未知的 LLM 渠道类型 "openai"/);
    expect(() => createChatProvider("minimax")).toThrow(/需要配置/);
  });
});

// ---------- chat 非流式语义、流式传输(ADR-032) ----------

afterEach(() => vi.unstubAllGlobals());

/** 构造真实 SSE 响应(ReadableStream,模拟渠道分块下发) */
function sseResponse(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const enc = new TextEncoder();
      for (const l of lines) c.enqueue(enc.encode(l));
      c.close();
    },
  });
  return new Response(body, { status: 200 });
}

describe("MiniMaxProvider.chat 流式传输聚合", () => {
  it("请求体带 stream:true;聚合完整结果(滤 think、收 usage)", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      async (_u: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return sseResponse([
          `data: {"choices":[{"delta":{"content":"<think>推理段</think>"}}]}\n\n`,
          `data: {"choices":[{"delta":{"content":"第一"}}]}\n\n`,
          `data: {"choices":[{"delta":{"content":"段正文"}}]}\n\n`,
          `data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n`,
          "data: [DONE]\n\n",
        ]);
      },
    );
    const p = new MiniMaxProvider({ apiKey: "sk" });
    const r = await p.chat({ model: "MiniMax-M3", messages: [{ role: "user", content: "x" }] });
    expect(bodies[0]).toMatchObject({ model: "MiniMax-M3", stream: true, stream_options: { include_usage: true } });
    expect(r.content).toBe("第一段正文");
    expect(r.usage).toEqual({ promptTokens: 10, completionTokens: 5 });
  });

  it("业务错误 chunk(base_resp≠0)抛可读错误——chat 与 stream 都不再静默吞", async () => {
    vi.stubGlobal("fetch", async () => sseResponse([`data: {"base_resp":{"status_code":1026,"status_msg":"敏感内容"}}\n\n`]));
    const p = new MiniMaxProvider({ apiKey: "sk" });
    await expect(p.chat({ model: "m", messages: [] })).rejects.toThrow(/1026.*敏感内容/);
    await expect(async () => {
      for await (const _ of p.stream({ model: "m", messages: [] })) void _;
    }).rejects.toThrow(/1026.*敏感内容/);
  });
});

describe("extractJsonObjects + generateStructured 候选制(P-58 前身)", () => {
  it("多对象/尾随文本:提取全部顶层对象,首个过 schema 者胜出", async () => {
    const p = new MockProvider({ reply: '{"note":"小结"} 正式产物:{"name":"沈砚","age":32} 以上。' });
    const out = await generateStructured(
      p,
      { model: "m", messages: [] },
      z.object({ name: z.string(), age: z.number() }),
    );
    // ADR-041:回传 {data, usage}(此前旁路不记流水)
    expect(out.data).toEqual({ name: "沈砚", age: 32 });
    expect(out.usage).toBeDefined();
  });

  it("字符串内的花括号不计深度", () => {
    const objs = extractJsonObjects('前置 {"a":"{x}"} 尾 {"b":1}');
    expect(objs).toEqual(['{"a":"{x}"}', '{"b":1}']);
  });

  it("截断(无完整对象)→ 报错带原文头", async () => {
    const p = new MockProvider({ reply: '{"name":"沈砚","age":' });
    await expect(
      generateStructured(p, { model: "m", messages: [] }, z.object({ name: z.string() })),
    ).rejects.toThrow("截断");
  });
});

describe("stripThink 未闭合尾段(M3 长思考截断)", () => {
  it("未闭合 <think>(截断在思考内)→ 全部剥除为空", () => {
    expect(stripThink("<think>The user wants a JSON with \"quotes\" and {braces}")).toBe("");
  });
  it("成对剥除后正文保留;多个成对段全剥", () => {
    expect(stripThink("<think>a</think>正文<think>b</think>尾")).toBe("正文尾");
  });
});
