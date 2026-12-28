import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AICloudImageGenerator,
  AICloudVideoGenerator,
  VideoSubmitRejectedError,
  createImageGenerator,
  createVideoGenerator,
  degradeImageRequest,
  h3ImageSize,
  imageCapabilitiesOf,
  degradeVideoRequest,
  videoCapabilitiesOf,
  videoModelLabel,
} from "./index";

const SEEDANCE = "doubao-seedance-2-5-260628";
const H3 = "MiniMax-H3";
const BASE = "https://aicloud-api.jdocloud.com";

afterEach(() => vi.unstubAllGlobals());

function stub(responses: Array<{ url: RegExp; method?: string; status?: number; body: unknown }>) {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown>; auth?: string }> = [];
  vi.stubGlobal("fetch", (url: unknown, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string>)?.Authorization });
    const hit = responses.find((r) => r.url.test(u) && (!r.method || r.method === method));
    if (!hit) return Promise.reject(new Error(`stub 未覆盖: ${method} ${u}`));
    const status = hit.status ?? 200;
    return Promise.resolve({ ok: status < 400, status, text: async () => JSON.stringify(hit.body) } as Response);
  });
  return calls;
}

describe("AICloud Seedance 2.5", () => {
  it("首帧提交:content 带 role,比例强制 adaptive,带分辨率/时长/声音/去水印,返回顶层 id", async () => {
    const calls = stub([{ url: /\/v3\/bytedance-cn\/metered\/contents\/generations\/tasks$/, method: "POST", body: { id: "cgt-1" } }]);
    const g = new AICloudVideoGenerator({ apiKey: "sk-a", baseUrl: `${BASE}/v3/`, model: SEEDANCE });
    const { taskId } = await g.submit({
      prompt: "镜头推进", firstFrameImage: "https://actiwave.ai/api/files/a.jpg", lastFrameImage: "https://actiwave.ai/api/files/b.jpg",
      durationSec: 5, resolution: "1080p", ratio: "16:9", generateAudio: true,
    });
    expect(taskId).toBe("cgt-1");
    expect(calls[0]!.url).toBe(`${BASE}/v3/bytedance-cn/metered/contents/generations/tasks`);
    expect(calls[0]!.auth).toBe("Bearer sk-a");
    expect(calls[0]!.body).toEqual({
      model: SEEDANCE,
      content: [
        { type: "text", text: "镜头推进" },
        { type: "image_url", image_url: { url: "https://actiwave.ai/api/files/a.jpg" }, role: "first_frame" },
        { type: "image_url", image_url: { url: "https://actiwave.ai/api/files/b.jpg" }, role: "last_frame" },
      ],
      resolution: "1080p", ratio: "adaptive", duration: 5, generate_audio: true, watermark: false,
    });
  });

  it("参考图模式:reference_image,按请求比例;缺省分辨率 720p", async () => {
    const calls = stub([{ url: /generations\/tasks$/, method: "POST", body: { id: "cgt-2" } }]);
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: SEEDANCE });
    await g.submit({ prompt: "人物转身", refImages: ["https://x.test/r1.png", "https://x.test/r2.png"], ratio: "9:16" });
    expect(calls[0]!.body).toMatchObject({
      content: [
        { type: "text" },
        { role: "reference_image", image_url: { url: "https://x.test/r1.png" } },
        { role: "reference_image", image_url: { url: "https://x.test/r2.png" } },
      ],
      resolution: "720p", ratio: "9:16", generate_audio: false,
    });
  });

  it("只用提示词:content 只有文字,比例缺省按 16:9(没有首帧可跟随)", async () => {
    for (const model of [SEEDANCE, "MiniMax-H3"]) {
      const calls = stub([{ url: /(generations\/tasks|video_generation)$/, method: "POST", body: { id: "cgt-3", code: 0, data: { task_id: "m-3" } } }]);
      const g = new AICloudVideoGenerator({ apiKey: "sk", model });
      await g.submit({ prompt: "海面日出", durationSec: 5 });
      expect(calls[0]!.body).toMatchObject({ content: [{ type: "text", text: "海面日出" }], ratio: "16:9" });
      expect((calls[0]!.body as { content: unknown[] }).content).toHaveLength(1);
    }
  });

  it("data URL 素材直接拒绝(渠道不收),不发请求", async () => {
    const calls = stub([]);
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: SEEDANCE });
    await expect(g.submit({ prompt: "x", firstFrameImage: "data:image/png;base64,AA" })).rejects.toBeInstanceOf(VideoSubmitRejectedError);
    expect(calls).toHaveLength(0);
  });

  it("4xx 与 HTTP 200 的业务错误都算「确定未受理」;5xx 不算", async () => {
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: SEEDANCE });
    stub([{ url: /tasks$/, status: 429, body: { error: { code: "rpm_limit_exceeded", message: "slow down" } } }]);
    await expect(g.submit({ prompt: "x" })).rejects.toThrow(VideoSubmitRejectedError);
    stub([{ url: /tasks$/, body: { code: 40001, message: "bad ratio" } }]);
    await expect(g.submit({ prompt: "x" })).rejects.toThrow(/40001.*bad ratio/);
    stub([{ url: /tasks$/, status: 502, body: { error: { code: "upstream_unreachable" } } }]);
    const err = await g.submit({ prompt: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(VideoSubmitRejectedError);
  });

  it("查询:queued/running → processing;succeeded 补全根相对地址并带 usage;cancelled → failed", async () => {
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: SEEDANCE });
    stub([{ url: /tasks\/cgt-1$/, body: { id: "cgt-1", status: "running" } }]);
    expect(await g.query("cgt-1")).toEqual({ status: "processing" });
    stub([{ url: /tasks\/cgt-1$/, body: { id: "cgt-1", status: "succeeded", content: { video_url: "/v1/async/assets/asset_x?signature=abc&expires=1" }, usage: { completion_tokens: 108000, total_tokens: 108000 } } }]);
    expect(await g.query("cgt-1")).toEqual({
      status: "succeeded",
      videoUrl: `${BASE}/v1/async/assets/asset_x?signature=abc&expires=1`,
      usage: { completionTokens: 108000, totalTokens: 108000 },
    });
    stub([{ url: /tasks\/cgt-1$/, body: { id: "cgt-1", status: "failed", error: { code: "content_blocked", message: "敏感" } } }]);
    expect(await g.query("cgt-1")).toMatchObject({ status: "failed", error: expect.stringMatching(/content_blocked/) });
    stub([{ url: /tasks\/cgt-1$/, body: { id: "cgt-1", status: "cancelled" } }]);
    expect((await g.query("cgt-1")).status).toBe("failed");
  });
});

describe("AICloud MiniMax H3", () => {
  it("提交:/v3/minimax/video_generation,分辨率按能力表写法,读 data.task_id", async () => {
    const calls = stub([{ url: /\/v3\/minimax\/video_generation$/, method: "POST", body: { code: 0, data: { task_id: "media_1" } } }]);
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: H3 });
    const req = degradeVideoRequest({ prompt: "推镜", firstFrameImage: "https://x.test/f.jpg", durationSec: 6, resolution: "2k", ratio: "16:9" }, g.capabilities()).request;
    const { taskId } = await g.submit(req);
    expect(taskId).toBe("media_1");
    expect(calls[0]!.body).toEqual({
      model: H3,
      content: [{ type: "text", text: "推镜" }, { type: "image_url", image_url: { url: "https://x.test/f.jpg" }, role: "first_frame" }],
      resolution: "2K", ratio: "16:9", duration: 6, aigc_watermark: false,
    });
  });

  it("查询:envelope code=0 按 task.status;成功前媒体数组为空继续等;41001 判过期", async () => {
    const g = new AICloudVideoGenerator({ apiKey: "sk", model: H3 });
    const calls = stub([{ url: /task-result\?task_id=media_1$/, body: { code: 0, data: { task: { status: "TASK_STATUS_PROCESSING" }, videos: [] } } }]);
    expect(await g.query("media_1")).toEqual({ status: "processing" });
    expect(calls[0]!.url).toBe(`${BASE}/v1/async/task-result?task_id=media_1`);
    stub([{ url: /task-result/, body: { code: 0, data: { task: { status: "TASK_STATUS_SUCCEED" }, videos: [] } } }]);
    expect(await g.query("media_1")).toEqual({ status: "processing" });
    stub([{ url: /task-result/, body: { code: 0, data: { task: { status: "TASK_STATUS_SUCCEED" }, videos: [{ video_url: "https://cdn.test/v.mp4?sig=1", video_url_ttl: "86400" }] } } }]);
    expect(await g.query("media_1")).toEqual({ status: "succeeded", videoUrl: "https://cdn.test/v.mp4?sig=1", usage: undefined });
    stub([{ url: /task-result/, body: { code: 0, data: { task: { status: "TASK_STATUS_FAILED", reason: "provider_user_input" } } } }]);
    expect(await g.query("media_1")).toMatchObject({ status: "failed", error: expect.stringMatching(/provider_user_input/) });
    stub([{ url: /task-result/, body: { code: 41001, message: "task_expired", data: null } }]);
    expect(await g.query("media_1")).toMatchObject({ status: "failed", error: expect.stringMatching(/过期/) });
  });
});

describe("能力表与工厂", () => {
  it("Seedance 4–30 秒、三档分辨率、首帧强制 adaptive;H3 4–15 秒、768P/2K;都自带声音,只收公网链接", () => {
    const s = videoCapabilitiesOf("aicloud", SEEDANCE)!;
    expect(s).toMatchObject({ durationRange: { min: 4, max: 30 }, resolutions: ["480p", "720p", "1080p"], audio: true, framesForceAdaptiveRatio: true, imageInput: "publicUrl", subjectRefs: 30, refsExcludeFrames: true });
    const h = videoCapabilitiesOf("aicloud", H3)!;
    expect(h).toMatchObject({ durationRange: { min: 4, max: 15 }, resolutions: ["768P", "2K"], audio: true, imageInput: "publicUrl", subjectRefs: 9 });
    expect(videoCapabilitiesOf("aicloud", "vidu-q3")).toBeNull();
    expect(videoCapabilitiesOf("kling", "x")).toBeNull();
  });

  it("降级:首帧 + 固定比例在 Seedance 上改成 adaptive 并记录;时长 clamp 到区间", () => {
    const r = degradeVideoRequest({ prompt: "x", firstFrameImage: "https://x.test/a.jpg", ratio: "9:16", durationSec: 40 }, videoCapabilitiesOf("aicloud", SEEDANCE)!);
    expect(r.request).toMatchObject({ ratio: "adaptive", durationSec: 30, resolution: "720p" });
    expect(r.degradations.map((d) => d.field)).toEqual(["durationSec", "ratio"]);
  });

  it("工厂:aicloud 映射适配器;没适配的模型名明确报错", () => {
    expect(createVideoGenerator("aicloud", { apiKey: "sk", model: H3 })).toBeInstanceOf(AICloudVideoGenerator);
    expect(() => createVideoGenerator("aicloud", { apiKey: "sk", model: "vidu-q3" })).toThrow(/尚未适配/);
    expect(() => createVideoGenerator("aicloud")).toThrow(/需要配置/);
  });

  it("模型简称", () => {
    expect(videoModelLabel(SEEDANCE)).toBe("Seedance 2.5");
    expect(videoModelLabel(H3)).toBe("MiniMax H3");
    expect(videoModelLabel("MiniMax-Hailuo-2.3")).toBe("Hailuo 2.3");
    expect(videoModelLabel("custom-x")).toBe("custom-x");
  });
});

describe("AICloud MiniMax-H3-Image 出图", () => {
  const H3I = "MiniMax-H3-Image";
  const IMG = "https://token.example/v1";

  it("文生图:发到 {根}/v1/images/generations,size 用小写 x,出 jpeg;取 data[0].url", async () => {
    const calls = stub([{ url: /\/v1\/images\/generations$/, method: "POST", body: { data: [{ url: "https://cdn.example/a.jpg?sig=1", size: "1536x1024" }], usage: { generated_images: 1 } } }]);
    const g = new AICloudImageGenerator({ apiKey: "sk-i", baseUrl: IMG, model: H3I });
    const out = await g.generate({ prompt: "元宵灯楼", width: 1536, height: 1024 });
    expect(out).toEqual({ images: [{ url: "https://cdn.example/a.jpg?sig=1" }] });
    expect(calls[0]!.url).toBe("https://token.example/v1/images/generations");
    expect(calls[0]!.auth).toBe("Bearer sk-i");
    expect(calls[0]!.body).toEqual({ model: H3I, prompt: "元宵灯楼", size: "1536x1024", output_format: "jpeg" });
  });

  it("带人物参考:走 /v1/images/edits,参考图(data URL)放 images,提示词点名 <Picture 1>", async () => {
    const calls = stub([{ url: /\/v1\/images\/edits$/, method: "POST", body: { data: [{ url: "https://cdn.example/b.jpg" }] } }]);
    const g = new AICloudImageGenerator({ apiKey: "sk-i", baseUrl: IMG, model: H3I });
    await g.generate({ prompt: "阿兄站在灯下", width: 1536, height: 1024, subjectRefDataUrl: "data:image/png;base64,AAAA" });
    expect(calls[0]!.url).toBe("https://token.example/v1/images/edits");
    expect(calls[0]!.body).toMatchObject({ images: [{ image_url: "data:image/png;base64,AAAA" }], size: "1536x1024" });
    expect(String(calls[0]!.body!.prompt)).toMatch(/^以 <Picture 1> 中的人物为主体参考.*阿兄站在灯下$/);
  });

  it("失败:HTTP 错误、200 里的 error、data[0].error 都报出来;没有链接返回空(由调用方判失败)", async () => {
    const g = new AICloudImageGenerator({ apiKey: "sk-i", baseUrl: IMG, model: H3I });
    stub([{ url: /generations$/, status: 400, body: { error: { code: "invalid_size", message: "size 和 aspect_ratio 不能同时传" } } }]);
    await expect(g.generate({ prompt: "x" })).rejects.toThrow("AICloud H3 出图 400: invalid_size: size 和 aspect_ratio 不能同时传");
    stub([{ url: /generations$/, body: { error: { code: "upstream_error", message: "上游超时" } } }]);
    await expect(g.generate({ prompt: "x" })).rejects.toThrow("AICloud H3 出图: upstream_error: 上游超时");
    stub([{ url: /generations$/, body: { data: [{ error: { code: "content_filter", message: "内容不合规" } }] } }]);
    await expect(g.generate({ prompt: "x" })).rejects.toThrow("AICloud H3 出图失败: content_filter: 内容不合规");
    stub([{ url: /generations$/, body: { data: [] } }]);
    await expect(g.generate({ prompt: "x" })).resolves.toEqual({ images: [] });
  });

  it("尺寸:够大的原样;太小按比例放大到 655,360 像素以上;宽高比夹在 1:3 到 3:1", () => {
    expect(h3ImageSize(1536, 1024)).toBe("1536x1024");
    expect(h3ImageSize()).toBe("1024x1024");
    const [w, h] = h3ImageSize(512, 512).split("x").map(Number);
    expect(w! * h!).toBeGreaterThanOrEqual(655_360);
    expect(w).toBe(h);
    expect(h3ImageSize(3000, 500)).toBe("3000x1000");
  });

  it("能力与工厂:只认 MiniMax-H3-Image;别的 aicloud 模型不能出图", () => {
    expect(imageCapabilitiesOf("aicloud", H3I)).toEqual({ subjectRefs: 1, maxPromptChars: 2000 });
    expect(imageCapabilitiesOf("aicloud", "doubao-seedance-2-5-260628")).toBeNull();
    expect(imageCapabilitiesOf("minimax", "image-01")).toEqual({ subjectRefs: 1, maxPromptChars: 2000 });
    expect(createImageGenerator("aicloud", { apiKey: "k", model: H3I })).toBeInstanceOf(AICloudImageGenerator);
    expect(() => createImageGenerator("aicloud", { apiKey: "k", model: "MiniMax-H3" })).toThrow(/尚未适配/);
    // 提示词超长按 2000 字截断(参数级降级)
    const d = degradeImageRequest({ prompt: "字".repeat(2100) }, imageCapabilitiesOf("aicloud", H3I)!);
    expect(d.request.prompt).toHaveLength(2000);
  });
});
