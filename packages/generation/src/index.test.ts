import { describe, expect, it, vi, afterEach } from "vitest";
import {
  MockImageGenerator,
  MiniMaxImageGenerator,
  MockVideoGenerator,
  MiniMaxVideoGenerator,
  createImageGenerator,
  createVideoGenerator,
  createSpeechGenerator,
  parseVoiceRef,
  degradeImageRequest,
  degradeVideoRequest,
  snapVideoDuration,
  supportsRequest,
  type VideoCapabilities,
} from "./index";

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
  const { taskId } = await g.submit({ prompt: "运镜", firstFrameImage: "data:image/jpeg;base64,AA", durationSec: 10 });
  expect(taskId).toBe("t-123");
  expect(calls[0]!.body).toMatchObject({
    model: "MiniMax-Hailuo-2.3",
    prompt: "运镜",
    first_frame_image: "data:image/jpeg;base64,AA",
    duration: 10,
  });
});

it("MiniMaxVideoGenerator:refImages 映射 subject_reference(ADR-029,S2V-01;字段是 image 数组)", async () => {
  const calls = videoFetchStub([
    { url: /\/video_generation$/, body: { task_id: "t-200", base_resp: { status_code: 0, status_msg: "success" } } },
  ]);
  const g = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "S2V-01" });
  const { taskId } = await g.submit({ prompt: "人物转身", refImages: ["data:image/jpeg;base64,CC"] });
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

// ---------- 标准化能力声明与降级引擎(ADR-030) ----------

/** 快换单值断言能力表关键字段 */
function expectCaps(caps: VideoCapabilities, pick: Partial<VideoCapabilities>) {
  for (const [k, v] of Object.entries(pick)) expect(caps[k as keyof VideoCapabilities]).toEqual(v);
}

it("MiniMax 能力表:S2V-01 仅主体参考、仅 6s;Hailuo-02 有尾帧;默认(Hailuo-2.3/未知)仅首帧", () => {
  const s2v = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "S2V-01" }).capabilities();
  expectCaps(s2v, { firstFrame: false, lastFrame: false, subjectRefs: 1, durations: [6], resolutions: ["720p"], audio: false });
  const h02 = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "MiniMax-Hailuo-02" }).capabilities();
  expectCaps(h02, { firstFrame: true, lastFrame: true, subjectRefs: 0, durations: [6, 10] });
  const def = new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "MiniMax-Hailuo-2.3" }).capabilities();
  expectCaps(def, { firstFrame: true, lastFrame: false, subjectRefs: 0, durations: [6, 10], resolutions: ["768p", "1080p"] });
  // 缺省与未知模型名都按最保守的默认表(不虚报能力)
  expect(new MiniMaxVideoGenerator({ apiKey: "sk-test" }).capabilities()).toEqual(def);
  expect(new MiniMaxVideoGenerator({ apiKey: "sk-test", model: "Something-New" }).capabilities()).toEqual(def);
  // 全能(区间+互斥)形态的模型由后续 H3 适配声明,当前表不覆盖
  expectCaps(new MockVideoGenerator().capabilities(), { firstFrame: true, lastFrame: true, subjectRefs: 99, refsExcludeFrames: false, audio: true });
});

const HAILUO_23_CAPS = new MiniMaxVideoGenerator({ apiKey: "sk" }).capabilities();
const S2V_CAPS = new MiniMaxVideoGenerator({ apiKey: "sk", model: "S2V-01" }).capabilities();

it("降级:模型不支持主体参考 → fatal(语义级,不静默丢人脸参考)", () => {
  const r = degradeVideoRequest({ prompt: "x", refImages: ["data:image/jpeg;base64,AA"] }, HAILUO_23_CAPS, { model: "MiniMax-Hailuo-2.3" });
  expect(r.fatal).toMatch(/MiniMax-Hailuo-2.3 不支持人物主体参考/);
  expect(r.fatal).toMatch(/admin \/admin\/llm/);
  expect(r.degradations).toHaveLength(0);
});

it("降级:参考与首尾帧互斥的模型 → fatal", () => {
  const caps: VideoCapabilities = { ...HAILUO_23_CAPS, subjectRefs: 9, refsExcludeFrames: true };
  const r = degradeVideoRequest({ prompt: "x", refImages: ["data:;base64,A"], firstFrameImage: "data:;base64,B" }, caps, { model: "H3" });
  expect(r.fatal).toMatch(/互斥/);
});

it("降级:参考图超额自动截断并记录", () => {
  const caps: VideoCapabilities = { ...HAILUO_23_CAPS, subjectRefs: 1 };
  const r = degradeVideoRequest({ prompt: "x", refImages: ["data:;base64,A", "data:;base64,B", "data:;base64,C"] }, caps);
  expect(r.fatal).toBeUndefined();
  expect(r.request.refImages).toHaveLength(1);
  expect(r.degradations).toEqual([{ field: "refImages", from: "3 张", to: "1 张(超出模型上限)" }]);
});

it("降级:S2V 不收首/尾帧 → 丢弃并记录;时长 10s → 就近 6s", () => {
  const r = degradeVideoRequest(
    { prompt: "x", firstFrameImage: "data:;base64,F", lastFrameImage: "data:;base64,L", refImages: ["data:;base64,R"], durationSec: 10 },
    S2V_CAPS,
  );
  expect(r.fatal).toBeUndefined();
  expect(r.request.firstFrameImage).toBeUndefined();
  expect(r.request.lastFrameImage).toBeUndefined();
  expect(r.request.durationSec).toBe(6);
  expect(r.degradations.map((d) => d.field)).toEqual(["firstFrameImage", "lastFrameImage", "durationSec"]);
  expect(r.degradations[2]).toEqual({ field: "durationSec", from: "10s", to: "6s" });
});

it("降级:区间时长模型 clamp 进区间;离散档平手取小(省钱)", () => {
  const rangeCaps: VideoCapabilities = { ...HAILUO_23_CAPS, durations: [], durationRange: { min: 4, max: 15 } };
  expect(degradeVideoRequest({ prompt: "x", durationSec: 3 }, rangeCaps).request.durationSec).toBe(4);
  expect(degradeVideoRequest({ prompt: "x", durationSec: 18 }, rangeCaps).request.durationSec).toBe(15);
  expect(degradeVideoRequest({ prompt: "x", durationSec: 8 }, rangeCaps).degradations).toHaveLength(0);
  // 离散档平手取小(省钱):8 距 [6,10] 等距 → 6(直接用 Hailuo-2.3 默认表)
  expect(degradeVideoRequest({ prompt: "x", durationSec: 8 }, HAILUO_23_CAPS).request.durationSec).toBe(6);
});

it("降级:提示词超长截断;不支持的分辨率/音频丢弃并记录", () => {
  const r = degradeVideoRequest(
    { prompt: "长".repeat(2500), resolution: "4k", generateAudio: true },
    HAILUO_23_CAPS,
  );
  expect(r.request.prompt).toHaveLength(2000);
  expect(r.request.resolution).toBeUndefined();
  expect(r.request.generateAudio).toBeUndefined();
  expect(r.degradations.map((d) => d.field)).toEqual(["prompt", "resolution", "generateAudio"]);
});

it("降级:能力全匹配时原样通过,零记录", () => {
  const req = { prompt: "运镜", firstFrameImage: "data:;base64,A", durationSec: 6 };
  const r = degradeVideoRequest(req, HAILUO_23_CAPS);
  expect(r.request).toEqual(req);
  expect(r.degradations).toHaveLength(0);
  expect(r.fatal).toBeUndefined();
});

it("只用提示词生成(ADR-078):能力表声明;不能文生的模型收到不带图的请求 → fatal", () => {
  expect(HAILUO_23_CAPS.textOnly).toBe(true);
  expect(S2V_CAPS.textOnly).toBe(false);
  expect(new MiniMaxVideoGenerator({ apiKey: "sk", model: "MiniMax-Hailuo-02" }).capabilities().textOnly).toBe(true);
  expect(new MockVideoGenerator().capabilities().textOnly).toBe(true);
  expect(degradeVideoRequest({ prompt: "x" }, HAILUO_23_CAPS).fatal).toBeUndefined();
  const r = degradeVideoRequest({ prompt: "x" }, S2V_CAPS, { model: "S2V-01" });
  expect(r.fatal).toMatch(/S2V-01 不能只用提示词生成/);
  // 降级丢掉唯一的首帧之后同样不带图:按丢图之后的请求判断
  expect(degradeVideoRequest({ prompt: "x", firstFrameImage: "data:;base64,F" }, S2V_CAPS).fatal).toMatch(/不能只用提示词生成/);
});

it("没有首帧时明确按 16:9 出片(ADR-030 修订);有首帧时照旧", () => {
  const caps: VideoCapabilities = { ...HAILUO_23_CAPS, ratios: ["16:9", "9:16"], subjectRefs: 9, refsExcludeFrames: true };
  expect(degradeVideoRequest({ prompt: "x" }, caps).request.ratio).toBe("16:9");
  expect(degradeVideoRequest({ prompt: "x", ratio: "adaptive" }, caps).request.ratio).toBe("16:9");
  expect(degradeVideoRequest({ prompt: "x", refImages: ["https://a/r.png"] }, caps).request.ratio).toBe("16:9");
  const asked = degradeVideoRequest({ prompt: "x", ratio: "9:16" }, caps);
  expect(asked.request.ratio).toBe("16:9");
  expect(asked.degradations).toEqual([{ field: "ratio", from: "9:16", to: "16:9(没有首帧时统一横屏)" }]);
  expect(degradeVideoRequest({ prompt: "x", firstFrameImage: "https://a/f.png", ratio: "adaptive" }, caps).request.ratio).toBe("adaptive");
  expect(degradeVideoRequest({ prompt: "x", firstFrameImage: "https://a/f.png" }, caps).request.ratio).toBeUndefined();
  // 不能指定比例的模型(海螺):不传,渠道按自己的缺省
  expect(degradeVideoRequest({ prompt: "x" }, HAILUO_23_CAPS).request.ratio).toBeUndefined();
});

it("生成时长按模型范围取整:整秒、离散档就近、区间 clamp,服务端与 worker 同一份算法", () => {
  const rangeCaps: VideoCapabilities = { ...HAILUO_23_CAPS, durations: [], durationRange: { min: 4, max: 15 } };
  expect(snapVideoDuration(7.4, rangeCaps)).toBe(7);
  expect(snapVideoDuration(2.2, rangeCaps)).toBe(4);
  expect(snapVideoDuration(45, rangeCaps)).toBe(15);
  expect(snapVideoDuration(8, HAILUO_23_CAPS)).toBe(6);
  expect(snapVideoDuration(9, HAILUO_23_CAPS)).toBe(10);
  expect(snapVideoDuration(0.3, { ...HAILUO_23_CAPS, durations: [] })).toBe(1);
});

it("工厂:minimax/mock 正确映射,未知类型显式抛错", () => {
  expect(createVideoGenerator("minimax", { apiKey: "sk" })).toBeInstanceOf(MiniMaxVideoGenerator);
  expect(createVideoGenerator("mock")).toBeInstanceOf(MockVideoGenerator);
  expect(() => createVideoGenerator("kling")).toThrow(/未知视频渠道类型 "kling"/);
  expect(() => createVideoGenerator("minimax")).toThrow(/需要配置/);
});

// ---------- 图片能力声明与降级(ADR-031) ----------

it("图片能力表:image-01 家族支持单人物参考;Mock 全开", () => {
  expect(new MiniMaxImageGenerator({ apiKey: "sk" }).capabilities()).toEqual({ subjectRefs: 1, maxPromptChars: 2000 });
  expect(new MiniMaxImageGenerator({ apiKey: "sk", model: "Something-New" }).capabilities()).toEqual({ subjectRefs: 1, maxPromptChars: 2000 });
  expect(new MockImageGenerator().capabilities()).toEqual({ subjectRefs: 99, maxPromptChars: 100_000 });
});

it("图片降级:模型不支持人物参考图 → fatal(语义级,不静默丢定妆照参考)", () => {
  const caps = { subjectRefs: 0, maxPromptChars: 2000 };
  const r = degradeImageRequest({ prompt: "x", subjectRefDataUrl: "data:image/jpeg;base64,AA" }, caps, { model: "img-x" });
  expect(r.fatal).toMatch(/模型 img-x 不支持人物参考图/);
  expect(r.fatal).toMatch(/admin \/admin\/llm/);
  expect(r.degradations).toHaveLength(0);
});

it("图片降级:提示词超长截断;干净请求原样通过", () => {
  const caps = { subjectRefs: 1, maxPromptChars: 2000 };
  const r = degradeImageRequest({ prompt: "景".repeat(2500), subjectRefDataUrl: "data:;base64,A", width: 1024, height: 1536 }, caps);
  expect(r.request.prompt).toHaveLength(2000);
  expect(r.degradations).toEqual([{ field: "prompt", from: "2500 字", to: "截断至 2000 字" }]);
  const clean = { prompt: "雪夜长廊", subjectRefDataUrl: "data:;base64,A" };
  const pass = degradeImageRequest(clean, caps);
  expect(pass.request).toEqual(clean);
  expect(pass.degradations).toHaveLength(0);
  expect(pass.fatal).toBeUndefined();
});

it("图片工厂:minimax/mock 正确映射,未知类型显式抛错", () => {
  expect(createImageGenerator("minimax", { apiKey: "sk" })).toBeInstanceOf(MiniMaxImageGenerator);
  expect(createImageGenerator("mock")).toBeInstanceOf(MockImageGenerator);
  expect(() => createImageGenerator("doubao")).toThrow(/未知图片渠道类型 "doubao"/);
  expect(() => createImageGenerator("minimax")).toThrow(/需要配置/);
});

describe("语音合成(ADR-058)", () => {
  it("parseVoiceRef:只认带供应商前缀的音色 id,旧描述文字视为未设置", () => {
    expect(parseVoiceRef("minimax:female-shaonv")).toEqual({ provider: "minimax", voiceId: "female-shaonv" });
    expect(parseVoiceRef("低沉沙哑的中年男声")).toBeNull();
    expect(parseVoiceRef(undefined)).toBeNull();
  });

  it("MiniMax:请求 t2a_v2,hex 解码为字节,时长与计费字符取 extra_info", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ data: { audio: "fffb9064", status: 2 }, extra_info: { audio_length: 1830, usage_characters: 7 }, base_resp: { status_code: 0, status_msg: "success" } }));
    });
    try {
      const out = await createSpeechGenerator("minimax", { apiKey: "k", baseUrl: "https://api.minimax.cn/v1" }).synthesize({ text: "再拉最后一遍。", voiceId: "male-qn-qingse" });
      expect(calls[0]!.url).toBe("https://api.minimax.cn/v1/t2a_v2");
      expect(calls[0]!.body).toMatchObject({ model: "speech-02-hd", text: "再拉最后一遍。", output_format: "hex", voice_setting: { voice_id: "male-qn-qingse" }, audio_setting: { format: "mp3" } });
      expect([...out.audio]).toEqual([0xff, 0xfb, 0x90, 0x64]);
      expect(out).toMatchObject({ durationMs: 1830, characters: 7 });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("MiniMax:base_resp 非 0 抛错", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ base_resp: { status_code: 2013, status_msg: "invalid params" } })));
    try {
      await expect(createSpeechGenerator("minimax", { apiKey: "k" }).synthesize({ text: "a", voiceId: "x" })).rejects.toThrow("2013");
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("supportsRequest:渠道没收下请求时换下一个模型,只换到支持这次参数的(ADR-083)", () => {
  const seedance = ["aicloud", "doubao-seedance-2-5-260628"] as const;
  const h3 = ["aicloud", "MiniMax-H3"] as const;
  const hailuo = ["minimax", "MiniMax-Hailuo-2.3"] as const;

  it("视频:首尾帧、参考图、音频、时长、分辨率、画幅都要对得上", () => {
    const base = { prompt: "雾巷", durationSec: 6, resolution: "720p" };
    expect(supportsRequest("video", ...seedance, base)).toBe(true);
    expect(supportsRequest("video", ...hailuo, base)).toBe(false); // 海螺没有 720p
    expect(supportsRequest("video", ...hailuo, { ...base, resolution: "768p" })).toBe(true);
    expect(supportsRequest("video", ...hailuo, { ...base, resolution: "768p", lastFrameAssetId: "a" })).toBe(false); // 没有尾帧
    expect(supportsRequest("video", ...hailuo, { ...base, resolution: "768p", durationSec: 8 })).toBe(false); // 只有 6、10 秒
    expect(supportsRequest("video", ...seedance, { ...base, generateAudio: true })).toBe(true);
    expect(supportsRequest("video", ...h3, { prompt: "雾巷", durationSec: 6, generateAudio: true })).toBe(false); // H3 不出声音
    expect(supportsRequest("video", ...h3, { prompt: "雾巷", durationSec: 20 })).toBe(false); // 超出 4~15 秒
    expect(supportsRequest("video", ...seedance, { ...base, firstFrameAssetId: "a", refAssets: [{ assetId: "r" }] })).toBe(false); // 帧和参考图二选一
    expect(supportsRequest("video", ...seedance, { ...base, ratio: "2:1" })).toBe(false);
    expect(supportsRequest("video", "aicloud", "unknown-video", base)).toBe(false); // 能力表不认识
  });

  it("图片:能力表认识、参考图要有主体参考位、提示词不超长;配音只有 MiniMax 和 mock", () => {
    expect(supportsRequest("image", "aicloud", "MiniMax-H3-Image", { prompt: "巷口", referenceAssetId: "a" })).toBe(true);
    expect(supportsRequest("image", "aicloud", "MiniMax-H3-Image", { prompt: "巷".repeat(2001) })).toBe(false);
    expect(supportsRequest("image", "aicloud", "doubao-seedance-2-5-260628", { prompt: "巷口" })).toBe(false);
    expect(supportsRequest("audio", "minimax", "speech-2.6-hd", { text: "你好" })).toBe(true);
    expect(supportsRequest("audio", "aicloud", "speech", { text: "你好" })).toBe(false);
  });
});
