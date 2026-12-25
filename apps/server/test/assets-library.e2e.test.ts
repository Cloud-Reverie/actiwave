import { freshEditRequest } from './helpers';
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";
import { AssetsService } from "../src/modules/assets/assets.service";

/**
 * 资产库 e2e(ADR-025):上传工作流 / 目录树 / AI 子树只读 / 槽位换图(variant)/
 * 引用删除保护 / 采纳自动归类。multipart body 手工构造(boundary + Buffer),
 * 直接沿用 @fastify/multipart 的解析路径,不经 server 内部实现。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;
/** 与 server 同款默认目录推导(cwd=apps/server → code/var/storage) */
const storageDir = process.env.STORAGE_DIR ?? join(process.cwd(), "..", "..", "var", "storage");

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function multipart(parts: Array<{ name: string; filename: string; type: string; data: Buffer }>) {
  const boundary = "----actiwaveBoundary7d1a2c";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\ncontent-disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\ncontent-type: ${p.type}\r\n\r\n`,
      ),
    );
    chunks.push(p.data);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

describe("资产库 e2e(ADR-025)", () => {
  const maker = uniqueUsername("maker");
  const intruder = uniqueUsername("intruder");
  let token: string;
  let intruderToken: string;
  let projectId: string;
  let entitySlug: string;

  it("前置:创作者 + 作品 + 实体卡", async () => {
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
      payload: { title: "资产库测试作品" },
    });
    projectId = created.json().id;
    const entity = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/codex`,
      headers: { authorization: `Bearer ${token}` },
      payload: { type: "character", name: "林探长" },
    });
    expect(entity.statusCode).toBe(201);
    entitySlug = entity.json().slug;
  });

  // ---------- 上传 ----------

  it("multipart 上传 2 张图 → 201,文件卡带路径与 URL;文件可直出", async () => {
    const { payload, headers } = multipart([
      { name: "files", filename: "hero 主角.png", type: "image/png", data: PNG },
      { name: "files", filename: "scene.jpeg", type: "image/jpeg", data: Buffer.concat([PNG, PNG]) },
    ]);
    const res = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/upload`,
      headers: { authorization: `Bearer ${token}`, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.files).toHaveLength(2);
    expect(body.files[0]).toMatchObject({ name: "hero 主角", path: "hero 主角", source: "upload", kind: "image", size: PNG.length });
    expect(body.files[1].path).toBe("scene");
    expect(body.files[0].url).toMatch(/^\/api\/files\//);

    const fileRes = await app.inject({ method: "GET", url: body.files[0].url });
    expect(fileRes.statusCode).toBe(200);
    expect(fileRes.headers["content-type"]).toBe("image/png");
  });

  it("非白名单类型 → 400;超限(11MB)→ 413", async () => {
    const bad = multipart([{ name: "files", filename: "a.txt", type: "text/plain", data: Buffer.from("hi") }]);
    const res1 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/upload`,
      headers: { authorization: `Bearer ${token}`, ...bad.headers },
      payload: bad.payload,
    });
    expect(res1.statusCode).toBe(400);

    const big = multipart([{ name: "files", filename: "big.png", type: "image/png", data: Buffer.alloc(11 * 1024 * 1024, 1) }]);
    const res2 = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/upload`,
      headers: { authorization: `Bearer ${token}`, ...big.headers },
      payload: big.payload,
    });
    expect(res2.statusCode).toBe(413);
  });

  // ---------- 目录 ----------

  let folderId: string;

  it("建目录 → 重复名 400 → 顶层保留名 AI 400 → 空目录可删", async () => {
    const auth = { authorization: `Bearer ${token}` };
    const ok = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/folders`,
      headers: auth,
      payload: { name: "素材包" },
    });
    expect(ok.statusCode).toBe(201);
    folderId = ok.json().id;

    const dup = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/folders`,
      headers: auth,
      payload: { name: "素材包" },
    });
    expect(dup.statusCode).toBe(400);

    const reserved = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/folders`,
      headers: auth,
      payload: { name: "AI" },
    });
    expect(reserved.statusCode).toBe(400);

    const tmp = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/folders`,
      headers: auth,
      payload: { name: "待删" },
    });
    const del = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/assets/folders/${tmp.json().id}`,
      headers: auth,
    });
    expect(del.statusCode).toBe(200);
  });

  it("嵌套深度 >5 → 400;含文件的目录删除 → 409", async () => {
    const auth = { authorization: `Bearer ${token}` };
    let parent: string | undefined;
    const chain: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/assets/folders`,
        headers: auth,
        payload: { name: `d${i}`, parentId: parent },
      });
      expect(res.statusCode).toBe(201);
      parent = res.json().id;
      chain.push(parent);
    }
    const tooDeep = await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/folders`,
      headers: auth,
      payload: { name: "d5", parentId: chain[4] },
    });
    expect(tooDeep.statusCode).toBe(400);

    // 素材包(第 1 层)上传一张图后变非空 → 409
    const up = multipart([{ name: "files", filename: "inner.png", type: "image/png", data: PNG }]);
    await app.inject({
      method: "POST",
      url: `/api/creator/projects/${projectId}/assets/upload?folderId=${folderId}`,
      headers: { authorization: `Bearer ${token}`, ...up.headers },
      payload: up.payload,
    });
    const del = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/assets/folders/${folderId}`,
      headers: auth,
    });
    expect(del.statusCode).toBe(409);
  });

  it("目录内容:面包屑 + 子目录 + 文件卡(path 含目录前缀)", async () => {
    const root = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/library`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(root.statusCode).toBe(200);
    const rootBody = root.json();
    expect(rootBody.breadcrumb).toEqual([{ id: null, name: "资产库测试作品" }]);
    expect(rootBody.folders.map((f: { name: string }) => f.name)).toContain("素材包");
    expect(rootBody.files.map((f: { path: string }) => f.path)).toEqual(
      expect.arrayContaining(["hero 主角", "scene"]),
    );

    const sub = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/library?folderId=${folderId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const subBody = sub.json();
    expect(subBody.breadcrumb.map((c: { name: string }) => c.name)).toEqual(["资产库测试作品", "素材包"]);
    expect(subBody.files).toHaveLength(1);
    expect(subBody.files[0].path).toBe("素材包/inner");
  });

  it("全项目扁平文件列表(选图浮层数据源)", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/files?kind=image`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const paths = res.json().files.map((f: { path: string }) => f.path);
    expect(paths).toEqual(expect.arrayContaining(["hero 主角", "scene", "素材包/inner"]));
  });

  // ---------- 槽位换图 ----------

  let uploadedAssetId: string;

  it("槽位挂上传图:立即落库,画布数据(codexList)可见 URL", async () => {
    const files = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/files`,
      headers: { authorization: `Bearer ${token}` },
    });
    uploadedAssetId = files.json().files.find((f: { path: string }) => f.path === "hero 主角").assetId;

    const res = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
      headers: { authorization: `Bearer ${token}` },
      payload: { slot: "portrait", assetId: uploadedAssetId },
    }));
    expect(res.statusCode).toBe(200);
    const portrait = res.json().media.slots.find((s: { slot: string }) => s.slot === "portrait");
    expect(portrait.url).toMatch(/hero|assets\//);

    const codex = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/codex`,
      headers: { authorization: `Bearer ${token}` },
    });
    const e = codex.json().entities.find((x: { slug: string }) => x.slug === entitySlug);
    expect(e.media.slots.find((s: { slot: string }) => s.slot === "portrait").url).toBeTruthy();
  });

  it("AI 图组文件跨槽位挂图:variant 定位来源文件;非法 variant → 400", async () => {
    // 直接落一行图组 AI 资产(ready,单槽 full_front)——不经过 agent,验证引用语义
    const [row] = await pg`
      INSERT INTO c_assets (id, project_id, kind, storage_key, status, provenance, source)
      VALUES (${randomUUID()}::uuid, ${projectId}, 'image', ${`${projectId}/assets/${randomUUID()}`}, 'ready',
        ${pg.json({ skill: "test.imageset", entitySlug, items: [{ slot: "full_front", prompt: "p", ext: "jpg" }] })}, 'ai')
      RETURNING id`;
    const ok = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
      headers: { authorization: `Bearer ${token}` },
      payload: { slot: "full_left", assetId: row.id, variant: "full_front" },
    }));
    expect(ok.statusCode).toBe(200);
    const slot = ok.json().media.slots.find((s: { slot: string }) => s.slot === "full_left");
    expect(slot.url).toMatch(/full_front\.jpg$/); // variant 优先于槽位名解析

    const bad = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
      headers: { authorization: `Bearer ${token}` },
      payload: { slot: "full_right", assetId: row.id, variant: "nope" },
    }));
    expect(bad.statusCode).toBe(400);
  });

  it("采纳缺文件时整体拒绝,原地址与文件仍保留", async () => {
    const id = randomUUID();
    const key = `${projectId}/tmp/${id}`;
    const { createStorage } = await import("@actiwave/storage");
    const storage = createStorage();
    await storage.put(`${key}/full_front.png`, PNG);
    await pg`insert into c_assets (id, project_id, kind, status, source, storage_key, provenance)
      values (${id}::uuid, ${projectId}::uuid, 'image', 'ready', 'ai', ${key},
        ${pg.json({ items: [{ slot: "full_front", prompt: "p", ext: "png" }, { slot: "full_back", prompt: "p", ext: "png" }] })})`;
    const adopt = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${id}/adopt`, headers: { authorization: `Bearer ${token}` } });
    expect(adopt.statusCode).toBe(409);
    expect((await pg`select storage_key from c_assets where id = ${id}`)[0]!.storage_key).toBe(key);
    expect(await storage.get(`${key}/full_front.png`)).toEqual(new Uint8Array(PNG));
  });

  it("改编者删除共享资产引用,原作者文件仍可读取", async () => {
    const otherProject = await app.inject({ method: "POST", url: "/api/creator/projects", headers: { authorization: `Bearer ${intruderToken}` }, payload: { title: "共享引用测试" } });
    const id = randomUUID();
    await pg`insert into c_assets (id, project_id, kind, status, source, storage_key)
      select ${id}::uuid, ${otherProject.json().id}::uuid, kind, status, source, storage_key from c_assets where id = ${uploadedAssetId}`;
    const file = await pg`select storage_key from c_assets where id = ${uploadedAssetId}`;
    const url = `/api/files/${file[0]!.storage_key}`;
    const before = await app.inject({ method: "GET", url });
    expect(before.statusCode).toBe(200);
    const deleted = await app.inject({ method: "DELETE", url: `/api/creator/projects/${otherProject.json().id}/assets/${id}`, headers: { authorization: `Bearer ${intruderToken}` } });
    expect(deleted.statusCode).toBe(200);
    expect(await pg`select id from c_assets where id = ${id}`).toHaveLength(0);
    const after = await app.inject({ method: "GET", url });
    expect(after.statusCode).toBe(200);
    expect(after.rawPayload).toEqual(before.rawPayload);
  });

  it("清空槽位 → 引用移除;被引用资产删除 → 409;清空后删除 → 200,保留共享文件", async () => {
    const auth = { authorization: `Bearer ${token}` };
    const del1 = await app.inject({ method: "DELETE", url: `/api/creator/projects/${projectId}/assets/${uploadedAssetId}`, headers: auth });
    expect(del1.statusCode).toBe(409); // portrait 槽位正引用它
    expect(del1.json().message).toContain("林探长");

    const clear = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
      headers: auth,
      payload: { slot: "portrait", assetId: null },
    }));
    expect(clear.statusCode).toBe(200);
    expect(clear.json().media.slots.find((s: { slot: string }) => s.slot === "portrait")).toBeUndefined();

    // 清空后可删逻辑记录;迁移期必须保留旧 URL(其他项目/历史发布可能引用)。
    const files = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/assets/files`, headers: auth });
    const url = files.json().files.find((f: { path: string }) => f.path === "hero 主角")?.url;
    const del2 = await app.inject({ method: "DELETE", url: `/api/creator/projects/${projectId}/assets/${uploadedAssetId}`, headers: auth });
    expect(del2.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(200);
  });

  // ---------- 设定图自动归类(AI 子树) ----------

  it("设定图归在 AI/{实体名} 目录,用上就进素材库;AI 资产与系统目录不可删", async () => {
    const assetId = randomUUID();
    const filing = await app.get(AssetsService).entityImageFiling(projectId, entitySlug, "林探长", "头像");
    const tmpDir = join(storageDir, projectId, "tmp", assetId);
    await mkdir(tmpDir, { recursive: true });
    await writeFile(join(tmpDir, "portrait.png"), PNG);
    await pg`
      INSERT INTO c_assets (id, project_id, kind, storage_key, status, folder_id, display_name, provenance)
      VALUES (${assetId}::uuid, ${projectId}, 'image', ${`${projectId}/tmp/${assetId}`}, 'ready', ${filing.folderId}, ${filing.displayName},
        ${pg.json({ skill: "test.imageset", entitySlug, items: [{ slot: "portrait", prompt: "p", ext: "png" }] })})`;

    const pick = await app.inject(await freshEditRequest(app, {
      method: "PUT",
      url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
      headers: { authorization: `Bearer ${token}` },
      payload: { slot: "portrait", assetId, variant: "portrait" },
    }));
    expect(pick.statusCode).toBe(200);

    // AI 子树:根 → 实体目录(显示名=实体当前名)
    const root = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/library`,
      headers: { authorization: `Bearer ${token}` },
    });
    const aiFolder = root.json().folders.find((f: { name: string }) => f.name === "AI");
    expect(aiFolder?.kind).toBe("system");
    const aiSub = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/library?folderId=${aiFolder.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const entityFolder = aiSub.json().folders.find((f: { entitySlug: string | null }) => f.entitySlug === entitySlug);
    expect(entityFolder?.name).toBe("林探长");
    expect(entityFolder?.kind).toBe("system");

    const entityFiles = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}/assets/library?folderId=${entityFolder.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(entityFiles.json().files.map((f: { path: string }) => f.path)).toEqual([`AI/林探长/头像`]);

    // 只读保护
    const delFolder = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/assets/folders/${aiFolder.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delFolder.statusCode).toBe(403);
    const delAsset = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}/assets/${assetId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delAsset.statusCode).toBe(403);

    // 清理测试落盘文件(tmp 已 move,只需清 assets)
    await rm(join(storageDir, projectId), { recursive: true, force: true });
  });

  // ---------- 归属隔离 ----------

  it("他人视角:作品/资产/目录一律 404", async () => {
    const auth = { authorization: `Bearer ${intruderToken}` };
    expect(
      (await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/assets/library`, headers: auth })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({
        method: "POST",
        url: `/api/creator/projects/${projectId}/assets/folders`,
        headers: auth,
        payload: { name: "x" },
      })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject(await freshEditRequest(app, {
        method: "PUT",
        url: `/api/creator/projects/${projectId}/codex/${entitySlug}/slots`,
        headers: auth,
        payload: { slot: "portrait", assetId: null },
      }))).statusCode,
    ).toBe(404);
  });
});
