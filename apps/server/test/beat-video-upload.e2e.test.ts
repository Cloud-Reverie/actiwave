import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot, opsProblems } from "./helpers";

/**
 * 拍视频上传(ADR-050):MP4 只收 H.264;拍上 video 引用须为本作品已就绪已采纳的视频;
 * 试玩包优先用拍上引用,null 明确不放视频。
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
  const boundary = "----actiwaveBoundaryVideo";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${p.filename}"\r\ncontent-type: ${p.type}\r\n\r\n`));
    chunks.push(p.data, Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("拍视频上传 e2e(ADR-050)", () => {
  let auth: { authorization: string };
  let otherAuth: { authorization: string };
  let projectId: string;
  let otherProjectId: string;
  let shotSlug: string;
  let videoId: string;
  let videoUrl: string;
  let imageId: string;
  let foreignVideoId: string;

  const upload = (pid: string, h: { authorization: string }, parts: Parameters<typeof multipart>[0]) => {
    const { payload, headers } = multipart(parts);
    return app.inject({ method: "POST", url: `/api/creator/projects/${pid}/assets/upload`, headers: { ...h, ...headers }, payload });
  };
  const getShot = async () =>
    (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth })).json().shot;
  const patchBeats = async (beats: unknown[], opts?: { strict?: boolean }) =>
    saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth, payload: { beats } }, opts);

  it("前置:两位创作者各一部作品 + 分镜", async () => {
    for (const [i, name] of [uniqueUsername("vmaker"), uniqueUsername("vother")].entries()) {
      const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: name, password: "password123" } });
      const h = { authorization: `Bearer ${reg.json().accessToken}` };
      await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: h });
      const created = await app.inject({ method: "POST", url: "/api/creator/projects", headers: h, payload: { title: `视频作品${i}` } });
      if (i === 0) { auth = h; projectId = created.json().id; } else { otherAuth = h; otherProjectId = created.json().id; }
    }
    const shot = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "雨夜" } });
    expect(shot.statusCode).toBe(201);
    shotSlug = shot.json().id;
    const end = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "天亮" } });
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

  it("上传 H.264 MP4 → 201,kind=video 且可直出;HEVC → 400", async () => {
    const res = await upload(projectId, auth, [{ filename: "雨夜 开场.mp4", type: "video/mp4", data: fakeMp4("avc1") }]);
    expect(res.statusCode).toBe(201);
    const file = res.json().files[0];
    expect(file).toMatchObject({ kind: "video", source: "upload", name: "雨夜 开场" });
    videoId = file.assetId;
    videoUrl = file.url;
    const direct = await app.inject({ method: "GET", url: videoUrl });
    expect(direct.statusCode).toBe(200);
    expect(direct.headers["content-type"]).toBe("video/mp4");

    const hevc = await upload(projectId, auth, [{ filename: "hevc.mp4", type: "video/mp4", data: fakeMp4("hvc1") }]);
    expect(hevc.statusCode).toBe(400);
    expect(hevc.json().message).toContain("H.264");

    const img = await upload(projectId, auth, [{ filename: "frame.png", type: "image/png", data: PNG }]);
    imageId = img.json().files[0].assetId;
    const foreign = await upload(otherProjectId, otherAuth, [{ filename: "x.mp4", type: "video/mp4", data: fakeMp4("avc1") }]);
    foreignVideoId = foreign.json().files[0].assetId;
  });

  it("图片超过 10MB 仍拒(multipart 上限放宽到 80MB 不影响逐类型上限)", async () => {
    const res = await upload(projectId, auth, [{ filename: "big.png", type: "image/png", data: Buffer.alloc(11 * 1024 * 1024, 1) }]);
    expect(res.statusCode).toBe(413);
  });

  it("拍上引用:他人视频 / 图片资产 → 这个操作被拒;本作品视频 → 200,试玩数据带 videoUrl", async () => {
    const beat = (await getShot()).beats[0];
    expect(opsProblems(await patchBeats([{ ...beat, video: { assetId: foreignVideoId } }], { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    expect(opsProblems(await patchBeats([{ ...beat, video: { assetId: imageId } }], { strict: false }))).toEqual([expect.objectContaining({ status: "rejected", rule: "asset" })]);
    const ok = await patchBeats([{ ...beat, video: { assetId: videoId } }]);
    expect(ok.statusCode).toBe(200);
    expect((await getShot()).beats[0].video).toEqual({ assetId: videoId });

    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(play.statusCode).toBe(200);
    expect(JSON.stringify(play.json())).toContain(videoUrl);
  });

  it("video=null 明确不放视频:试玩数据里该拍无 videoUrl", async () => {
    const beat = (await getShot()).beats[0];
    expect((await patchBeats([{ ...beat, video: null }])).statusCode).toBe(200);
    expect((await getShot()).beats[0].video).toBeNull();
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(play.statusCode).toBe(200);
    expect(JSON.stringify(play.json())).not.toContain(videoUrl);
  });
});
