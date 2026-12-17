import { freshEditRequest } from './helpers';
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

/**
 * 拍级视频 prompt e2e(ADR-026):template 模式全链路(组装段落/实体注入/归属隔离)。
 * ai 模式依赖真实 LLM(videoprompt.test.ts + runSkillOnce 单测覆盖),不入 e2e。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

describe("拍级视频 prompt(ADR-026)e2e", () => {
  const maker = uniqueUsername("vpmaker");
  const intruder = uniqueUsername("vpintruder");
  let token: string;
  let intruderToken: string;
  let projectId: string;
  let shotSlug: string;
  let beatId: string;

  it("前置:创作者+作品+实体卡+分镜(1 拍,@ 引用实体)", async () => {
    const reg = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: maker, password: "password123" } });
    token = reg.json().accessToken;
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${token}` } });
    const reg2 = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: intruder, password: "password123" } });
    intruderToken = reg2.json().accessToken;
    await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${intruderToken}` } });

    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: { authorization: `Bearer ${token}` },
      payload: { title: "视频 prompt 测试" },
    });
    projectId = created.json().id;
    // create 只收 title/synopsis;画风经 PATCH 落(生成时从项目 stylePrompt 读)
    await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { stylePrompt: "民国胶片质感,雾气氤氲" },
    }));
    await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/codex`,
      headers: { authorization: `Bearer ${token}` },
      payload: { type: "character", name: "林探长", profile: "32 岁私家侦探,清瘦" },
    });
    const shot = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/shots`,
      headers: { authorization: `Bearer ${token}` },
      payload: { title: "雾巷回望", intent: "开场:雾巷回望" },
    });
    expect(shot.statusCode).toBe(201);
    shotSlug = shot.json().id;

    // 填一拍内容(带 @ 引用),保存后拍 id 归一化落库
    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const beat = detail.json().shot.beats[0];
    const updated = await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        beats: [
          {
            ...beat,
            durationMs: 5000,
            description: "@林探长 驻足回望,雾中只剩剪影",
            shotSize: "特写",
            cameraMove: "推",
            lighting: "路灯昏黄,逆光",
            dialogue: [{ id: "line_t1", speaker: "林探长", text: "案子不说谎。" }],
            sfx: "心跳声",
          },
        ],
      },
    }));
    expect(updated.statusCode).toBe(200);
    // PATCH 返回 ShotSummary(无 doc);重新 GET 取归一化后的拍 id
    const reread = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
    });
    beatId = reread.json().shot.beats[0].id;
    expect(typeof beatId).toBe("string");
  });

  it("template 模式:组装秒回,段落齐全,@ 替换为实体视觉摘要", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${beatId}/videoprompt/generate`,
      headers: { authorization: `Bearer ${token}` },
      payload: { mode: "template" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.durationMs).toBe(5000);
    expect(body.shotPrompt).toBe(body.motionPrompt); // 模板模式同文
    for (const label of ["镜头规格:", "画面内容:", "光影氛围:", "运镜:", "声音:", "视觉风格:"]) {
      expect(body.shotPrompt).toContain(label);
    }
    expect(body.shotPrompt).toContain("特写,5秒");
    expect(body.shotPrompt).toContain("镜头缓缓推近");
    expect(body.shotPrompt).toContain("林探长(32 岁私家侦探,清瘦)");
    expect(body.shotPrompt).not.toContain("@林探长");
    expect(body.shotPrompt).toContain("林探长:「案子不说谎。」");
    expect(body.shotPrompt).toContain("民国胶片质感");
    expect(body.warnings).toEqual([]);
  });

  it("无副作用:生成后 shot doc 的 beats 不带 videoprompt(落库由前端保存路径完成)", async () => {
    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detail.json().shot.beats[0].videoprompt).toBeUndefined();
  });

  it("带 videoprompt 的拍保存/读回往返(快照落库路径)", async () => {
    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const shot = detail.json().shot;
    const saved = await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        beats: [
          {
            ...shot.beats[0],
            videoprompt: { shotPrompt: "s1", motionPrompt: "m1", origin: "ai", edited: true },
          },
          ...shot.beats.slice(1),
        ],
      },
    }));
    expect(saved.statusCode).toBe(200);
    const again = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(again.json().shot.beats[0].videoprompt).toEqual({
      shotPrompt: "s1",
      motionPrompt: "m1",
      origin: "ai",
      edited: true,
    });
  });

  it("拍不存在 → 404;他人视角 → 404", async () => {
    const auth = { authorization: `Bearer ${token}` };
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/nonexistent/videoprompt/generate`,
          headers: auth,
          payload: { mode: "template" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${beatId}/videoprompt/generate`,
          headers: { authorization: `Bearer ${intruderToken}` },
          payload: { mode: "template" },
        })
      ).statusCode,
    ).toBe(404);
  });

  it("PUT videoprompt:单字段落库即刻持久化(不依赖顶栏保存);null 清除", async () => {
    const auth = { authorization: `Bearer ${token}` };
    const put = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${beatId}/videoprompt`,
      headers: auth,
      payload: { videoprompt: { shotPrompt: "sp2", motionPrompt: "mp2", origin: "ai", edited: false } },
    }));
    expect(put.statusCode).toBe(200);
    expect(put.json().ok).toBe(true);
    const detail = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: auth,
    });
    expect(detail.json().shot.beats[0].videoprompt).toEqual({
      shotPrompt: "sp2",
      motionPrompt: "mp2",
      origin: "ai",
      edited: false,
    });

    const clear = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${beatId}/videoprompt`,
      headers: auth,
      payload: { videoprompt: null },
    }));
    expect(clear.statusCode).toBe(200);
    const again = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/shots/${shotSlug}`,
      headers: auth,
    });
    expect(again.json().shot.beats[0].videoprompt).toBeUndefined();

    // 拍不存在 / 他人视角 → 404(与 generate 同语义)
    expect(
      (
        await app.inject(await freshEditRequest(app, {
          method: "PUT",
          url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/nonexistent/videoprompt`,
          headers: auth,
          payload: { videoprompt: null },
        }))
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject(await freshEditRequest(app, {
          method: "PUT",
          url: `/api/creator/projects/${projectId}/shots/${shotSlug}/beats/${beatId}/videoprompt`,
          headers: { authorization: `Bearer ${intruderToken}` },
          payload: { videoprompt: null },
        }))
      ).statusCode,
    ).toBe(404);
  });
});
