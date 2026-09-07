import { expect, it, vi, afterEach } from "vitest";
import { MockImageGenerator, MiniMaxImageGenerator } from "./index";

it("Mock 生成返回 data URL 图片", async () => {
  const g = new MockImageGenerator();
  const { images } = await g.generate({ prompt: "民国侦探立绘" });
  expect(images).toHaveLength(1);
  expect(images[0]!.url).toMatch(/^data:image\/svg\+xml;base64,/);
});

afterEach(() => vi.unstubAllGlobals());

it("MiniMax 生成请求超时:挂死 fetch 被中断并抛可读错误", async () => {
  vi.stubGlobal(
    "fetch",
    (_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      }) as Promise<Response>,
  );
  const g = new MiniMaxImageGenerator({ apiKey: "sk-test", timeoutMs: 20 });
  await expect(g.generate({ prompt: "x" })).rejects.toThrow(/超时/);
});
