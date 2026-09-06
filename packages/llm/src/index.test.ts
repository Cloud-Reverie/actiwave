import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MockProvider, generateStructured, stripThink, ThinkFilter } from "./index";
import { parseSSEChunk } from "./minimax";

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
    expect(out).toEqual({ name: "沈砚", age: 32 });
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
