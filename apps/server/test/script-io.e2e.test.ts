import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cProjectHistory, cProjects, cShotRestorePoints, cShots } from "@actiwave/db";
import { analyzePaths, type PlayBundle } from "@actiwave/runtime-core";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 剧本导入导出(整改计划 3.2,ADR-059):手写剧本(按名称引用、缺省 id)导入新建 → 导出 → 再导入,
 * 两次导出结构一致、路径表一致;错误整体不受理并给出位置;覆盖草稿走乐观锁并留历史;可导出已发布版本。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let creator: Record<string, string>;
let ownerId: string;

/** 外部作者写的剧本:实体按名称引用,实体与选项不写 id */
const handwritten = () => ({
  format: "actiwave.script",
  schemaVersion: 2,
  project: {
    title: "鹦鹉螺号",
    synopsis: "导入验收",
    premise: "1868 年,一头海怪在大洋出没。",
    stylePrompt: "写实电影感",
    variables: [
      { key: "trust", entity: "尼摩", type: "number", initial: 0, min: -3, max: 3 },
      { key: "manuscript", type: "boolean", initial: false },
    ],
  },
  codex: [
    { type: "character", name: "尼摩", profile: "鹦鹉螺号船长", visual: { prompt: "黑须,深色制服", slots: [{ slot: "portrait", asset: { assetId: "00000000-0000-4000-8000-000000000001" } }] } },
    { type: "scene", name: "甲板", visual: { prompt: "夜晚甲板" } },
  ],
  storylines: [
    {
      id: "main",
      title: "主线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_deck", kind: "shot", shot: "deck" },
          { id: "n_with", kind: "ending", shot: "with" },
          { id: "n_away", kind: "ending", shot: "away" },
        ],
        edges: [
          { from: "n_start", to: "n_deck" },
          { from: "n_deck", to: "n_with", guard: { var: "trust", entity: "尼摩", op: "gte", value: 1 }, label: "同行" },
          { from: "n_deck", to: "n_away" },
        ],
      },
      layout: { nodes: { n_start: { x: 0, y: 0 }, n_deck: { x: 240, y: 0 } } },
    },
  ],
  shots: [
    {
      id: "deck",
      title: "甲板夜谈",
      beats: [
        { id: "b1", description: "@尼摩 站在 @甲板 上", dialogue: [{ id: "line_t1", speaker: "尼摩", text: "你愿意留下吗?" }] },
        { description: "海浪拍打船身" },
      ],
      choices: [
        {
          anchorBeat: "b1",
          narration: "尼摩在等你的回答",
          options: [
            { label: "留下", effects: [{ key: "trust", entity: "尼摩", op: "add", value: 1 }] },
            { label: "沉默", effects: [] },
            { label: "出示手稿", effects: [], condition: { var: "manuscript", op: "eq", value: true } },
          ],
        },
      ],
    },
    { id: "with", title: "同行", beats: [{ description: "一起下潜" }] },
    { id: "away", title: "离开", beats: [{ description: "独自上岸" }] },
  ],
});

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("script"), password: "password123" } });
  ownerId = r.json().user.id;
  await app.get(UsersRepository).grantRole(ownerId, "creator");
  await app.get(CasbinService).reload();
  creator = { authorization: `Bearer ${r.json().accessToken}` };
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

const importNew = (script: unknown) => app.inject({ method: "POST", url: "/api/creator/projects/import", headers: creator, payload: { script } });
const exportOf = async (id: string, version?: number) => {
  const res = await app.inject({ method: "GET", url: `/api/creator/projects/${id}/script${version ? `?version=${version}` : ""}`, headers: creator });
  expect(res.statusCode).toBe(200);
  const { exportedAt: _at, ...rest } = res.json();
  return rest;
};
const playdata = async (id: string) => {
  const res = await app.inject({ method: "GET", url: `/api/creator/projects/${id}/playdata`, headers: creator });
  expect(res.statusCode).toBe(200);
  return res.json() as PlayBundle;
};
const pathSummary = (b: PlayBundle) => analyzePaths(b).rows.flatMap((r) => r.samples).map((p) => [p.choices.map((c) => c.label).join(">"), p.outcome, p.shot]);

describe("剧本导入导出 e2e(ADR-059)", () => {
  let firstId: string;
  let firstExport: Record<string, unknown>;

  it("手写剧本导入新建:按名称解析实体、补 id;新作品没有资产,引用去掉并警告;可直接试玩", async () => {
    const res = await importNew(handwritten());
    expect(res.statusCode).toBe(201);
    firstId = res.json().id;
    expect(res.json().warnings).toEqual([expect.objectContaining({ path: "codex[0].visual.slots[0]" })]);
    const bundle = await playdata(firstId);
    expect(bundle.variables[0]!.entity).toMatch(/^ent_/);
    expect(pathSummary(bundle)).toEqual([
      ["留下", "ending", "with"],
      ["沉默", "ending", "away"],
    ]);
  });

  it("导出 → 再导入:两次导出完全一致,路径表一致,画布排布带回", async () => {
    firstExport = await exportOf(firstId);
    expect((firstExport.project as { variables: Array<{ entity?: string }> }).variables[0]!.entity).toBe("尼摩");
    const again = await importNew(firstExport);
    expect(again.statusCode).toBe(201);
    expect(again.json().warnings).toEqual([]);
    const secondId = again.json().id;
    expect(await exportOf(secondId)).toEqual(firstExport);
    expect(pathSummary(await playdata(secondId))).toEqual(pathSummary(await playdata(firstId)));
    const graph = await app.inject({ method: "GET", url: `/api/creator/projects/${secondId}/graph?storyline=main`, headers: creator });
    expect(graph.json().layout.nodes.n_deck).toEqual({ x: 240, y: 0 });
  });

  it("任何一处错误整体不受理:400 逐条给出位置,不建作品", async () => {
    const before = (await db.select().from(cProjects).where(eq(cProjects.ownerId, ownerId))).length;
    const bad = handwritten();
    (bad.shots[0]!.beats[0] as Record<string, unknown>).shotSize = "超远景";
    (bad.shots[0]!.choices![0]!.options[1] as Record<string, unknown>).goto = "nowhere";
    bad.project.variables[0]!.entity = "不存在的人";
    const res = await importNew(bad);
    expect(res.statusCode).toBe(400);
    const issues = res.json().issues as Array<{ path: string; message: string }>;
    expect(issues.map((i) => i.path)).toContain("shots[0].beats[0].shotSize");
    expect((await db.select().from(cProjects).where(eq(cProjects.ownerId, ownerId))).length).toBe(before);

    const wrong = await importNew({ format: "something", schemaVersion: 1, project: { title: "x" } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().issues[0].path).toBe("format");
  });

  it("覆盖草稿:乐观锁;设定集与分镜整体替换;旧剧情流记进历史", async () => {
    const replaced = handwritten();
    replaced.project.title = "鹦鹉螺号(修订)";
    replaced.codex = replaced.codex.slice(0, 1);
    replaced.shots[0]!.beats[0]!.description = "@尼摩 站在船头";
    const stale = await app.inject({ method: "PUT", url: `/api/creator/projects/${firstId}/script`, headers: creator, payload: { script: replaced, baseRevision: 999 } });
    expect(stale.statusCode).toBe(409);

    const project = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}`, headers: creator });
    const shotsBefore = await db.select({ slug: cShots.slug, revision: cShots.revision }).from(cShots).where(eq(cShots.projectId, firstId));
    const ok = await app.inject({ method: "PUT", url: `/api/creator/projects/${firstId}/script`, headers: creator, payload: { script: replaced, baseRevision: project.json().revision } });
    expect(ok.statusCode).toBe(200);
    // 导入前给每个分镜留了恢复点(ADR-080),不随旧分镜一起删掉
    const points = await db.select().from(cShotRestorePoints).where(eq(cShotRestorePoints.projectId, firstId));
    expect(points.map((p) => [p.shotSlug, p.revision, p.reason]).sort()).toEqual(shotsBefore.map((s) => [s.slug, s.revision, "import"]).sort());
    const after = await exportOf(firstId);
    expect((after.project as { title: string }).title).toBe("鹦鹉螺号(修订)");
    expect((after.codex as unknown[]).length).toBe(1);
    expect((await db.select().from(cProjectHistory).where(eq(cProjectHistory.projectId, firstId))).length).toBeGreaterThanOrEqual(1);
  });

  it("导出已发布版本:与发布时的草稿一致,不随之后的修改变化", async () => {
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${firstId}/publish`, headers: creator, payload: {} }));
    expect(pub.statusCode).toBe(201);
    const published = await exportOf(firstId);
    const project = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}`, headers: creator });
    await app.inject({ method: "PATCH", url: `/api/creator/projects/${firstId}`, headers: creator, payload: { baseRevision: project.json().revision, title: "改过的标题" } });
    const v1 = await exportOf(firstId, pub.json().version);
    expect(v1.codex).toEqual(published.codex);
    expect(v1.shots).toEqual(published.shots);
    expect((v1.storylines as Array<{ graph: unknown }>)[0]!.graph).toEqual((published.storylines as Array<{ graph: unknown }>)[0]!.graph);
    expect((v1.project as { title: string }).title).toBe("鹦鹉螺号(修订)");
    const missing = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}/script?version=99`, headers: creator });
    expect(missing.statusCode).toBe(404);
  });

  it("画卷背景(ADR-063 C9):导出带上;覆盖导入同一作品保留;导入成新作品时资产不在新作品里,去掉并警告", async () => {
    const boundary = "--script-backdrop";
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="wide.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = await app.inject({ method: "POST", url: `/api/creator/projects/${firstId}/assets/upload`, headers: { ...creator, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
    expect(up.statusCode).toBe(201);
    const assetId = up.json().files[0].assetId as string;
    const slug = (await exportOf(firstId)).storylines as Array<{ id: string }>;
    const set = await app.inject({ method: "PATCH", url: `/api/creator/projects/${firstId}/storylines/${slug[0]!.id}`, headers: creator, payload: { backdrop: { landscape: { assetId } } } });
    expect(set.statusCode).toBe(200);
    const exported = await exportOf(firstId);
    expect((exported.storylines as Array<{ backdrop?: unknown }>)[0]!.backdrop).toEqual({ landscape: { assetId } });
    const project = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}`, headers: creator });
    const again = await app.inject({ method: "PUT", url: `/api/creator/projects/${firstId}/script`, headers: creator, payload: { script: exported, baseRevision: project.json().revision } });
    expect(again.statusCode).toBe(200);
    expect((await playdata(firstId)).storylines[0]!.backdrop?.landscape).toEqual(expect.any(String));
    const fresh = await importNew(exported);
    expect(fresh.statusCode).toBe(201);
    expect(fresh.json().warnings.map((w: { path: string }) => w.path)).toContain("storylines[0].backdrop.landscape");
    expect((await playdata(fresh.json().id)).storylines[0]).not.toHaveProperty("backdrop");
  });

  it("画布板(第 2A 期)随剧本往返:只带已连线的部分;覆盖导入换回、版本号接着涨;文件没有这一段时清空;新作品去掉素材并警告", async () => {
    const boundary = "--script-board";
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="frame.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = await app.inject({ method: "POST", url: `/api/creator/projects/${firstId}/assets/upload`, headers: { ...creator, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
    expect(up.statusCode).toBe(201);
    const assetId = up.json().files[0].assetId as string;
    const shots = (await exportOf(firstId)).shots as Array<{ id: string; beats: Array<{ id: string }> }>;
    const shot = shots[0]!, beat = shot.beats[0]!.id;
    const wired = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${firstId}/shots/${shot.id}/ops`,
      headers: creator,
      payload: {
        batchId: crypto.randomUUID(),
        ops: [
          { op: "insert", list: { kind: "nodes" }, item: { id: "node_frame", kind: "image", asset: { assetId } }, after: null },
          { op: "insert", list: { kind: "nodes" }, item: { id: "node_draft", kind: "imageAi", at: { x: 1, y: 2 } }, after: "node_frame" },
          { op: "set", target: { kind: "beatBoard", beat }, field: "first", value: { node: "node_frame" } },
        ],
      },
    });
    expect(wired.json().outcomes.map((o: { status: string }) => o.status)).toEqual(["applied", "applied", "applied"]);
    const exported = await exportOf(firstId);
    const expected = { shot: shot.id, board: { nodes: [{ id: "node_frame", kind: "image", asset: { assetId } }], beats: [{ beatId: beat, first: { node: "node_frame" } }] } };
    expect(exported.boards).toEqual([expected]);

    // 覆盖导入:画布板换成文件里的;版本号接着原来的往上涨
    const boardOf = async (projectId: string, slug: string) => (await db.select().from(cShots).where(eq(cShots.projectId, projectId))).find((r) => r.slug === slug)!;
    const before = await boardOf(firstId, shot.id);
    let project = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}`, headers: creator });
    const again = await app.inject({ method: "PUT", url: `/api/creator/projects/${firstId}/script`, headers: creator, payload: { script: exported, baseRevision: project.json().revision } });
    expect(again.statusCode).toBe(200);
    const after = await boardOf(firstId, shot.id);
    expect(after.board).toEqual(expected.board);
    expect(after.revision).toBe(before.revision + 1);

    // 文件里没有画布板段落:清空
    const { boards: _boards, ...withoutBoards } = exported;
    project = await app.inject({ method: "GET", url: `/api/creator/projects/${firstId}`, headers: creator });
    const cleared = await app.inject({ method: "PUT", url: `/api/creator/projects/${firstId}/script`, headers: creator, payload: { script: withoutBoards, baseRevision: project.json().revision } });
    expect(cleared.statusCode).toBe(200);
    expect((await boardOf(firstId, shot.id)).board).toEqual({ nodes: [], beats: [] });

    // 导入成新作品:素材不在新作品里,节点连同连线去掉并警告
    const fresh = await importNew(exported);
    expect(fresh.statusCode).toBe(201);
    expect(fresh.json().warnings.map((w: { path: string }) => w.path)).toContain("boards[0].board.nodes[0].asset");
    expect((await boardOf(fresh.json().id, shot.id)).board).toEqual({ nodes: [], beats: [] });
  });
});
