import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { analyzePaths, type PlayBundle } from "@actiwave/runtime-core";
import { getOrnament } from "@actiwave/theme";
import { createTestApp } from "./app";
import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { env } from "../src/config";
import { setFontSubsetterForTest } from "../src/modules/projects/player-fonts";

/**
 * 未来科技测试作品（播放器皮肤 B4）：用剧本导入建一部只有几幕的英文作品（不带图片、不触发生成），
 * 发布后发布包带未来科技的版式套装、西文网页字体（Chakra Petch）与全景地址。夹具也可在创作端手动导入试玩。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;
let token: string;
let fontDir: string;
let seenText = "";
const as = () => ({ authorization: `Bearer ${token}` });
const savedDir = env.PLAYER_FONT_DIR;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("future"), password: "password123" } });
  token = r.json().accessToken as string;
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: as() });
  fontDir = await mkdtemp(join(tmpdir(), "aw-fonts-"));
  await writeFile(join(fontDir, "ChakraPetch-Regular.ttf"), "source-font");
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

describe("未来科技测试作品（B4）", () => {
  it("剧本导入 → 发布：套装、西文字体、全景都进发布包，两条结局路径", async () => {
    const script = JSON.parse(await readFile(join(__dirname, "fixtures/future-tech-demo.script.json"), "utf8"));
    const imported = await app.inject({ method: "POST", url: "/api/creator/projects/import", headers: as(), payload: { script } });
    expect(imported.statusCode, imported.body).toBe(201);
    const id = imported.json().id as string;

    await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${id}`, headers: as(), payload: { visibility: "public" } }));
    const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${id}/publish`, headers: as(), payload: {} }));
    expect(pub.statusCode, pub.body).toBe(201);
    const { bundle } = (await app.inject({ method: "GET", url: `/api/works/${id}/versions/1/bundle` })).json() as { bundle: PlayBundle & Record<string, any> };

    expect(bundle.skin.kit).toMatchObject(getOrnament("future-tech")!.kit!);
    expect(bundle.fonts).toEqual([expect.objectContaining({ family: "Chakra Petch" })]);
    for (const ch of "Signal from Kepler Station") expect(seenText).toContain(ch);
    expect(bundle.skin.assets.backdrop.landscape.endsWith(`/api/files/packs/future-tech/${getOrnament("future-tech")!.version}/backdrop/landscape.webp`)).toBe(true);
    expect(analyzePaths(bundle).rows.flatMap((r) => r.samples).map((p) => [p.choices.map((c) => c.label).join(">"), p.shot])).toEqual([
      ["Answer it", "answer"],
      ["Cut the line", "silence"],
    ]);
  });
});
