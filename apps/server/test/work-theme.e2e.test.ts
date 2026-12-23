import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import postgres from "postgres";
import { createTestApp } from "./app";
import { assertTestDatabase } from "./database-safety";
import { freshEditRequest, truncateUsers, uniqueUsername, saveShot } from "./helpers";

/**
 * 作品主题与剧情回廊的数据与契约(ADR-053,改造方案 T2):
 * 主题经 normalizeTheme 归一后存取;回廊设置默认开启、全隐藏;
 * 分支图接口批量给出分镜首帧缩略图与每拍素材状态;试玩 / 发布包带可选的主题、回廊、排布与缩略图。
 */
let app: NestFastifyApplication;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function multipart(filename: string, type: string, data: Buffer) {
  const boundary = "----actiwaveBoundaryTheme";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="files"; filename="${filename}"\r\ncontent-type: ${type}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** 模拟「首帧先行」生成并采纳的首帧图:给上传图补上拍溯源(ADR-027) */

describe("作品主题与剧情回廊 e2e(ADR-053)", () => {
  let auth: { authorization: string };
  let projectId: string;
  let shotId: string;
  let endId: string;
  let frameUrl: string;

  const project = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: auth })).json();
  const patch = async (payload: Record<string, unknown>) =>
    app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: auth, payload }));

  it("前置:创作者、作品、两拍分镜与结局", async () => {
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("theme"), password: "password123" } });
    auth = { authorization: `Bearer ${reg.json().accessToken}` };
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: auth });
    projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: auth, payload: { title: "雨停之前" } })).json().id;
    shotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "灯火便利店" } })).json().id;
    endId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: auth, payload: { title: "各自回家" } })).json().id;
    const beats = [
      { id: "beat_a", durationMs: 2000, description: "雨夜。" },
      { id: "beat_b", durationMs: 2000, description: "灯亮了。" },
    ];
    const saved = await saveShot(app, { url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: auth, payload: { beats } });
    expect(saved.statusCode).toBe(200);
    const graph = {
      nodes: [
        { id: "n_start", kind: "start" },
        { id: "n_shop", kind: "shot", shot: shotId },
        { id: "n_home", kind: "ending", shot: endId },
      ],
      edges: [{ from: "n_start", to: "n_shop" }, { from: "n_shop", to: "n_home" }],
    };
    const put = await app.inject({ method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: auth, payload: { graph, baseVersion: 0 } });
    expect(put.statusCode).toBe(200);
  });

  it("新作品:主题为 null(凌波),回廊默认开启、全隐藏", async () => {
    const p = await project();
    expect(p.theme).toBeNull();
    expect(p.gallery).toEqual({ enabled: true, spoiler: "hidden" });
  });

  it("保存主题:未知字段丢弃、非法枚举回落、HTML 片段剥除,读回一致", async () => {
    const res = await patch({
      theme: {
        name: "<i>雨夜</i> · 暖灯",
        source: "ai",
        mode: "dark",
        palette: { bg: "#16202b", ink: "#f6f9fd", primary: "#F2B768", exit: "#ffd59a", idle: "#56677b", accent: "#ffd59a" },
        frame: "hexagon",
        ending: "lantern",
        backdrop: { texture: "rain", cover: 2 },
        css: "body{display:none}",
      },
    });
    expect(res.statusCode).toBe(200);
    const theme = res.json().theme;
    expect(theme).not.toHaveProperty("css");
    expect(theme).toMatchObject({ version: 1, name: "i雨夜/i · 暖灯", source: "ai", mode: "dark", frame: "rounded", ending: "lantern" });
    expect(theme.palette.primary).toBe("#f2b768");
    expect(theme.backdrop).toMatchObject({ texture: "rain", cover: 1 });
    expect((await project()).theme).toEqual(theme);
  });

  it("主题设为 null 恢复默认;非对象主题 400", async () => {
    expect((await patch({ theme: "neon" })).statusCode).toBe(400);
    const res = await patch({ theme: null });
    expect(res.statusCode).toBe(200);
    expect(res.json().theme).toBeNull();
    await patch({ theme: { preset: "neon", source: "preset", name: "霓虹" } });
  });

  it("回廊设置:可关闭、改剧透档位;非法档位 400", async () => {
    expect((await patch({ gallery: { enabled: false, spoiler: "everything" } })).statusCode).toBe(400);
    const res = await patch({ gallery: { enabled: false, spoiler: "names" } });
    expect(res.statusCode).toBe(200);
    expect((await project()).gallery).toEqual({ enabled: false, spoiler: "names" });
  });

  it("分支图接口给出每拍素材状态与首帧缩略图", async () => {
    const graphOf = async () =>
      (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: auth })).json();
    let shot = (await graphOf()).shots.find((s: { id: string }) => s.id === shotId);
    expect(shot).toMatchObject({ thumbUrl: null, beats: ["none", "none"] });
    expect(shot).not.toHaveProperty("thumbAsset");

    const { payload, headers } = multipart("frame.png", "image/png", PNG);
    const up = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/upload`, headers: { ...auth, ...headers }, payload });
    expect(up.statusCode).toBe(201);
    const file = up.json().files[0];
    frameUrl = file.url;
    // 首帧口上的图就是这一拍的首帧(第 2A 期):把上传的图接到第二拍的首帧口
    const wired = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/shots/${shotId}/ops`,
      headers: auth,
      payload: {
        batchId: randomUUID(),
        ops: [
          { op: "insert", list: { kind: "nodes" }, item: { id: "node_frame", kind: "image", asset: { assetId: file.assetId } }, after: null },
          { op: "set", target: { kind: "beatBoard", beat: "beat_b" }, field: "first", value: { node: "node_frame" } },
        ],
      },
    });
    expect(wired.statusCode).toBe(200);
    expect(wired.json().outcomes.map((o: { status: string }) => o.status)).toEqual(["applied", "applied"]);

    shot = (await graphOf()).shots.find((s: { id: string }) => s.id === shotId);
    // thumbAsset 是首帧的资产 id(章节卷首图「取某一幕的首帧」用,ADR-064 E7)
    expect(shot).toMatchObject({ thumbUrl: frameUrl, thumbAsset: file.assetId, beats: ["none", "frame"] });
  });

  it("试玩数据带主题、回廊设置、编辑器排布与缩略图;没有排布时省略", async () => {
    let play = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth })).json();
    expect(play.theme).toMatchObject({ name: "霓虹", source: "preset", preset: "neon", version: 1 });
    // 皮肤快照与主题同时出现;霓虹没有纹样包,只有版式(ADR-061 补充五)
    expect(play.skin.kit).toMatchObject({ title: "panel", subtitle: "box", choices: "card" });
    expect(play.skin).not.toHaveProperty("pack");
    expect(play.gallery).toEqual({ enabled: false, spoiler: "names" });
    expect(play.shots[shotId].thumbUrl).toBe(frameUrl);
    // 没挑封面、也没有场景图:封面用故事里最先出现的画面(ADR-094)
    expect(play.meta.coverUrl).toBe(frameUrl);
    expect(play.shots[endId]).not.toHaveProperty("thumbUrl");
    expect(play.storylines[0]).not.toHaveProperty("layout");

    const layout = { nodes: { n_start: { x: 0, y: 0 }, n_shop: { x: 300, y: 0 }, n_home: { x: 600, y: 0 } }, edgePrefs: {}, targetEdgePrefs: {} };
    expect((await app.inject({ method: "PUT", url: `/api/creator/projects/${projectId}/graph/layout?storyline=main`, headers: auth, payload: layout })).statusCode).toBe(200);
    play = (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth })).json();
    expect(play.storylines[0].layout).toEqual(layout);
  });

  it("库里存了非法主题(枚举演进、手改数据)时读出仍合法", async () => {
    assertTestDatabase(process.env.DATABASE_URL);
    const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    await client`UPDATE c_projects SET theme = ${client.json({ frame: "future-frame", palette: { primary: 42 } })}, gallery = ${client.json({ spoiler: 1 })} WHERE id = ${projectId}`;
    await client.end();
    const p = await project();
    expect(p.theme.frame).toBe("rounded");
    expect(p.theme.palette.primary).toBe("#1765dc");
    expect(p.gallery).toEqual({ enabled: true, spoiler: "hidden" });
  });
});
