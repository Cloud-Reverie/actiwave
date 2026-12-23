import { freshEditRequest } from './helpers';
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { getOrnament } from "@actiwave/theme";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername, saveShot } from "./helpers";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { UsersRepository } from "../src/modules/users/users.repository";

/**
 * 发布与消费域 e2e(ADR-028):剧情流/选角卡管理 → playdata 校验 → publish 版本快照 →
 * works 匿名三端点 → offline 404 → unlisted 直链 → 权限(纯 user 对 publish 403)。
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

describe("发布与消费域(e2e,ADR-028)", () => {
  const maker = uniqueUsername("pub");
  let token: string;
  let projectId: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

  /** 组装一个可发布的完整项目:2 人物 + 2 线(共享镜象镜 s_open)+ 选择卡 + 实体变量 */
  async function buildPlayableProject(): Promise<void> {
    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: auth(),
      payload: { title: "双视角测试", synopsis: "e2e 发布验证" },
    });
    projectId = created.json().id;

    // 实体卡:两个人物 + 一个场景
    for (const e of [
      { type: "character", name: "沈砚", profile: "侦探。" },
      { type: "character", name: "顾晚秋", profile: "歌女。" },
      { type: "scene", name: "雾巷", profile: "" },
    ]) {
      const res = await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/codex`,
        headers: auth(),
        payload: e,
      });
      expect(res.statusCode).toBe(201);
    }

    // 变量:全局 hp + 实体变量 顾晚秋.信任(ADR-028)
    const codex = (
      await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers: auth() })
    ).json().entities as Array<{ slug: string; name: string; type: string }>;
    const gu = codex.find((c) => c.name === "顾晚秋")!;
    const shen = codex.find((c) => c.name === "沈砚")!;
    const alley = codex.find((c) => c.type === "scene")!;
    const upd = await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: auth(),
      payload: {
        variables: [
          { key: "hp", type: "number", initial: 100 },
          { key: "trust", entity: gu.slug, type: "number", initial: 0 },
        ],
        visibility: "public",
      },
    }));
    expect(upd.statusCode).toBe(200);

    // 分镜:共享镜象镜 + 各线自有镜 + 结局
    const mkShot = async (slug: string, description: string, extra: Record<string, unknown> = {}) => {
      const res = await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/shots`,
        headers: auth(),
        payload: { title: slug },
      });
      const realSlug = res.json().id as string;
      const put = await saveShot(app, {
        url: `/api/creator/projects/${projectId}/shots/${realSlug}`,
        headers: auth(),
        payload: {
          beats: [{ id: `b_${slug}`, durationMs: 2000, description }],
          ...extra,
        },
      });
      expect(put.statusCode).toBe(200);
      return realSlug;
    };
    const sOpen = await mkShot("open", "@雾巷 雨夜,脚步声由远及近。");
    const sA = await mkShot("a", "@沈砚 查看怀表。", {
      choices: [
        {
          id: "ch_a",
          anchorBeat: "b_a",
          narration: "怎么办?",
          options: [
            { id: "opt1", label: "追问", effects: [{ key: "trust", entity: gu.slug, op: "add", value: 1 }] },
            { id: "opt2", label: "沉默", effects: [] },
          ],
        },
      ],
    });
    const sB = await mkShot("b", "@顾晚秋 回首。");
    const endA = await mkShot("end_a", "真相大白。");
    const endB = await mkShot("end_b", "入雾。");

    // 第二条剧情线
    const line2 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/storylines`,
      headers: auth(),
      payload: { title: "顾晚秋线" },
    });
    expect(line2.statusCode).toBe(201);
    const line2Slug = line2.json().slug as string;
    const line2Version = line2.json().version as number;

    // 每线建图:main=沈砚线,line2=顾晚秋线;共享 s_open(镜象)
    const graphOf = (ownShot: string, endShot: string, guardOnOwn = false) => ({
      nodes: [
        { id: "n_start", kind: "start" },
        { id: "n_open", kind: "shot", shot: sOpen },
        { id: "n_own", kind: "shot", shot: ownShot },
        { id: "n_end", kind: "ending", shot: endShot },
      ],
      edges: [
        { from: "n_start", to: "n_open" },
        { from: "n_open", to: "n_own", ...(guardOnOwn ? { guard: { var: "trust", entity: gu.slug, op: "gte", value: 99 } } : {}) },
        { from: "n_open", to: "n_end", label: "兜底" },
        { from: "n_own", to: "n_end" },
      ],
    });
    // main:项目建后无线行,baseVersion=0 走插入;line2:createStoryline 已建行(version=1),乐观锁用其版本
    for (const [slug, graph, baseVersion] of [
      ["main", graphOf(sA, endA), 0],
      [line2Slug, graphOf(sB, endB, true), line2Version],
    ] as const) {
      const save = await app.inject(await freshEditRequest(app, {
        method: "PUT",
        url: `/api/creator/projects/${projectId}/graph?storyline=${slug}`,
        headers: auth(),
        payload: { graph, baseVersion },
      }));
      expect(save.statusCode).toBe(200);
    }

    // 选角卡(沈砚→main,顾晚秋→line2)
    const sel = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/selection`,
      headers: auth(),
      payload: {
        prompt: "选择你的视角",
        candidates: [
          { character: shen.slug, storyline: "main" },
          { character: gu.slug, storyline: line2Slug },
        ],
      },
    }));
    expect(sel.statusCode).toBe(200);
    expect(sel.json().storylines).toHaveLength(2);
  }

  it("前置:建可发布项目", async () => {
    token = await registerAndBecomeCreator(maker);
    await buildPlayableProject();
  });

  it("storylines 视图:两线 + 选角卡", async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/storylines`, headers: auth() });
    expect(res.statusCode).toBe(200);
    const view = res.json();
    expect(view.storylines.map((s: { title: string }) => s.title)).toContain("顾晚秋线");
    expect(view.selection?.candidates).toHaveLength(2);
  });

  it("playdata:选角卡候选已解析(intro 兜底 profile)、镜象镜在两线共享同一份数据", async () => {
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/playdata`, headers: auth() });
    expect(res.statusCode).toBe(200);
    const bundle = res.json();
    expect(bundle.selection.candidates[1].intro).toBe("歌女。");
    expect(bundle.storylines).toHaveLength(2);
    const used = bundle.storylines.flatMap((l: { graph: { nodes: { shot: string }[] } }) =>
      l.graph.nodes.filter((n: { kind: string }) => n.kind !== "start").map((n: { shot: string }) => n.shot),
    );
    expect(used.filter((s: string) => s === used[0]).length).toBeGreaterThanOrEqual(2); // s_open 被两线引用
    expect(bundle.variables.some((v: { entity?: string }) => v.entity)).toBe(true); // 实体变量
  });

  it("选角卡非法(候选绑不存在的线)→ 400", async () => {
    const res = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/selection`,
      headers: auth(),
      payload: {
        candidates: [
          { character: "shen_x", storyline: "main" },
          { character: "gu_x", storyline: "line_ghost" },
        ],
      },
    }));
    expect(res.statusCode).toBe(400);
  });

  it("前置:作品用一份基于唐·宫阙的自有主题(ADR-061 补充六)", async () => {
    await pg`update c_projects set theme = ${pg.json({ version: 1, id: "t_original00000000", name: "唐 · 微调", source: "custom", basedOn: "tang",
      mode: "dark", palette: { bg: "#1b1512", ink: "#f1e6d2", primary: "#d6a650", exit: "#9c7a3c", idle: "#5a4a3e", accent: "#c0392b" },
      frame: "chamfer", plaque: "tang-cloud", track: { style: "double", meander: true }, ending: "tang-baoxiang", marker: "seal",
      backdrop: { cover: 0.35, blur: 18, wash: 0.6, texture: "tang-palace" }, font: "serif", ornament: "tang-palace" })} where id = ${projectId}`;
  });

  it("publish → v1;works 列表/详情/Bundle 匿名可访", async () => {
    const pub = await app.inject(await freshEditRequest(app, {
      method: "POST",
      url: `/api/creator/projects/${projectId}/publish`,
      headers: auth(),
      payload: { changelog: "首版" },
    }));
    expect(pub.statusCode).toBe(201);
    expect(pub.json().version).toBe(1);

    const list = await app.inject({ method: "GET", url: "/api/works?limit=10" });
    expect(list.statusCode).toBe(200);
    const item = list.json().items.find((w: { id: string }) => w.id === projectId);
    expect(item).toMatchObject({ title: "双视角测试", latestVersion: 1 });
    expect(item.author.nickname).toBeTruthy();

    const detail = await app.inject({ method: "GET", url: `/api/works/${projectId}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().premise).toBe("");

    const bundle = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/bundle` });
    expect(bundle.statusCode).toBe(200);
    expect(bundle.json().bundle.selection.candidates).toHaveLength(2); // 信封 {version,bundle}(存档按版本隔离)
    // 发布固化(ADR-061 补充五):皮肤快照带整套版式与纹样包图形,与主题同时出现
    const { theme, skin } = bundle.json().bundle;
    expect(theme).toMatchObject({ ornament: "tang-palace", plaque: "tang-cloud", id: "t_original00000000" });
    // 发布包冻结的是已实现的版式(ADR-061 补充七):唐·宫阙的套装里 A5～A7 已上线的槽位生效,面板(scroll)还没实现,仍是现状
    expect(skin.kit).toMatchObject({ title: "menu", subtitle: "caption", choices: "row", button: "tang-cloud", panel: "scroll", badge: "tang-plum", ending: "seal" });
    expect(skin.pack).toMatchObject({ id: "tang-palace", version: getOrnament("tang-palace")!.version });
    expect(skin.pack.plaques["tang-cloud"]).toBeTruthy();
    expect(skin.pack.badges["tang-plum"]).toBeTruthy();
    expect(skin.pack.player.rodCap).toBeTruthy();
    expect(skin.pack).not.toHaveProperty("sources");
    const bundleV1 = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/1/bundle` });
    expect(bundleV1.statusCode).toBe(200);
    const bundleV9 = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/9/bundle` });
    expect(bundleV9.statusCode).toBe(404);
  });

  it("发布后新增秘密草稿:指定v1改编仅复制发布源,公开入口按快照开放", async () => {
    await pg`update c_projects set allow_remix = true where id = ${projectId}`;
    await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers: auth(),
      payload: { type: "character", name: "未发布秘密人物", profile: "不可泄露" } });
    const other = await registerAndBecomeCreator(uniqueUsername("remixer"));
    const before = await pg`select count(*)::int as n from c_projects`;
    const remix = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/works/${projectId}/remix`, headers: { authorization: `Bearer ${other}` }, payload: {} }));
    expect(remix.statusCode).toBe(201);
    const cards = await pg`select name from c_codex_entities where project_id=${remix.json().projectId}`;
    expect(cards.map(c=>c.name)).not.toContain("未发布秘密人物");
    // 改编带上原作主题,复制成改编作品自己的一份(新 id,ADR-061 补充六)
    const [copy] = await pg`select theme from c_projects where id=${remix.json().projectId}`;
    expect(copy!.theme).toMatchObject({ source: "custom", basedOn: "tang", ornament: "tang-palace", plaque: "tang-cloud" });
    expect(copy!.theme.id).toMatch(/^t_[0-9a-f]{16}$/);
    expect(copy!.theme.id).not.toBe("t_original00000000");
    expect(Object.keys(copy!.theme.player)).toHaveLength(13);
    expect((await pg`select count(*)::int as n from c_projects`)[0]!.n).toBe(before[0]!.n+1);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}` })).json().remixable).toBe(true);
    const list = (await app.inject({ method: "GET", url: "/api/works?limit=50" })).json();
    expect(list.items.find((w: { id: string }) => w.id === projectId).remixable).toBe(true);
  });

  it("新手示例:管理员选一部,新人打开就得到自己的一份,再打开还是那一份;不能复制了就看不到(ADR-094)", async () => {
    const boss = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("boss"), password: "password123" } });
    await app.get(UsersRepository).grantRole(boss.json().user.id, "admin");
    await app.get(CasbinService).reload();
    const admin = { authorization: `Bearer ${boss.json().accessToken}` };
    const newbie = { authorization: `Bearer ${await registerAndBecomeCreator(uniqueUsername("newbie"))}` };
    const view = async () => (await app.inject({ method: "GET", url: "/api/creator/sample", headers: newbie })).json();
    const open = () => app.inject({ method: "POST", url: "/api/creator/sample/open", headers: newbie });
    const pick = (id: string | null, headers = admin) => app.inject({ method: "PUT", url: "/api/admin/sample", headers, payload: { projectId: id } });

    expect(await view()).toEqual({ work: null });
    expect((await open()).statusCode).toBe(404);
    expect((await pick(projectId, newbie)).statusCode).toBe(403);
    const set = await pick(projectId);
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json().work).toMatchObject({ id: projectId, usable: true });
    expect((await view()).work).toMatchObject({ id: projectId, title: "双视角测试", copyId: null });

    const copy = await open();
    expect(copy.statusCode, copy.body).toBe(200);
    expect((await open()).json()).toEqual(copy.json());
    expect((await view()).work.copyId).toBe(copy.json().projectId);
    expect((await pg`select title, status, sample from c_projects where id = ${copy.json().projectId}`)[0]).toEqual({ title: "双视角测试·示例", status: "draft", sample: false });

    // 自己的那一份是没公开的草稿,不能当示例;选错了,原来选的还在
    expect((await pick(copy.json().projectId)).statusCode).toBe(409);
    expect((await app.inject({ method: "GET", url: "/api/admin/sample", headers: admin })).json().work.id).toBe(projectId);
    await pg`update c_projects set allow_remix = false where id = ${projectId}`;
    expect(await view()).toEqual({ work: null });
    expect((await app.inject({ method: "GET", url: "/api/admin/sample", headers: admin })).json().work).toMatchObject({ usable: false });
    await pg`update c_projects set allow_remix = true where id = ${projectId}`;
    expect((await pick(null)).json()).toEqual({ work: null });
  });

  it("导出产物 done → works 列表/详情带 downloads(下载弹层数据源)", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/exports`,
      headers: auth(),
      payload: {},
    });
    expect(created.statusCode).toBe(201);
    const jobId = created.json().id as string;
    // 模拟 builder 交产物:置 done + storageKey + 产物大小(跳过真实 flutter 构建)
    await pg`update c_export_jobs set status = 'done', storage_key = ${`${projectId}/exports/${jobId}.app.zip`}, file_count = 3, total_bytes = 108550966, updated_at = now() where id = ${jobId}`;

    const list = await app.inject({ method: "GET", url: "/api/works?limit=10" });
    expect(list.statusCode).toBe(200);
    const items = list.json().items as Array<{ id: string; downloads: unknown[] }>;
    expect(items.every((w) => Array.isArray(w.downloads))).toBe(true); // 无产物项目=空数组
    const item = items.find((w) => w.id === projectId)!;
    expect(item.downloads).toHaveLength(1);
    expect(item.downloads[0]).toMatchObject({ target: "macos-app", version: 1, sizeBytes: 108550966 });
    expect((item.downloads[0] as { url: string }).url).toContain("/api/files/");

    const detail = await app.inject({ method: "GET", url: `/api/works/${projectId}` });
    expect(detail.json().downloads).toHaveLength(1);
  });

  it("再 publish → v2;v1 bundle 不变", async () => {
    const v1 = (await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/1/bundle` })).json();
    const pub = await app.inject(await freshEditRequest(app, {
      method: "POST",
      url: `/api/creator/projects/${projectId}/publish`,
      headers: auth(),
      payload: {},
    }));
    expect(pub.json().version).toBe(2);
    const v1After = (await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/1/bundle` })).json();
    expect(v1After).toEqual(v1);
    const latest = await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/bundle` });
    expect(latest.json().bundle.meta.title).toBe("双视角测试");
  });

  it("封面直接用刚出好的首帧(ADR-094):没采纳过也能选,发布出去玩家看得到;没出好的不行", async () => {
    const image = async (status: string) => {
      const [id, blob] = [randomUUID(), randomUUID()];
      await pg`insert into c_assets (id, project_id, kind, status, adopted, provenance, storage_key) values (${id}, ${projectId}, 'image', ${status}, false, ${pg.json({ beatId: "b_open" })}, ${`blobs/${id}.png`})`;
      await pg`insert into c_blobs (id, backend, storage_key, sha256, size, mime, state) values (${blob}, 'local', ${`blobs/${id}.png`}, ${"0".repeat(64)}, 1, 'image/png', 'ready')`;
      await pg`insert into c_asset_files (asset_id, slot, blob_id) values (${id}, '', ${blob})`;
      return id;
    };
    const setCover = async (coverAssetId: string | null) =>
      app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${projectId}`, headers: auth(), payload: { coverAssetId } }));
    expect((await setCover(await image("generating"))).statusCode).toBe(400);
    const cover = await image("ready");
    expect((await setCover(cover)).statusCode).toBe(200);
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: auth(), payload: {} }));
    expect(pub.statusCode, pub.body).toBe(201);
    expect(pub.json().version).toBe(3);
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/bundle` })).json();
    expect(bundle.meta.coverUrl).toContain(`blobs/${cover}.png`);
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: auth() })).json()).toMatchObject({ status: "published", publishedVersion: 3 });
    expect((await setCover(null)).statusCode).toBe(200);
  });

  it("offline → works 三端点全 404(列表/详情/bundle);详情里的已发布版本号还在", async () => {
    const off = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/offline`, headers: auth(), payload: {} });
    expect(off.statusCode).toBe(200);
    expect(off.json().status).toBe("offline");
    expect((await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}`, headers: auth() })).json()).toMatchObject({ status: "offline", publishedVersion: 3 });
    expect((await app.inject({ method: "GET", url: "/api/works?limit=50" })).json().items).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/1/bundle` })).statusCode).toBe(404);
  });

  it("unlisted:直链可玩但不进列表;private:全 404", async () => {
    // 恢复发布并转 unlisted
    await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${projectId}/publish`, headers: auth(), payload: {} }));
    await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: auth(),
      payload: { visibility: "unlisted" },
    }));
    expect((await app.inject({ method: "GET", url: "/api/works?limit=50" })).json().items).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/bundle` })).statusCode).toBe(200);

    await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: auth(),
      payload: { visibility: "private" },
    }));
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/works/${projectId}/versions/latest/bundle` })).statusCode).toBe(404);
  });

  it("删除剧情流:选角卡绑定行自动摘除;最后一条不可删", async () => {
    const lines = (
      await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/storylines`, headers: auth() })
    ).json().storylines as Array<{ slug: string }>;
    const second = lines.find((l) => l.slug !== "main")!;

    const del = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/storylines/${second.slug}`,
      headers: auth(),
    });
    expect(del.statusCode).toBe(200);
    const view = (
      await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/storylines`, headers: auth() })
    ).json();
    expect(view.storylines).toHaveLength(1);
    // 摘后剩 1 行卡保留(ADR-039:单主角也走选角画面;仅摘空才整卡清除)
    expect(view.selection).toMatchObject({ candidates: [{ storyline: "main" }] });

    const last = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/storylines/main`,
      headers: auth(),
    });
    expect(last.statusCode).toBe(400);
  });

  it("归属隔离:他人 playdata/publish/offline → 404", async () => {
    const other = await registerAndBecomeCreator(uniqueUsername("spy"));
    for (const [method, path] of [
      ["GET", `/api/creator/projects/${projectId}/playdata`],
      ["POST", `/api/creator/projects/${projectId}/publish`],
      ["POST", `/api/creator/projects/${projectId}/offline`],
    ] as const) {
      const res = await app.inject(await freshEditRequest(app, { method, url: path, headers: { authorization: `Bearer ${other}` }, payload: {} }));
      expect(res.statusCode).toBe(404);
    }
  });

  it("空白作品自带一条只有「开始」的主线:读得出试玩数据(网页据此说还差什么),不可发布,400 里写明要改哪里", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: auth(),
      payload: { title: "空壳" },
    });
    const emptyId = created.json().id;
    const pd = await app.inject({ method: "GET", url: `/api/creator/projects/${emptyId}/playdata`, headers: auth() });
    expect(pd.statusCode).toBe(200);
    expect(pd.json().storylines).toMatchObject([{ id: "main", title: "主线", graph: { nodes: [{ id: "start", kind: "start" }], edges: [] } }]);
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${emptyId}/publish`, headers: auth(), payload: {} }));
    expect(pub.statusCode).toBe(400);
    expect(pub.json().problems.map((p: { title: string }) => p.title)).toEqual(["「主线」还没有结局", "「主线」还没有分镜"]);
    expect(pub.json().message).toContain("「主线」还没有结局：");
  });
});
