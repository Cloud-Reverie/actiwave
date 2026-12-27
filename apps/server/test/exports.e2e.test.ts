import { freshEditRequest } from './helpers';
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { saveShot, truncateUsers, uniqueUsername } from "./helpers";

/**
 * 导出域 e2e(ADR-034):未发布 400 → 发布后创建 201(入队秒回) →
 * 进行中 409 → 列表新→旧 → 归属 404 → 指定版本不存在 404。
 * 打包本身在 apps/builder(单测覆盖 awpkg 纯函数;全链路手验走真实 worker)。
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

async function registerAndBecomeCreator(username: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { username, password: "password123" },
  });
  const token = res.json().accessToken as string;
  await app.inject({
    method: "POST",
    url: "/api/users/me/become-creator",
    headers: { authorization: `Bearer ${token}` },
  });
  return token;
}

describe("导出域(e2e,ADR-034)", () => {
  const maker = uniqueUsername("exp");
  let token: string;
  let otherToken: string;
  let projectId: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

  /** 最小可发布项目:1 场景 1 人物 + 单线 start→open→end + 结局图(无选角:单线自动进) */
  async function buildPublishableProject(): Promise<void> {
    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: auth(),
      payload: { title: "导出测试", synopsis: "e2e" },
    });
    projectId = created.json().id;
    for (const e of [
      { type: "character", name: "沈砚", profile: "侦探。" },
      { type: "scene", name: "雾巷", profile: "" },
    ]) {
      await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/codex`,
        headers: auth(),
        payload: e,
      });
    }
    const mkShot = async (description: string) => {
      const res = await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/shots`,
        headers: auth(),
        payload: { title: description.slice(0, 8) },
      });
      const slug = res.json().id as string;
      await saveShot(app, {
        url: `/api/creator/projects/${projectId}/shots/${slug}`,
        headers: auth(),
        payload: { beats: [{ id: `b_${slug}`, durationMs: 2000, description }] },
      });
      return slug;
    };
    const sOpen = await mkShot("@雾巷 雨夜。");
    const sEnd = await mkShot("真相大白。");
    const save = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/graph`,
      headers: auth(),
      payload: {
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_open", kind: "shot", shot: sOpen },
            { id: "n_end", kind: "ending", shot: sEnd },
          ],
          edges: [
            { from: "n_start", to: "n_open" },
            { from: "n_open", to: "n_end" },
          ],
        },
        baseVersion: 0,
      },
    }));
    expect(save.statusCode).toBe(200);
  }

  it("前置:建项目并发布 v1", async () => {
    token = await registerAndBecomeCreator(maker);
    otherToken = await registerAndBecomeCreator(uniqueUsername("oth"));
    await buildPublishableProject();
    const pub = await app.inject(await freshEditRequest(app, {
      method: "POST",
      url: `/api/creator/projects/${projectId}/publish`,
      headers: auth(),
      payload: {},
    }));
    expect(pub.statusCode).toBe(201);
    expect(pub.json().version).toBe(1);
  });

  it("未发布项目创建导出 → 400", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: auth(),
      payload: { title: "未发布" },
    });
    expect(created.statusCode).toBe(201);
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${created.json().id}/exports`,
      headers: auth(),
      payload: {},
    });
    expect(res.statusCode, JSON.stringify(res.json())).toBe(400);
    expect(res.json().message).toContain("发布");
  });

  it("创建导出 → 201 秒回 pending(pending 态无 downloadUrl)", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    const job = res.json();
    expect(job.status).toBe("pending");
    expect(job.version).toBe(1); // 缺省=最新发布版本
    expect(job.target).toBe("macos-app");
    expect(job.downloadUrl).toBeNull();
  });

  it("已有进行中任务 → 409", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: {},
    });
    expect(res.statusCode).toBe(409);
  });

  it("列表:新→旧,归属校验(他人 404)", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    const items = res.json().items;
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe("pending");

    const other = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(other.statusCode).toBe(404);
  });

  it("指定不存在的版本 → 404;旧任务超时仍由恢复器续跑,不自动丢弃", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: { version: 99 },
    });
    expect(res.statusCode).toBe(404);

    // 旧任务不能由新建端擅自丢弃;恢复器重新派发仍沿用原任务。
    await pg`update c_export_jobs set updated_at = now() - interval '31 minutes' where project_id = ${projectId}`;
    const again = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: {},
    });
    expect(again.statusCode).toBe(409);
    const list = (
      await app.inject({
        method: "GET",
        url: `/api/creator/projects/${projectId}/exports`,
        headers: auth(),
      })
    ).json().items;
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe("pending");
    expect(list[0].error).toBeNull();
  });

  it("任务队列统一视图:导出任务进 /api/creator/tasks(kind=export,归属过滤)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/creator/tasks?limit=50",
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as Array<{
      id: string;
      kind: string;
      status: string;
      title: string;
      projectTitle: string;
      assetTask: unknown | null;
      exportJob: { version: number } | null;
    }>;
    const mine = items.filter((x) => x.kind === "export");
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine[0].exportJob).not.toBeNull();
    expect(mine[0].title).toBe("导出 Mac 版 v1");
    expect(mine[0].projectTitle).toBe("导出测试");
    expect(mine[0].assetTask).toBeNull();
    // 资产任务同样在列且归一状态(pending 停留态)
    const assetItem = items.find((x) => x.kind === "asset");
    if (assetItem) expect(assetItem.exportJob).toBeNull();
  });

  it("Windows、安卓目标(ADR-047、ADR-099):与进行中的 Mac 任务可并行;同目标重复发起 409", async () => {
    for (const target of ["windows-app", "android-app"]) {
      const res = await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/exports`,
        headers: auth(),
        payload: { target },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().target).toBe(target);
    }
    const again = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: { target: "windows-app" },
    });
    expect(again.statusCode).toBe(409);
    const items = (
      await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/exports`, headers: auth() })
    ).json().items as Array<{ target: string; status: string }>;
    expect(items.map((j) => j.target).sort()).toEqual(["android-app", "macos-app", "windows-app"]);
  });
});
