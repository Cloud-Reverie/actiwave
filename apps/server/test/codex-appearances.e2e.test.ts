import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 人物与场景详情的「出场 / 常同场」数据(ADR-071):逐镜收集引用的实体(@ 名或 slug、人名题卡),
 * 标出引用该镜的剧情线;没挂线的分镜 lines 为空;别人的作品 404。
 */
let app: NestFastifyApplication;
let creator: Record<string, string>;
let other: Record<string, string>;
let projectId: string;
const slugs: Record<string, string> = {};
const shots: Record<string, string> = {};

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  for (const who of ["creator", "other"] as const) {
    const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(`appear_${who}`), password: "password123" } });
    await app.get(UsersRepository).grantRole(r.json().user.id, "creator");
    await app.get(CasbinService).reload();
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    if (who === "creator") creator = headers;
    else other = headers;
  }
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "出场验收" } })).json().id;
  for (const [key, type, name] of [["lin", "character", "林舟"], ["su", "character", "苏晚"], ["dock", "scene", "旧码头"]] as const) {
    slugs[key] = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: creator, payload: { type, name } })).json().slug;
  }
  const beatsOf: Record<string, unknown[]> = {
    a: [{ id: "beat_a1", description: "@林舟 走上 @旧码头", durationMs: 3000, dialogue: [{ id: "line_t1", speaker: "@苏晚", text: "你来了。" }] }],
    b: [{ id: "beat_b1", description: "空镜", durationMs: 3000, dialogue: [], card: { entity: slugs.lin } }],
    c: [{ id: "beat_c1", description: `@${slugs.su} 独自等待`, durationMs: 3000, dialogue: [] }],
  };
  for (const key of ["a", "b", "c"]) {
    shots[key] = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: `镜${key}` } })).json().id;
    const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shots[key]}`, headers: creator, payload: { beats: beatsOf[key] } }));
    expect(save.statusCode, save.body).toBe(200);
  }
  // 主线只挂 a、b;c 没接入任何剧情线
  const graph = {
    nodes: [{ id: "n_start", kind: "start" }, { id: "n_a", kind: "shot", shot: shots.a }, { id: "n_b", kind: "ending", shot: shots.b }],
    edges: [{ from: "n_start", to: "n_a" }, { from: "n_a", to: "n_b" }],
  };
  const g = await app.inject(await freshEditRequest(app, { method: "PUT", url: `/api/creator/projects/${projectId}/graph?storyline=main`, headers: creator, payload: { graph, baseVersion: 0 } }));
  expect(g.statusCode, g.body).toBe(200);
});

afterAll(async () => {
  await app.close();
});

describe("设定集关系数据 e2e", () => {
  it("逐镜列出引用的实体与所在剧情线", async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex/appearances`, headers: creator });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { shots: Array<{ slug: string; title: string | null; entities: string[]; lines: string[] }>; lines: Array<{ slug: string }> };
    const bySlug = new Map(body.shots.map((s) => [s.slug, s]));
    expect(bySlug.get(shots.a!)).toMatchObject({ title: "镜a", entities: [slugs.lin, slugs.dock, slugs.su], lines: ["main"] });
    expect(bySlug.get(shots.b!)).toMatchObject({ entities: [slugs.lin], lines: ["main"] });
    expect(bySlug.get(shots.c!)).toMatchObject({ entities: [slugs.su], lines: [] });
    expect(body.lines.map((l) => l.slug)).toContain("main");
  });

  it("别人的作品 404", async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex/appearances`, headers: other });
    expect(res.statusCode).toBe(404);
  });
});
