import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo, Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import postgres from "postgres";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";

/**
 * 视频首帧图(ADR-070):上传并选用的拍视频由工具箱服务截出第一帧,挂到资产的 poster 槽位;
 * 分镜缩略图改用它(不再是另行生成的 AI 首帧图),发布包带上它且能过文件清单核对。
 * 需要本机 ffmpeg(工具箱镜像里有);没有时跳过。
 */
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

/** 首帧纯红、随后纯蓝的 H.264 小视频 */
function redThenBlueMp4(): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "poster-"));
  const file = join(dir, "v.mp4");
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=320x180:d=0.04",
    "-f", "lavfi", "-i", "color=blue:s=320x180:d=1", "-filter_complex", "[0][1]concat=n=2:v=1",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return readFileSync(file);
}

function multipart(parts: Array<{ filename: string; type: string; data: Buffer }>) {
  const boundary = "----actiwaveBoundaryPoster";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${p.filename}"\r\ncontent-type: ${p.type}\r\n\r\n`));
    chunks.push(p.data, Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe.skipIf(!hasFfmpeg)("视频首帧图 e2e(ADR-070)", () => {
  let app: NestFastifyApplication;
  let toolbox: Server;
  let auth: { authorization: string };
  let projectId: string;
  let shotSlug: string;
  let videoId: string;

  beforeAll(async () => {
    await truncateUsers();
    // 工具箱服务在进程内起一份,读同一个测试存储目录;config 在 import 时读环境变量,所以先设再动态 import
    const { createApp: createToolbox } = await import("../../toolbox/server.mjs");
    toolbox = createToolbox({ root: process.env.STORAGE_DIR }).listen(0);
    await new Promise((r) => toolbox.once("listening", r));
    process.env.TOOLBOX_URL = `http://127.0.0.1:${(toolbox.address() as AddressInfo).port}`;
    const { createTestApp } = await import("./app");
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
    toolbox?.close();
  });

  const playShot = async () => {
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(play.statusCode).toBe(200);
    return play.json().shots[shotSlug] as { thumbUrl?: string };
  };

  it("前置:作品 + 开场分镜 + 结局", async () => {
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("poster"), password: "password123" } });
    auth = { authorization: `Bearer ${reg.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: auth });
    projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: auth, payload: { title: "首帧作品" } })).json().id;
    shotSlug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "雨夜" } })).json().id;
    const end = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "天亮" } });
    const graph = {
      nodes: [{ id: "n_start", kind: "start" }, { id: "n_open", kind: "shot", shot: shotSlug }, { id: "n_end", kind: "ending", shot: end.json().id }],
      edges: [{ from: "n_start", to: "n_open" }, { from: "n_open", to: "n_end" }],
    };
    const save = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: auth, payload: { graph, baseVersion: 0 } }));
    expect(save.statusCode).toBe(200);
  });

  it("上传视频后后台截出首帧,选为拍视频后分镜缩略图就是它", async () => {
    const { payload, headers } = multipart([{ filename: "开场.mp4", type: "video/mp4", data: redThenBlueMp4() }]);
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/upload`, headers: { ...auth, ...headers }, payload });
    expect(res.statusCode).toBe(201);
    videoId = res.json().files[0].assetId;

    const shot = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth })).json().shot;
    const patch = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth, payload: { beats: [{ ...shot.beats[0], video: { assetId: videoId } }] } }));
    expect(patch.statusCode).toBe(200);

    let thumb: string | undefined;
    for (let i = 0; i < 50 && !thumb; i++) {
      thumb = (await playShot()).thumbUrl;
      if (!thumb) await new Promise((r) => setTimeout(r, 100));
    }
    expect(thumb).toMatch(new RegExp(`^/api/files/${projectId}/posters/${videoId}-[0-9a-f]{12}\\.jpg$`));
    const img = await app.inject({ method: "GET", url: thumb! });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/jpeg");
    // 截到的是第一帧(红),不是后面的蓝
    const px = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "jpeg_pipe", "-i", "pipe:0", "-vf", "crop=2:2:160:90", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: img.rawPayload });
    expect(px.stdout[0]).toBeGreaterThan(200);
    expect(px.stdout[2]).toBeLessThan(60);

    // 资产库里视频本体地址不受 poster 槽位影响
    const files = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/assets/files?kind=video`, headers: auth });
    expect(files.json().files.find((f: { assetId: string }) => f.assetId === videoId).url).toMatch(/\.mp4$/);
  });

  it("发布:包里分镜缩略图是视频首帧图,并且登记进发布文件清单", async () => {
    const thumb = (await playShot()).thumbUrl;
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: auth, payload: {} }));
    expect(pub.statusCode).toBe(201);
    // 作品默认私有,直接读版本行:包里的缩略图与清单里的文件
    const pg = postgres(process.env.DATABASE_URL!, { max: 1 });
    try {
      const [v] = await pg`select bundle, file_manifest from c_project_versions where project_id = ${projectId} and version = 1`;
      expect(v!.bundle.shots[shotSlug].thumbUrl).toBe(thumb);
      expect(v!.file_manifest.some((f: { url: string; mime: string }) => f.url === thumb && f.mime === "image/jpeg")).toBe(true);
    } finally {
      await pg.end();
    }
  });

  it("拍上明确不放视频(video=null):缩略图不再用那段视频的首帧", async () => {
    const shot = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth })).json().shot;
    await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shotSlug}`, headers: auth, payload: { beats: [{ ...shot.beats[0], video: null }] } }));
    expect((await playShot()).thumbUrl).toBeUndefined();
  });
});
