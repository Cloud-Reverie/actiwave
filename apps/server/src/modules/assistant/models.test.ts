import { describe, expect, it } from "vitest";
import type { KernelCandidate } from "../llm/llm.service";
import { kernelModelOf } from "./models";

const candidate = (patch: Partial<KernelCandidate>) =>
  ({ protocol: "aicloud", baseUrl: "https://gw.example", upstream: "deepseek-v4.1-flash-1214", apiKey: "k", name: "DeepSeek", ...patch }) as KernelCandidate;

describe("候选模型 → 内核模型", () => {
  it("AICloud 的模型带上真实的上下文长度(P-142);不认识的不带,由内核按默认值算", () => {
    expect(kernelModelOf(candidate({}), 64_000)).toMatchObject({ api: "openai-completions", baseUrl: "https://gw.example/v1", maxTokens: 64_000, contextWindow: 1_000_000 });
    expect(kernelModelOf(candidate({ upstream: "some-new-model" }), 8192)).not.toHaveProperty("contextWindow");
  });
});
