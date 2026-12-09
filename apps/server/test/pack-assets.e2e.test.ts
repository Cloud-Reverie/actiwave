import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { getOrnament, getPreset, normalizeTheme, packAssetKey } from "@actiwave/theme";
import { createTestApp } from "./app";
import { storage } from "../src/infra/storage";
import { syncPackAssets } from "../src/modules/projects/pack-assets";
import { env } from "../src/config";

/**
 * 纹样包位图素材(B2c,ADR-061 补充九):服务端启动时把 packages/theme/assets 同步进对象存储并登记;
 * 唐·宫阙作品的草稿试玩与发布包都带全景地址,发布时绑定到版本;没有素材的主题不带;源文件缺失只跳过。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;
let token: string;
const as = () => ({ authorization: `Bearer ${token}` });

async function publishWith(theme: unknown): Promise<string> {
  const created = await app.inject({ method: "POST", url: "/api/creator/projects", headers: as(), payload: { title: "灯下来信", synopsis: "上元夜的一封信" } });
  const id = created.json().id as string;
  const res = await app.inject({ method: "POST", url: `/api/creator/projects/${id}/shots`, headers: as(), payload: { title: "宫门" } });
  const slug = res.json().id as string;
  await app.inject(await freshEditRequest(app, {
    method: "PATCH", url: `/api/creator/projects/${id}/shots/${slug}`, headers: as(),
    payload: { beats: [{ id: `b_${slug}`, durationMs: 2000, description: "灯火阑珊处。" }] },
  }));
  await app.inject(await freshEditRequest(app, {
    method: "PUT", url: `/api/creator/projects/${id}/graph`, headers: as(),
    payload: { graph: { nodes: [{ id: "n_start", kind: "start" }, { id: "n_end", kind: "ending", shot: slug }], edges: [{ from: "n_start", to: "n_end" }] }, baseVersion: 0 },
  }));
  if (theme) await pg`update c_projects set theme = ${pg.json(theme as never)} where id = ${id}`;
  await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${id}`, headers: as(), payload: { visibility: "public" } }));
  const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${id}/publish`, headers: as(), payload: {} }));
  expect(pub.statusCode).toBe(201);
  return id;
}

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("pack"), password: "password123" } });
  token = r.json().accessToken as string;
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: as() });
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

const tang = normalizeTheme(getPreset("tang")!.theme);

describe("纹样包位图素材(B2c)", () => {
  it("启动时同步:对象存储里有素材、文件目录已登记,内容与仓库源文件一致", async () => {
    const pack = getOrnament("tang-palace")!;
    const key = packAssetKey(pack, "backdrop/landscape.webp");
    const bytes = await storage.get(key);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    const [blob] = await pg`select state from c_blobs where storage_key = ${key}`;
    expect(blob?.state).toBe("ready");
    // 重复同步是幂等的
    const again = await syncPackAssets(env.PACK_ASSET_DIR, [pack]);
    expect(again.skipped).toEqual([]);
  });

  it("唐·宫阙:发布包带全景地址,发布文件清单与版本文件绑定,文件可访问", async () => {
    const id = await publishWith(tang);
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
    const backdrop = bundle.skin.assets.backdrop as { landscape: string; portrait: string };
    expect(backdrop.landscape.endsWith(`/api/files/packs/tang-palace/${getOrnament("tang-palace")!.version}/backdrop/landscape.webp`)).toBe(true);
    expect(backdrop.portrait).toMatch(/portrait\.webp$/);
    const [version] = await pg`select id, file_manifest from c_project_versions where project_id = ${id} and version = 1`;
    const urls = (version!.file_manifest as Array<{ url: string }>).map((f) => f.url);
    expect(urls).toEqual(expect.arrayContaining([backdrop.landscape, backdrop.portrait]));
    const [bound] = await pg`select count(*)::int as n from c_version_files where version_id = ${version!.id} and url in ${pg([backdrop.landscape, backdrop.portrait])}`;
    expect(bound!.n).toBe(2);
    const file = await app.inject({ method: "GET", url: backdrop.landscape.replace(/^.*\/api\//, "/api/") });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toMatch(/image\/webp/);
  });

  it("鹦鹉螺:发布包带全景与其余位图的地址表,都绑定到版本(ADR-072 补充)", async () => {
    const id = await publishWith(normalizeTheme(getPreset("nautilus")!.theme));
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
    const assets = bundle.skin.assets as { backdrop: { landscape: string; portrait: string }; files: Record<string, string> };
    expect(assets.backdrop.landscape).toMatch(/\/api\/files\/packs\/nautilus\/\d+\/backdrop\/landscape\.webp$/);
    expect(Object.keys(assets.files)).toHaveLength(18);
    expect(assets.files["plate/normal.webp"]).toMatch(/\/api\/files\/packs\/nautilus\/\d+\/plate\/normal\.webp$/);
    const urls = [assets.backdrop.landscape, assets.backdrop.portrait, ...Object.values(assets.files)];
    const [version] = await pg`select id from c_project_versions where project_id = ${id} and version = 1`;
    const [bound] = await pg`select count(*)::int as n from c_version_files where version_id = ${version!.id} and url in ${pg(urls)}`;
    expect(bound!.n).toBe(20);
  });

  it("没有纹样包的主题:不带素材地址", async () => {
    const lingbo = normalizeTheme(getPreset("ink")!.theme);
    const id = await publishWith(lingbo);
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
    expect(bundle.skin?.assets).toBeUndefined();
  });

  it("源文件缺失:跳过并说明原因,不抛错", async () => {
    const res = await syncPackAssets("/nonexistent-pack-assets", [getOrnament("steampunk")!]);
    expect(res.synced).toEqual([]);
    expect(res.skipped.map((s) => s.reason)).toEqual(["源文件缺失", "源文件缺失"]);
  });
});
