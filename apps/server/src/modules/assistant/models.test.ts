import { describe, expect, it } from "vitest";
import type { KernelCandidate } from "../llm/llm.service";
import { kernelModelOf } from "./models";

const candidate = (patch: Partial<KernelCandidate>) =>
  ({ protocol: "aicloud", baseUrl: "https://gw.example", upstream: "deepseek-v4.1-flash-1214", apiKey: "k", name: "DeepSeek", limits: { contextWindow: 1_000_000, compactThreshold: 150_000 }, ...patch }) as KernelCandidate;

describe("候选模型 → 内核模型", () => {
  it("AICloud 的模型带上模型的上下文长度(P-142)", () => {
    expect(kernelModelOf(candidate({}), 64_000)).toMatchObject({ api: "openai-completions", baseUrl: "https://gw.example/v1", maxTokens: 64_000, contextWindow: 1_000_000 });
  });
});
