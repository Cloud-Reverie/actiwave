import { expect, it, vi, afterEach } from "vitest";
import { MockImageGenerator, MiniMaxImageGenerator, MockVideoGenerator, MiniMaxVideoGenerator } from "./index";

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

// ---------- 视频生成器(ADR-027) ----------

it("MiniMaxImageGenerator:subjectRefDataUrl 映射 subject_reference(ADR-029)", async () => {
  const calls = videoFetchStub([
    { url: /\/image_generation$/, body: { data: { image_urls: ["https://cdn.minimax.io/a.png"] }, base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxImageGenerator({ apiKey: "sk-test" });
  const { images } = await g.generate({ prompt: "雪夜长廊", subjectRefDataUrl: "data:image/jpeg;base64,BB" });
  expect(images[0]!.url).toBe("https://cdn.minimax.io/a.png");
  expect(calls[0]!.body).toMatchObject({
    subject_reference: [{ type: "character", image_file: "data:image/jpeg;base64,BB" }],
  });
});

it("MiniMaxImageGenerator:无参考图时不带 subject_reference 字段", async () => {
  const calls = videoFetchStub([
    { url: /\/image_generation$/, body: { data: { image_urls: ["https://cdn.minimax.io/a.png"] }, base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxImageGenerator({ apiKey: "sk-test" });
  await g.generate({ prompt: "雪夜长廊" });
  expect(calls[0]!.body).not.toHaveProperty("subject_reference");
});

it("MockVideoGenerator:submit 后 query 先 processing 后 succeeded", async () => {
  const g = new MockVideoGenerator({ delayMs: 30 });
  const { taskId } = await g.submit({ prompt: "镜头缓缓推近" });
  expect(taskId).toMatch(/^mock-/);
  expect((await g.query(taskId)).status).toBe("processing");
  await new Promise((r) => setTimeout(r, 40));
  const st = await g.query(taskId);
  expect(st.status).toBe("succeeded");
  expect(st.videoUrl).toMatch(/^data:video\/mp4/);
});

function videoFetchStub(responses: Array<{ url: RegExp; status?: number; body: unknown }>) {
  const calls: Array<{ url: string; body?: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    (url: unknown, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const hit = responses.find((r) => r.url.test(u));
      if (!hit) return Promise.reject(new Error(`stub 未覆盖: ${u}`));
      return Promise.resolve({
        ok: (hit.status ?? 200) === 200,
        status: hit.status ?? 200,
        text: async () => JSON.stringify(hit.body),
        json: async () => hit.body,
      } as Response);
    },
  );
  return calls;
}

it("MiniMaxVideoGenerator:submit 带 first_frame_image/duration,返回 task_id", async () => {
  const calls = videoFetchStub([
    { url: /\/video_generation$/, body: { task_id: "t-123", base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "MiniMax-Hailuo-2.3" });
  const { taskId } = await g.submit({ prompt: "运镜", firstFrameDataUrl: "data:image/jpeg;base64,AA", durationSec: 10 });
  expect(taskId).toBe("t-123");
  expect(calls[0]!.body).toMatchObject({
    model: "MiniMax-Hailuo-2.3",
    prompt: "运镜",
    first_frame_image: "data:image/jpeg;base64,AA",
    duration: 10,
  });
});

it("MiniMaxVideoGenerator:refDataUrls 映射 subject_reference(ADR-029,S2V-01;字段是 image 数组)", async () => {
  const calls = videoFetchStub([
    { url: /\/video_generation$/, body: { task_id: "t-200", base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "S2V-01" });
  const { taskId } = await g.submit({ prompt: "人物转身", refDataUrls: ["data:image/jpeg;base64,CC"] });
  expect(taskId).toBe("t-200");
  expect(calls[0]!.body).toMatchObject({
    model: "S2V-01",
    subject_reference: [{ type: "character", image: ["data:image/jpeg;base64,CC"] }],
  });
  expect(calls[0]!.body).not.toHaveProperty("first_frame_image");
});

it("MiniMaxVideoGenerator:渠道业务错(base_resp≠0)抛可读错误", async () => {
  videoFetchStub([{ url: /\/video_generation$/, body: { base_resp: { status_code: 1026, status_msg: "敏感内容" } } }]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test" });
  await expect(g.submit({ prompt: "x" })).rejects.toThrow(/1026.*敏感内容/);
});

it("MiniMaxVideoGenerator:query 三步流 Processing→Success+file_id→download_url", async () => {
  videoFetchStub([
    { url: /query\/video_generation/, body: { status: "Processing", base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test" });
  expect(await g.query("t-1")).toEqual({ status: "processing" });

  videoFetchStub([
    { url: /query\/video_generation/, body: { status: "Success", file_id: "f-9", base_resp: { status_code: 0, status_msg: "success" } } },
    { url: /files\/retrieve/, body: { file: { download_url: "https://cdn.minimax.io/v.mp4" }, base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const st = await g.query("t-1");
  expect(st.status).toBe("succeeded");
  expect(st.videoUrl).toBe("https://cdn.minimax.io/v.mp4");
});

it("MiniMaxVideoGenerator:query Fail 映射 failed 并带原因", async () => {
  videoFetchStub([
    { url: /query\/video_generation/, body: { status: "Fail", base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test" });
  const st = await g.query("t-2");
  expect(st.status).toBe("failed");
  expect(st.error).toMatch(/Fail/);
});
