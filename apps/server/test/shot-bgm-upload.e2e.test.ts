import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot, opsProblems } from "./helpers";

/**
 * 分镜 BGM(整改计划 1.1):上传收 mp3/m4a/ogg 并按文件头核对;
 * 分镜 bgm 引用须为本作品已就绪的音频(兼容早期 MP4 封装);试玩包带 bgmUrl。
 */
let app: NestFastifyApplication;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

/** 最小 MP4 头:ftyp 盒 + 一段带采样描述四字码的伪 moov(只供头部检查) */
function fakeMp4(codec: "avc1" | "hvc1"): Buffer {
  return Buffer.concat([
    Buffer.from([0, 0, 0, 24]),
    Buffer.from("ftypisom", "latin1"),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from("isomiso2", "latin1"),
    Buffer.from([0, 0, 0, 16]),
    Buffer.from(`moov....${codec}`, "latin1"),
  ]);
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function multipart(parts: Array<{ filename: string; type: string; data: Buffer }>) {
  const boundary = "----actiwaveBoundaryAudio";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${p.filename}"\r\ncontent-type: ${p.type}\r\n\r\n`));
    chunks.push(p.data, Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** 最小音频头(只供头部检查) */
const MP3_ID3 = Buffer.concat([Buffer.from("ID3", "latin1"), Buffer.alloc(29, 0)]);
const MP3_SYNC = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(28, 0)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypM4A ", "latin1"), Buffer.alloc(12, 0), Buffer.from("moov....mp4a", "latin1")]);
const OGG = Buffer.concat([Buffer.from("OggS", "latin1"), Buffer.alloc(28, 0)]);

describe("分镜 BGM e2e(整改计划 1.1)", () => {
  let auth: { authorization: string };
  let otherAuth: { authorization: string };
  let projectId: string;
  let otherProjectId: string;
  let shotSlug: string;
  let bgmId: string;
  let bgmUrl: string;
  let imageId: string;
  let foreignBgmId: string;

  const upload = (pid: string, h: { authorization: string }, parts: Parameters<typeof multipart>[0]) => {
    const { payload, headers } = multipart(parts);
    return app.inject({ method: "POST", url: `/api/creator/projects/${pid}/assets/upload`, headers: { ...h, ...headers }, payload });
  };
  const patchBgm = async (bgm: unknown, opts?: { strict?: boolean }) =>
    saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth, payload: { bgm } }, opts);

  it("前置:两位创作者各一部作品 + 分镜", async () => {
    for (const [i, name] of [uniqueUsername("amaker"), uniqueUsername("aother")].entries()) {
      const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: name, password: "password123" } });
      const h = { authorization: `Bearer ${reg.json().accessToken}` };
      await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: h });
      const created = await app.inject({ method: "POST", url: "/api/creator/projects", headers: h, payload: { title: `配乐作品${i}` } });
      if (i === 0) { auth = h; projectId = created.json().id; } else { otherAuth = h; otherProjectId = created.json().id; }
    }
    const shot = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "深海" } });
    shotSlug = shot.json().id;
    const end = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "黎明" } });
    const graph = {
      nodes: [
        { id: "n_start", kind: "start" },
        { id: "n_open", kind: "shot", shot: shotSlug },
        { id: "n_end", kind: "ending", shot: end.json().id },
      ],
      edges: [{ from: "n_start", to: "n_open" }, { from: "n_open", to: "n_end" }],
    };
    const save = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: auth, payload: { graph, baseVersion: 0 } }));
    expect(save.statusCode).toBe(200);
  });

  it("mp3(ID3 / 帧同步)、m4a、ogg → 201,kind=audio 且可直出", async () => {
    const res = await upload(projectId, auth, [
      { filename: "深海主题.mp3", type: "audio/mpeg", data: MP3_ID3 },
      { filename: "无标签.mp3", type: "audio/mpeg", data: MP3_SYNC },
      { filename: "黎明.m4a", type: "audio/x-m4a", data: M4A },
      { filename: "环境.ogg", type: "audio/ogg", data: OGG },
    ]);
    expect(res.statusCode).toBe(201);
    const files = res.json().files;
    expect(files.map((f: { kind: string }) => f.kind)).toEqual(["audio", "audio", "audio", "audio"]);
    expect(files[0]).toMatchObject({ source: "upload", name: "深海主题" });
    bgmId = files[0].assetId;
    bgmUrl = files[0].url;
    const direct = await app.inject({ method: "GET", url: bgmUrl });
    expect(direct.statusCode).toBe(200);
    expect(direct.headers["content-type"]).toBe("audio/mpeg");

    const img = await upload(projectId, auth, [{ filename: "frame.png", type: "image/png", data: PNG }]);
    imageId = img.json().files[0].assetId;
    const foreign = await upload(otherProjectId, otherAuth, [{ filename: "x.mp3", type: "audio/mpeg", data: MP3_ID3 }]);
    foreignBgmId = foreign.json().files[0].assetId;
  });

  it("内容与格式不符 → 400;音频超过 20MB → 413", async () => {
    const fake = await upload(projectId, auth, [{ filename: "假的.mp3", type: "audio/mpeg", data: Buffer.from("not an mp3 file at all", "latin1") }]);
    expect(fake.statusCode).toBe(400);
    expect(fake.json().message).toContain("MP3");
    const m4aAsOgg = await upload(projectId, auth, [{ filename: "错.ogg", type: "audio/ogg", data: M4A }]);
    expect(m4aAsOgg.statusCode).toBe(400);
    const big = await upload(projectId, auth, [{ filename: "长.mp3", type: "audio/mpeg", data: Buffer.concat([MP3_ID3, Buffer.alloc(21 * 1024 * 1024, 0)]) }]);
    expect(big.statusCode).toBe(413);
  });

  it("分镜 bgm 引用:他人音频 / 图片 → 400;本作品音频 → 200,试玩数据带 bgmUrl", async () => {
    expect(opsProblems(await patchBgm({ asset: { assetId: foreignBgmId } }, { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    expect(opsProblems(await patchBgm({ asset: { assetId: imageId } }, { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    const ok = await patchBgm({ asset: { assetId: bgmId } });
    expect(ok.statusCode).toBe(200);
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(play.statusCode).toBe(200);
    expect(JSON.stringify(play.json())).toContain(bgmUrl);
  });

  it("清除 bgm 后试玩数据不再带该音频", async () => {
    expect((await patchBgm({})).statusCode).toBe(200);
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(JSON.stringify(play.json())).not.toContain(bgmUrl);
  });

  it("一拍的声音(ADR-104):他人音频 / 图片被拒;本作品音频和关掉视频原声进试玩数据,不带素材引用;去掉后都没有了", async () => {
    const url = `/api/creator/projects/${projectId}/shots/${shotSlug}`;
    const beat = { id: "beat_sound", description: "他翻开报纸", durationMs: 3000 };
    const save = (extra: Record<string, unknown>, opts?: { strict?: boolean }) => saveShot(app, { url, headers: auth, payload: { beats: [{ ...beat, ...extra }] } }, opts);
    expect((await save({})).statusCode).toBe(200);
    for (const assetId of [foreignBgmId, imageId]) {
      expect(opsProblems(await save({ sound: { assetId } }, { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    }
    expect((await save({ sound: { assetId: bgmId }, videoMuted: true })).statusCode).toBe(200);
    const beatOf = async () => {
      const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
      const find = (v: unknown): Record<string, unknown> | undefined => {
        if (!v || typeof v !== "object") return undefined;
        if ((v as { id?: unknown }).id === beat.id) return v as Record<string, unknown>;
        for (const x of Object.values(v)) { const hit = find(x); if (hit) return hit; }
        return undefined;
      };
      return find(play.json())!;
    };
    const on = await beatOf();
    expect(on).toMatchObject({ soundUrl: bgmUrl, videoMuted: true });
    expect(on).not.toHaveProperty("sound");
    expect((await save({ sound: undefined, videoMuted: undefined })).statusCode).toBe(200);
    const off = await beatOf();
    expect(off).not.toHaveProperty("soundUrl");
    expect(off).not.toHaveProperty("videoMuted");
  });
});
