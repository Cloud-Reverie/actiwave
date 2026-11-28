import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { getPreset, normalizeTheme } from "@actiwave/theme";
import { createTestApp } from "./app";
import { env } from "../src/config";
import { setFontSubsetterForTest } from "../src/modules/projects/player-fonts";
import { storage } from "../src/infra/storage";

/**
 * 发布时的播放器网页字体(A3b):唐·宫阙作品发布生成字体子集,进发布包、发布文件清单与版本文件绑定;
 * 没有声明字体的主题、源字体缺失时都正常发布、不带字体。子集器换成假实现,不依赖 26 MB 的真实字体。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;
let token: string;
let fontDir: string;
let seenText = "";
const as = () => ({ authorization: `Bearer ${token}` });
const savedDir = env.PLAYER_FONT_DIR;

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
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("font"), password: "password123" } });
  token = r.json().accessToken as string;
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: as() });
  fontDir = await mkdtemp(join(tmpdir(), "aw-fonts-"));
  await writeFile(join(fontDir, "LXGWWenKai-Regular.ttf"), "source-font");
  env.PLAYER_FONT_DIR = fontDir;
  setFontSubsetterForTest(async (font, text) => {
    seenText = text;
    return new TextEncoder().encode(`woff2:${font.toString()}:${[...text].length}`);
  });
});

afterAll(async () => {
  setFontSubsetterForTest(null);
  env.PLAYER_FONT_DIR = savedDir;
  await rm(fontDir, { recursive: true, force: true });
  await app.close();
  await pg.end();
});

const tang = normalizeTheme(getPreset("tang")!.theme);

describe("发布时的播放器网页字体(A3b)", () => {
  it("唐·宫阙:子集写进发布包、发布文件清单与版本文件绑定,文字含作品文本与界面文案", async () => {
    const id = await publishWith(tang);
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
    expect(bundle.fonts).toHaveLength(1);
    expect(bundle.fonts[0].family).toBe("LXGW WenKai");
    expect(bundle.fonts[0].url).toMatch(new RegExp(`/api/files/${id}/fonts/[0-9a-f]{24}\\.woff2$`));
    for (const ch of "灯下来信上元夜宫门开始游戏剧情回廊Settings") expect(seenText).toContain(ch);
    expect(seenText).not.toContain("/api/files/");

    const [version] = await pg`select id, file_manifest from c_project_versions where project_id = ${id} and version = 1`;
    const entry = (version!.file_manifest as Array<{ url: string; mime: string; size: number }>).find((f) => f.url === bundle.fonts[0].url);
    expect(entry).toMatchObject({ mime: "font/woff2" });
    const [bound] = await pg`select count(*)::int as n from c_version_files where version_id = ${version!.id} and url = ${bundle.fonts[0].url}`;
    expect(bound!.n).toBe(1);
    const key = decodeURIComponent(bundle.fonts[0].url.split("/api/files/")[1]);
    expect(new TextDecoder().decode(await storage.get(key))).toMatch(/^woff2:source-font:\d+$/);

    const manifest = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/manifest` })).json();
    expect(JSON.stringify(manifest)).toContain(bundle.fonts[0].url.split("/api/files/")[1]);
  });

  it("主题没有声明字体:不带字体", async () => {
    const id = await publishWith(normalizeTheme(getPreset("ink")!.theme));
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
    expect(bundle.fonts).toBeUndefined();
  });

  it("源字体缺失:照常发布,不带字体", async () => {
    env.PLAYER_FONT_DIR = join(fontDir, "missing");
    try {
      const id = await publishWith(tang);
      const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json();
      expect(bundle.fonts).toBeUndefined();
    } finally {
      env.PLAYER_FONT_DIR = fontDir;
    }
  });
});
