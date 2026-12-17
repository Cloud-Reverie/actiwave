import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cShotOpBatches, cShotRestorePoints, cShots } from "@actiwave/db";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";

/**
 * 分镜自动保存(ADR-080):POST …/shots/:slug/ops 在最新内容上重放带旧值的操作。
 * 覆盖:应用与版本号、不同拍自动合并、同一字段冲突带现在的值、批次号防重复、当场拒绝的几类(形状、章节、素材)、
 * 不拦保存的问题(@ 引用对不上)、恢复点(隔 30 分钟后的第一次改动、预览、恢复)、归属。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
let app: NestFastifyApplication;
let creator: Record<string, string>;
let creatorId: string;
let other: Record<string, string>;
let projectId: string;
let otherProjectId: string;
let shotId: string;
let secondShotId: string;

const register = async (prefix: string) => {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername(prefix), password: "password123" } });
  await app.get(UsersRepository).grantRole(r.json().user.id, "creator");
  return { headers: { authorization: `Bearer ${r.json().accessToken}` }, id: r.json().user.id as string };
};

const ops = (payload: { batchId?: string; ops: unknown[] }, slug = shotId, headers = creator, project = projectId) =>
  app.inject({ method: "POST", url: `/api/creator/projects/${project}/shots/${slug}/ops`, headers, payload: { batchId: payload.batchId ?? randomUUID(), ops: payload.ops } });

const setBeat = (beat: string, field: string, old: unknown, value: unknown) => ({ op: "set", target: { kind: "beat", beat }, field, old, value });

const getShot = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator })).json();

const addAsset = async (input: { project?: string; kind: "video" | "audio" | "image"; status?: "ready" | "pending"; adopted?: boolean }) => {
  const [row] = await db
    .insert(cAssets)
    .values({ projectId: input.project ?? projectId, kind: input.kind, status: input.status ?? "ready", adopted: input.adopted ?? true, createdBy: creatorId, provenance: {},
      ...(input.kind === "image" ? { storageKey: `test/${randomUUID()}.png` } : {}) })
    .returning({ id: cAssets.id });
  return row!.id;
};

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const a = await register("ops_owner");
  const b = await register("ops_other");
  await app.get(CasbinService).reload();
  creator = a.headers;
  creatorId = a.id;
  other = b.headers;
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: creator, payload: { title: "自动保存验收" } })).json().id;
  otherProjectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers: other, payload: { title: "别人的作品" } })).json().id;
  const chapters = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { chapters: [{ id: "ch_one", title: "第一章" }] } }));
  expect(chapters.statusCode).toBe(200);
  shotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "舰桥" } })).json().id;
  secondShotId = (await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots`, headers: creator, payload: { title: "甲板" } })).json().id;
  const beats = [
    { id: "beat_a", description: "镜头推近舷窗", durationMs: 4000, dialogue: [{ id: "line_a1", speaker: "旁白", text: "海很深。" }] },
    { id: "beat_b", description: "船长转身", durationMs: 3000, dialogue: [] },
  ];
  const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${shotId}`, headers: creator, payload: { beats } }));
  expect(save.statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

describe("分镜操作接口(ADR-080)", () => {
  it("应用操作:版本号加一,回包是库里的最新内容", async () => {
    const before = await getShot();
    const res = await ops({ ops: [setBeat("beat_a", "description", "镜头推近舷窗", "镜头慢慢推近舷窗")] });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.replayed).toBe(false);
    expect(body.outcomes).toEqual([{ status: "applied" }]);
    expect(body.revision).toBe(before.revision + 1);
    expect(body.shot.beats[0].description).toBe("镜头慢慢推近舷窗");
    expect((await getShot()).shot.beats[0].description).toBe("镜头慢慢推近舷窗");
  });

  it("两边改不同的拍自动合并;同一个字段两边都改了才算冲突,带上现在的值", async () => {
    // 另一个标签页基于旧内容改了第二拍:旧值对得上,照常合并
    const merged = await ops({ ops: [setBeat("beat_b", "description", "船长转身", "船长缓缓转身")] });
    expect(merged.json().outcomes).toEqual([{ status: "applied" }]);
    expect(merged.json().shot.beats[0].description).toBe("镜头慢慢推近舷窗");
    expect(merged.json().shot.beats[1].description).toBe("船长缓缓转身");

    // 它又基于旧内容改第一拍的同一个字段:冲突,范围就是这一个字段;同一批里别的操作照常应用
    const revision = merged.json().revision;
    const conflict = await ops({
      ops: [setBeat("beat_a", "description", "镜头推近舷窗", "镜头拉远"), setBeat("beat_b", "durationMs", 3000, 3500)],
    });
    expect(conflict.statusCode).toBe(200);
    expect(conflict.json().outcomes).toEqual([{ status: "conflict", current: "镜头慢慢推近舷窗" }, { status: "applied" }]);
    expect(conflict.json().revision).toBe(revision + 1);
    expect(conflict.json().shot.beats[0].description).toBe("镜头慢慢推近舷窗");
    expect(conflict.json().shot.beats[1].durationMs).toBe(3500);

    // 选「保留我的」:旧值换成现在的值再发一次
    const mine = await ops({ ops: [setBeat("beat_a", "description", "镜头慢慢推近舷窗", "镜头拉远")] });
    expect(mine.json().outcomes).toEqual([{ status: "applied" }]);
  });

  it("全是冲突或没有改动的一批:不写库,版本号不变", async () => {
    const { revision } = await getShot();
    const res = await ops({ ops: [setBeat("beat_a", "description", "很久以前的值", "又一个值"), setBeat("beat_b", "durationMs", 3500, 3500)] });
    expect(res.json().outcomes).toEqual([{ status: "conflict", current: "镜头拉远" }, { status: "applied" }]);
    expect(res.json().revision).toBe(revision);
    expect((await getShot()).revision).toBe(revision);
  });

  it("批次号防重复:同一批再来一次直接返回上一次的结局,不当成冲突", async () => {
    const batchId = randomUUID();
    const batch = { batchId, ops: [{ op: "insert", list: { kind: "lines", beat: "beat_b" }, item: { id: "line_b1", speaker: "旁白", text: "他看着远方。" }, after: null }] };
    const first = await ops(batch);
    expect(first.json().outcomes).toEqual([{ status: "applied" }]);
    const again = await ops(batch);
    expect(again.statusCode).toBe(200);
    expect(again.json().replayed).toBe(true);
    expect(again.json().outcomes).toEqual([{ status: "applied" }]);
    expect(again.json().revision).toBe(first.json().revision);
    expect(again.json().shot.beats[1].dialogue).toHaveLength(1);

    // 同一个批次号拿去存另一个分镜:网页的 bug,拒绝
    const elsewhere = await ops(batch, secondShotId);
    expect(elsewhere.statusCode).toBe(400);
  });

  it("按 id 认台词:前面插了一句,改的还是原来那句", async () => {
    const insert = await ops({ ops: [{ op: "insert", list: { kind: "lines", beat: "beat_a" }, item: { id: "line_a0", speaker: "旁白", text: "夜。" }, after: null }] });
    expect(insert.json().outcomes).toEqual([{ status: "applied" }]);
    const edit = await ops({ ops: [{ op: "set", target: { kind: "line", beat: "beat_a", line: "line_a1" }, field: "text", old: "海很深。", value: "海很深,很静。" }] });
    expect(edit.json().outcomes).toEqual([{ status: "applied" }]);
    expect(edit.json().shot.beats[0].dialogue.map((l: { id: string; text: string }) => [l.id, l.text])).toEqual([["line_a0", "夜。"], ["line_a1", "海很深,很静。"]]);
  });

  it("当场拒绝:形状不对、所属章节不存在、字段没登记;同一批里别的操作照常应用", async () => {
    const res = await ops({
      ops: [
        setBeat("beat_a", "durationMs", 4000, -5),
        { op: "set", target: { kind: "shot" }, field: "chapter", value: "ch_missing" },
        setBeat("beat_a", "nope", undefined, 1),
        { op: "set", target: { kind: "shot" }, field: "chapter", value: "ch_one" },
      ],
    });
    expect(res.statusCode).toBe(200);
    const outcomes = res.json().outcomes;
    expect(outcomes[0]).toMatchObject({ status: "rejected", rule: "shape" });
    expect(outcomes[1]).toMatchObject({ status: "rejected", rule: "chapter-missing" });
    expect(outcomes[2]).toMatchObject({ status: "rejected", rule: "field" });
    expect(outcomes[3]).toEqual({ status: "applied" });
    expect(res.json().shot.chapter).toBe("ch_one");
    expect(res.json().shot.beats[0].durationMs).toBe(4000);
  });

  it("操作本身的形状不对:整批 400,什么都不改", async () => {
    const { revision } = await getShot();
    const res = await ops({ ops: [{ op: "rename", target: { kind: "shot" } }] });
    expect(res.statusCode).toBe(400);
    const noBatch = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/ops`, headers: creator, payload: { ops: [] } });
    expect(noBatch.statusCode).toBe(400);
    expect((await getShot()).revision).toBe(revision);
  });

  it("这次新接上的素材要属于本作品并且可用;已经在里面的不再查", async () => {
    const foreign = await addAsset({ project: otherProjectId, kind: "video" });
    const notAdopted = await addAsset({ kind: "video", adopted: false });
    const audio = await addAsset({ kind: "audio" });
    const good = await addAsset({ kind: "video" });
    const res = await ops({
      ops: [
        setBeat("beat_a", "video", undefined, { assetId: foreign }),
        setBeat("beat_a", "video", undefined, { assetId: notAdopted }),
        setBeat("beat_a", "video", undefined, { assetId: audio }),
        setBeat("beat_a", "video", undefined, { assetId: "not-a-uuid" }),
        setBeat("beat_a", "video", undefined, { assetId: good }),
      ],
    });
    const outcomes = res.json().outcomes;
    for (const o of outcomes.slice(0, 4)) expect(o).toMatchObject({ status: "rejected", rule: "asset" });
    expect(outcomes[0].message).toContain("第 1 拍的视频");
    expect(outcomes[4]).toEqual({ status: "applied" });
    expect(res.json().shot.beats[0].video).toEqual({ assetId: good });

    // 素材后来不可用了:已经接着的不拦别的保存(进问题清单),只拦新接上的
    await db.update(cAssets).set({ adopted: false }).where(eq(cAssets.id, good));
    const later = await ops({ ops: [setBeat("beat_b", "description", "船长缓缓转身", "船长回头")] });
    expect(later.json().outcomes).toEqual([{ status: "applied" }]);
    const voice = await ops({ ops: [{ op: "set", target: { kind: "line", beat: "beat_a", line: "line_a1" }, field: "voice", value: { asset: { assetId: audio }, text: "海很深,很静。" } }] });
    expect(voice.json().outcomes).toEqual([{ status: "applied" }]);
  });

  it("画布板(第 2A 期)和剧本一起保存:加图片节点并接首帧,同一个版本号;图要本作品已就绪的图片", async () => {
    const before = await getShot();
    expect(before.board).toEqual({ nodes: [], beats: [] });
    const image = await addAsset({ kind: "image" });
    const foreign = await addAsset({ project: otherProjectId, kind: "image" });
    const pending = await addAsset({ kind: "image", status: "pending", adopted: false });
    const node = (id: string, assetId: string) => ({ op: "insert", list: { kind: "nodes" }, item: { id, kind: "image", asset: { assetId } }, after: null });
    const res = await ops({
      ops: [
        node("n_foreign", foreign),
        node("n_pending", pending),
        node("n_ok", image),
        { op: "set", target: { kind: "beatBoard", beat: "beat_a" }, field: "first", value: { node: "n_ok" } },
        { op: "set", target: { kind: "beatBoard", beat: "beat_b" }, field: "last", value: { node: "n_ok" } },
      ],
    });
    const outcomes = res.json().outcomes;
    expect(outcomes[0]).toMatchObject({ status: "rejected", rule: "asset" });
    expect(outcomes[0].message).toContain("图片节点");
    expect(outcomes[1]).toMatchObject({ status: "rejected", rule: "asset" });
    expect(outcomes[2]).toEqual({ status: "applied" });
    expect(outcomes[3]).toEqual({ status: "applied" });
    expect(outcomes[4]).toMatchObject({ status: "rejected", rule: "shape" });
    expect(res.json().revision).toBe(before.revision + 1);
    expect(res.json().board).toEqual({ nodes: [{ id: "n_ok", kind: "image", asset: { assetId: image } }], beats: [{ beatId: "beat_a", first: { node: "n_ok" } }] });
    expect("board" in res.json().shot).toBe(false);
    const [row] = await db.select({ doc: cShots.doc, board: cShots.board }).from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId)));
    expect("board" in (row!.doc as object)).toBe(false);
    expect((row!.board as { beats: unknown[] }).beats).toHaveLength(1);
    expect((await getShot()).board.beats).toEqual([{ beatId: "beat_a", first: { node: "n_ok" } }]);
  });

  it("指定成片(第 2B 期):草稿视频节点要本作品已就绪的视频;接到口上 = 写 Beat.video 并删掉草稿,一批一个版本号;节点 id 不能占 @ 开头", async () => {
    const video = await addAsset({ kind: "video" });
    const image = await addAsset({ kind: "image" });
    const draft = (id: string, assetId: string) => ({ op: "insert", list: { kind: "nodes" }, item: { id, kind: "video", asset: { assetId } }, after: null });
    const first = await ops({ ops: [draft("n_video", video), draft("n_img", image), draft("@beat_a", video)] });
    expect(first.json().outcomes.map((o: { status: string; rule?: string }) => [o.status, o.rule ?? null])).toEqual([["applied", null], ["rejected", "asset"], ["rejected", "shape"]]);
    const rev = first.json().revision;
    const wire = await ops({
      ops: [
        setBeat("beat_b", "video", undefined, { assetId: video }),
        { op: "delete", list: { kind: "nodes" }, id: "n_video", old: { id: "n_video", kind: "video", asset: { assetId: video } }, after: null },
      ],
    });
    expect(wire.json().outcomes).toEqual([{ status: "applied" }, { status: "applied" }]);
    expect(wire.json().revision).toBe(rev + 1);
    expect(wire.json().shot.beats[1].video).toEqual({ assetId: video });
    expect(wire.json().board.nodes.some((n: { kind: string }) => n.kind === "video")).toBe(false);
    // 不放视频 = null;恢复用生成的 = 去掉字段
    const none = await ops({ ops: [setBeat("beat_b", "video", { assetId: video }, null)] });
    expect(none.json().shot.beats[1].video).toBeNull();
    const back = await ops({ ops: [setBeat("beat_b", "video", null, undefined)] });
    expect("video" in back.json().shot.beats[1]).toBe(false);
  });

  it("旧的整镜保存接口删掉了拍:画布板跟着对齐(第 2B 期删掉这个接口之前)", async () => {
    const get = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${secondShotId}`, headers: creator })).json();
    const start = await get();
    const first = start.shot.beats[0];
    const added = await ops({ ops: [{ op: "insert", list: { kind: "beats" }, item: { id: "deck_2", description: "浪打上来" }, after: first.id }] }, secondShotId);
    expect(added.json().outcomes).toEqual([{ status: "applied" }]);
    const wired = await ops({
      ops: [
        { op: "set", target: { kind: "beatBoard", beat: "deck_2" }, field: "first", value: { entity: "nobody" } },
        { op: "set", target: { kind: "beatBoard", beat: first.id }, field: "first", value: { beatEnd: "deck_2" } },
        { op: "insert", list: { kind: "nodes" }, item: { id: "n_ai", kind: "imageAi", owner: { beatId: "deck_2", when: "start" } }, after: null },
      ],
    }, secondShotId);
    expect(wired.json().outcomes).toEqual([{ status: "applied" }, { status: "applied" }, { status: "applied" }]);
    const save = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}/shots/${secondShotId}`, headers: creator, payload: { beats: [first] } }));
    expect(save.statusCode).toBe(200);
    expect((await get()).board).toEqual({ nodes: [{ id: "n_ai", kind: "imageAi" }], beats: [] });
  });

  it("@ 引用对不上不拦保存,进问题清单", async () => {
    const res = await ops({ ops: [setBeat("beat_b", "description", "船长回头", "@不存在的人 回头")] });
    expect(res.json().outcomes).toEqual([{ status: "applied" }]);
  });

  it("别人的作品、不存在的分镜:404", async () => {
    expect((await ops({ ops: [setBeat("beat_a", "durationMs", 4000, 4100)] }, shotId, other)).statusCode).toBe(404);
    expect((await ops({ ops: [setBeat("beat_a", "durationMs", 4000, 4100)] }, "no_such_shot")).statusCode).toBe(404);
  });
});

describe("分镜恢复点(ADR-080)", () => {
  const points = async () => (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points`, headers: creator })).json().items as Array<{ id: string; reason: string; revision: number; title: string | null; beats: number; lines: number }>;

  it("距离上一次改动超过 30 分钟后的第一次改动前,留一份整镜内容;紧接着的改动不再留", async () => {
    expect(await points()).toEqual([]);
    await db.update(cShots).set({ updatedAt: sql`now() - interval '31 minutes'` }).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId)));
    const before = await getShot();
    const res = await ops({ ops: [setBeat("beat_b", "description", "@不存在的人 回头", "船长看向海面")] });
    expect(res.json().outcomes).toEqual([{ status: "applied" }]);
    const list = await points();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reason: "idle", revision: before.revision, title: "舰桥", beats: 2, lines: 3 });

    await ops({ ops: [setBeat("beat_b", "description", "船长看向海面", "船长望向海面")] });
    expect(await points()).toHaveLength(1);

    // 没有改动的一批也不留
    await db.update(cShots).set({ updatedAt: sql`now() - interval '31 minutes'` }).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId)));
    await ops({ ops: [setBeat("beat_b", "description", "很久以前", "随便")] });
    expect(await points()).toHaveLength(1);
  });

  it("预览与恢复:恢复之前先给现在的内容留一个恢复点,版本号接着往上涨", async () => {
    const [point] = await points();
    const preview = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${point!.id}`, headers: creator });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().shot.beats[1].description).toBe("@不存在的人 回头");

    const before = await getShot();
    const restore = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${point!.id}/restore`, headers: creator });
    expect(restore.statusCode).toBe(200);
    expect(restore.json().revision).toBe(before.revision + 1);
    expect(restore.json().shot.beats[1].description).toBe("@不存在的人 回头");
    expect((await getShot()).shot).toEqual(restore.json().shot);
    expect((await getShot()).board).toEqual(restore.json().board);
    expect(preview.json().board).toEqual(restore.json().board);

    const list = await points();
    expect(list.map((p) => p.reason)).toEqual(["restore", "idle"]);
    expect(list[0]!.revision).toBe(before.revision);

    // 恢复之后的操作照常在新内容上重放
    const next = await ops({ ops: [setBeat("beat_b", "description", "@不存在的人 回头", "船长回头")] });
    expect(next.json().outcomes).toEqual([{ status: "applied" }]);
  });

  it("所属章节已经删了的恢复点:恢复时去掉所属章节", async () => {
    const [restorePoint] = (await points()).filter((p) => p.reason === "restore");
    // 恢复点里记着 ch_one;把作品的章节清掉
    const cleared = await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: creator, payload: { chapters: null } }));
    expect(cleared.statusCode).toBe(200);
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${restorePoint!.id}/restore`, headers: creator });
    expect(res.statusCode).toBe(200);
    expect(res.json().shot.chapter).toBeUndefined();
  });

  it("别人看不到也恢复不了;不存在的恢复点 404", async () => {
    const [point] = await points();
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${point!.id}`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${point!.id}/restore`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${shotId}/restore-points/${randomUUID()}`, headers: creator })).statusCode).toBe(404);
    // 换一个分镜的路径也找不到
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/shots/${secondShotId}/restore-points/${point!.id}`, headers: creator })).statusCode).toBe(404);
  });

  it("超过 30 天的恢复点看不到,下一次留恢复点时清掉;一天以前的批次记录写新批次时清掉", async () => {
    const [point] = await points();
    await db.update(cShotRestorePoints).set({ createdAt: sql`now() - interval '31 days'` }).where(eq(cShotRestorePoints.id, point!.id));
    expect((await points()).map((p) => p.id)).not.toContain(point!.id);
    await db.update(cShots).set({ updatedAt: sql`now() - interval '31 minutes'` }).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, shotId)));
    await db.update(cShotOpBatches).set({ createdAt: sql`now() - interval '2 days'` }).where(eq(cShotOpBatches.projectId, projectId));
    // 上一个用例恢复到的那份内容里,第二拍是「船长望向海面」
    const res = await ops({ ops: [setBeat("beat_b", "description", "船长望向海面", "船长望着我们")] });
    expect(res.json().outcomes).toEqual([{ status: "applied" }]);
    expect(await db.select().from(cShotRestorePoints).where(eq(cShotRestorePoints.id, point!.id))).toHaveLength(0);
    const batches = await db.select().from(cShotOpBatches).where(and(eq(cShotOpBatches.projectId, projectId), eq(cShotOpBatches.shotSlug, shotId)));
    expect(batches).toHaveLength(1);
  });
});
