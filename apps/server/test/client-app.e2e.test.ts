import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 移动端作品库相关(ADR-049):文件清单与权益位 → 云存档(只接受更新的写入)→ 屏蔽 →
 * 举报(游客可用、限频与去重)→ 管理员下架闭环(作者不能重新发布、可解除)→ 账号删除。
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

async function register(username: string, creator = false) {
  const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username, password: "password123" } });
  const token = res.json().accessToken as string;
  const userId = res.json().user.id as string;
  if (creator) await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${token}` } });
  return { token, userId };
}

describe("移动端作品库(e2e,ADR-049)", () => {
  let creator: { token: string; userId: string };
  let player: { token: string; userId: string };
  let admin: string;
  let projectId: string;
  const as = (token: string) => ({ authorization: `Bearer ${token}` });

  async function publishProject(): Promise<void> {
    const created = await app.inject({ method: "POST", url: "/api/creator/projects", headers: as(creator.token), payload: { title: "App 测试", synopsis: "e2e" } });
    projectId = created.json().id;
    await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: as(creator.token), payload: { type: "scene", name: "雾巷", profile: "" } });
    const mkShot = async (description: string) => {
      const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: as(creator.token), payload: { title: description.slice(0, 8) } });
      const slug = res.json().id as string;
      await app.inject(await freshEditRequest(app, {
        method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${slug}`, headers: as(creator.token),
        payload: { beats: [{ id: `b_${slug}`, durationMs: 2000, description }] },
      }));
      return slug;
    };
    const sOpen = await mkShot("@雾巷 雨夜。");
    const sEnd = await mkShot("天亮。");
    await app.inject(await freshEditRequest(app, {
      method: "PUT", url: `/api/creator/projects/${projectId}/graph`, headers: as(creator.token),
      payload: {
        graph: {
          nodes: [{ id: "n_start", kind: "start" }, { id: "n_open", kind: "shot", shot: sOpen }, { id: "n_end", kind: "ending", shot: sEnd }],
          edges: [{ from: "n_start", to: "n_open" }, { from: "n_open", to: "n_end" }],
        },
        baseVersion: 0,
      },
    }));
    await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: as(creator.token), payload: { visibility: "public" } }));
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: as(creator.token), payload: {} }));
    expect(pub.statusCode).toBe(201);
  }

  it("前置:创作者发布公开作品;玩家与管理员", async () => {
    creator = await register(uniqueUsername("cre"), true);
    player = await register(uniqueUsername("ply"));
    const adm = await register(uniqueUsername("adm"));
    await pg`insert into user_roles (user_id, role_id) select ${adm.userId}, id from roles where key = 'admin'`;
    await app.get(CasbinService).reload(); // 直接改库后需重载内存策略
    admin = adm.token;
    await publishProject();
  });

  it("文件清单:公开可取,权益恒为 full", async () => {
    const res = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/manifest` });
    expect(res.statusCode).toBe(200);
    const m = res.json();
    expect(m.version).toBe(1);
    expect(m.title).toBe("App 测试");
    expect(m.entitlement).toEqual({ mode: "full" });
    expect(Array.isArray(m.files)).toBe(true);
    const missing = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/9/manifest` });
    expect(missing.statusCode).toBe(404);
  });

  it("云存档:游客 401;写入后可读;更旧的写入不覆盖;删除", async () => {
    const url = `/api/users/me/saves/${projectId}`;
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: as(player.token) })).json()).toEqual({ save: null });
    const t1 = new Date(Date.now() - 60_000).toISOString();
    const first = await app.inject({ method: "PUT", url, headers: as(player.token), payload: { version: 1, data: { step: 1 }, clientUpdatedAt: t1 } });
    expect(first.statusCode).toBe(200);
    expect(first.json().accepted).toBe(true);
    const older = await app.inject({ method: "PUT", url, headers: as(player.token), payload: { version: 1, data: { step: 0 }, clientUpdatedAt: new Date(Date.now() - 120_000).toISOString() } });
    expect(older.json().accepted).toBe(false);
    expect(older.json().save.data).toEqual({ step: 1 });
    const newer = await app.inject({ method: "PUT", url, headers: as(player.token), payload: { version: 1, data: { step: 2 }, clientUpdatedAt: new Date().toISOString() } });
    expect(newer.json().accepted).toBe(true);
    expect((await app.inject({ method: "GET", url, headers: as(player.token) })).json().save.data).toEqual({ step: 2 });
    expect((await app.inject({ method: "DELETE", url, headers: as(player.token) })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url, headers: as(player.token) })).json()).toEqual({ save: null });
  });

  it("云存档槽位:progress 与 auto 互不影响;非法槽位 400(ADR-053 剧情回廊)", async () => {
    const url = `/api/users/me/saves/${projectId}`;
    const at = new Date().toISOString();
    await app.inject({ method: "PUT", url, headers: as(player.token), payload: { version: 1, data: { step: 9 }, clientUpdatedAt: at } });
    const put = await app.inject({ method: "PUT", url: `${url}?slot=progress`, headers: as(player.token), payload: { version: 1, data: { visitedShots: ["s1"] }, clientUpdatedAt: at } });
    expect(put.json()).toMatchObject({ accepted: true, save: { slot: "progress" } });
    expect((await app.inject({ method: "GET", url: `${url}?slot=progress`, headers: as(player.token) })).json().save.data).toEqual({ visitedShots: ["s1"] });
    expect((await app.inject({ method: "GET", url, headers: as(player.token) })).json().save.data).toEqual({ step: 9 });
    await app.inject({ method: "DELETE", url, headers: as(player.token) });
    expect((await app.inject({ method: "GET", url: `${url}?slot=progress`, headers: as(player.token) })).json().save).not.toBeNull();
    expect((await app.inject({ method: "GET", url: `${url}?slot=bogus`, headers: as(player.token) })).statusCode).toBe(400);
    await app.inject({ method: "DELETE", url: `${url}?slot=progress`, headers: as(player.token) });
  });

  it("屏蔽:幂等添加、列表、不能屏蔽自己、取消", async () => {
    const url = `/api/users/me/blocks/${creator.userId}`;
    expect((await app.inject({ method: "PUT", url, headers: as(player.token) })).statusCode).toBe(204);
    expect((await app.inject({ method: "PUT", url, headers: as(player.token) })).statusCode).toBe(204);
    const list = (await app.inject({ method: "GET", url: "/api/users/me/blocks", headers: as(player.token) })).json().items;
    expect(list.map((b: { userId: string }) => b.userId)).toEqual([creator.userId]);
    expect((await app.inject({ method: "PUT", url: `/api/users/me/blocks/${player.userId}`, headers: as(player.token) })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url, headers: as(player.token) })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/users/me/blocks", headers: as(player.token) })).json().items).toEqual([]);
  });

  it("举报:游客可举报;同来源 24 小时内同作品只记一次;登录用户记录举报人", async () => {
    const url = `/api/works/${projectId}/report`;
    const guest = { "cf-connecting-ip": "203.0.113.7" };
    expect((await app.inject({ method: "POST", url, headers: guest, payload: { reason: "spam", detail: "测试" } })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url, headers: guest, payload: { reason: "spam" } })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url, headers: as(player.token), payload: { reason: "violence" } })).statusCode).toBe(204);
    const rows = await pg`select reporter_id, reason from c_reports where project_id = ${projectId} order by created_at`;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.reporter_id).toBeNull();
    expect(rows[1]!.reporter_id).toBe(player.userId);
    expect((await app.inject({ method: "POST", url, payload: { reason: "nope" } })).statusCode).toBe(400);
  });

  it("管理端:非管理员 403;下架 → 作品不可访问、作者不能重新发布 → 解除后可发布", async () => {
    expect((await app.inject({ method: "GET", url: "/api/admin/reports", headers: as(player.token) })).statusCode).toBe(403);
    const open = (await app.inject({ method: "GET", url: "/api/admin/reports?status=open", headers: as(admin) })).json().items;
    expect(open).toHaveLength(2);
    const handled = await app.inject({ method: "POST", url: `/api/admin/reports/${open[0].id}/handle`, headers: as(admin), payload: { action: "takedown", note: "违规" } });
    expect(handled.statusCode).toBe(200);
    expect(handled.json().status).toBe("actioned");
    expect(handled.json().takenDownAt).not.toBeNull();
    // 同作品其他待处理举报一并结案
    expect((await app.inject({ method: "GET", url: "/api/admin/reports?status=open", headers: as(admin) })).json().items).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/manifest` })).statusCode).toBe(404);
    const republish = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: as(creator.token), payload: {} }));
    expect(republish.statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: `/api/admin/projects/${projectId}/release-takedown`, headers: as(admin) })).statusCode).toBe(204);
    const again = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: as(creator.token), payload: {} }));
    expect(again.statusCode).toBe(201);
  });

  it("账号删除:密码错误 400;成功后令牌失效、无法登录、作品下线、存档清除", async () => {
    await app.inject({ method: "PUT", url: `/api/users/me/saves/${projectId}`, headers: as(creator.token), payload: { version: 2, data: { x: 1 }, clientUpdatedAt: new Date().toISOString() } });
    const wrong = await app.inject({ method: "DELETE", url: "/api/users/me", headers: as(creator.token), payload: { password: "wrong-password" } });
    expect(wrong.statusCode).toBe(400);
    const [before] = await pg`select username from users where id = ${creator.userId}`;
    const ok = await app.inject({ method: "DELETE", url: "/api/users/me", headers: as(creator.token), payload: { password: "password123" } });
    expect(ok.statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/users/me", headers: as(creator.token) })).statusCode).toBe(401);
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: before!.username, password: "password123" } });
    expect(login.statusCode).toBe(401);
    const [user] = await pg`select status, nickname, username from users where id = ${creator.userId}`;
    expect(user!.status).toBe("deleted");
    expect(user!.username).toBe(`deleted-${creator.userId}`);
    const [project] = await pg`select status from c_projects where id = ${projectId}`;
    expect(project!.status).toBe("offline");
    expect(await pg`select 1 from c_cloud_saves where user_id = ${creator.userId}`).toHaveLength(0);
    expect(await pg`select 1 from user_roles where user_id = ${creator.userId}`).toHaveLength(0);
  });

  it("App 来源的跨域预检放行 PUT/DELETE(云存档、屏蔽、注销)", async () => {
    for (const method of ["PUT", "DELETE"]) {
      const res = await app.inject({
        method: "OPTIONS",
        url: "/api/users/me/saves/x",
        headers: { origin: "tauri://localhost", "access-control-request-method": method, "access-control-request-headers": "authorization,content-type" },
      });
      expect(res.headers["access-control-allow-origin"]).toBe("tauri://localhost");
      expect(String(res.headers["access-control-allow-methods"])).toContain(method);
    }
  });
});
