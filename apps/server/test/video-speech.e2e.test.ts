import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo, Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import postgres from "postgres";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot } from "./helpers";

/**
 * 台词跟着视频里的人声换句(ADR-101):上传的视频由工具箱听写,结果挂到资产的 speech 槽位;
 * 试玩包和发布包里有台词的拍带上每句开始的时间,台词改了按新台词重新对,不用重听。
 * 听写模型不在测试里跑,工具箱收到的声音和返回的字是真走一遍的。需要本机 ffmpeg;没有时跳过。
 */
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

/** 2 秒的小视频;sound 为 false 时没有音轨 */
function clip(sound: boolean): Buffer {
  const file = join(mkdtempSync(join(tmpdir(), "speech-")), "v.mp4");
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=blue:s=320x180:d=2",
    ...(sound ? ["-f", "lavfi", "-i", "sine=440:d=2", "-c:a", "aac"] : []),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return readFileSync(file);
}

function multipart(filename: string, data: Buffer) {
  const boundary = "----actiwaveBoundarySpeech";
  return {
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${filename}"\r\ncontent-type: video/mp4\r\n\r\n`),
      data, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

/** 视频里说「不是一头鲸」(0.2 秒起)和「那就命名」(1.2 秒起) */
const HEARD = { ms: 2000, tokens: [["不", 200], ["是", 300], ["一", 400], ["头", 500], ["鲸", 600], ["那", 1200], ["就", 1300], ["命", 1400], ["名", 1500]] };

describe.skipIf(!hasFfmpeg)("视频听写与台词换句 e2e(ADR-101)", () => {
  let app: NestFastifyApplication;
  let toolbox: Server;
  let auth: { authorization: string };
  let projectId: string;
  let shotSlug: string;
  let heard = 0;

  beforeAll(async () => {
    await truncateUsers();
    const { createApp: createToolbox } = await import("../../toolbox/server.mjs");
    toolbox = createToolbox({
      root: process.env.STORAGE_DIR,
      transcribe: async (pcm: Buffer) => {
        heard++;
        expect(pcm.length / 2 / 16000).toBeCloseTo(2, 0);
        return Buffer.from(JSON.stringify(HEARD));
      },
    }).listen(0);
    await new Promise((r) => toolbox.once("listening", r));
    process.env.TOOLBOX_URL = `http://127.0.0.1:${(toolbox.address() as AddressInfo).port}`;
    const { createTestApp } = await import("./app");
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
    toolbox?.close();
  });

  const shotUrl = () => `/api/creator/projects/${projectId}/shots/${shotSlug}`;
  const readBeat = async () => (await app.inject({ method: "GET", url: shotUrl(), headers: auth })).json().shot.beats[0];
  const playBeat = async () => {
    const play = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth });
    expect(play.statusCode).toBe(200);
    return play.json().shots[shotSlug].beats[0] as { videoUrl?: string; lineCues?: number[] };
  };
  const upload = async (name: string, sound: boolean) => {
    const { payload, headers } = multipart(name, clip(sound));
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/upload`, headers: { ...auth, ...headers }, payload });
    expect(res.statusCode).toBe(201);
    return res.json().files[0].assetId as string;
  };
  const saveBeat = async (patch: Record<string, unknown>) => {
    const res = await saveShot(app, { url: shotUrl(), headers: auth, payload: { beats: [{ ...(await readBeat()), ...patch }] } });
    expect(res.statusCode).toBe(200);
  };
  const line = (text: string) => ({ speaker: "军官", text });

  it("前置:作品 + 开场分镜 + 结局", async () => {
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("speech"), password: "password123" } });
    auth = { authorization: `Bearer ${reg.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: auth });
    projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: auth, payload: { title: "听写作品" } })).json().id;
    shotSlug = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "沙龙" } })).json().id;
    const end = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "天亮" } });
    const graph = {
      nodes: [{ id: "n_start", kind: "start" }, { id: "n_open", kind: "shot", shot: shotSlug }, { id: "n_end", kind: "ending", shot: end.json().id }],
      edges: [{ from: "n_start", to: "n_open" }, { from: "n_open", to: "n_end" }],
    };
    const save = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: auth, payload: { graph, baseVersion: 0 } }));
    expect(save.statusCode).toBe(200);
  });

  it("上传后后台听写,试玩包里的拍带上每句开始的时间", async () => {
    await saveBeat({ video: { assetId: await upload("说话.mp4", true) }, dialogue: [line("不是一头鲸。"), line("那就命名。")] });
    let cues: number[] | undefined;
    for (let i = 0; i < 50 && !cues; i++) {
      cues = (await playBeat()).lineCues;
      if (!cues) await new Promise((r) => setTimeout(r, 100));
    }
    expect(cues).toEqual([200, 1200]);
  });

  it("改了台词按新台词重新对,不重听;对不上就没有时间", async () => {
    const before = heard;
    await saveBeat({ dialogue: [line("那就命名!")] });
    expect((await playBeat()).lineCues).toEqual([1200]);
    await saveBeat({ dialogue: [line("今晚的月色真美。"), line("我们回家吧。")] });
    expect((await playBeat()).lineCues).toBeUndefined();
    expect(heard).toBe(before);
  });

  it("发布会等听写做完,发布包带上时间", async () => {
    await saveBeat({ video: { assetId: await upload("说话二.mp4", true) }, dialogue: [line("不是一头鲸。"), line("那就命名。")] });
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: auth, payload: {} }));
    expect(pub.statusCode).toBe(201);
    const pg = postgres(process.env.DATABASE_URL!, { max: 1 });
    try {
      const [v] = await pg`select bundle from c_project_versions where project_id = ${projectId} and version = 1`;
      expect(v!.bundle.shots[shotSlug].beats[0].lineCues).toEqual([200, 1200]);
    } finally {
      await pg.end();
    }
  });

  it("没有声音的视频不听写,拍上没有时间", async () => {
    const before = heard;
    await saveBeat({ video: { assetId: await upload("无声.mp4", false) } });
    for (let i = 0; i < 5; i++) {
      expect((await playBeat()).lineCues).toBeUndefined();
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(heard).toBe(before);
  });
});
