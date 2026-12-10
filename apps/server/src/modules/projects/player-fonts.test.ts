import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getPreset, normalizeTheme } from "@actiwave/theme";
import type { PlayBundle } from "@actiwave/runtime-core";
import { buildPlayerFont, bundleText, playerFontOf } from "./player-fonts";

describe("播放器网页字体(A3b)", () => {
  it("作品文字去掉文件地址,并入界面文案与 ASCII", () => {
    const text = bundleText({ meta: { title: "雨夜", coverUrl: "/api/files/p/龘.png" }, shots: { a: { narration: "灯火", url: "https://x.y/靐.png" } } });
    for (const ch of "雨夜灯火开始游戏Start AZ09") expect(text).toContain(ch);
    expect(text).not.toContain("龘");
    expect(text).not.toContain("靐");
  });

  it("只有声明了正文字体的纹样包才要字体", () => {
    expect(playerFontOf({ theme: normalizeTheme(getPreset("tang")!.theme) })?.family).toBe("LXGW WenKai");
    expect(playerFontOf({ theme: normalizeTheme(getPreset("nautilus")!.theme) })?.family).toBe("Old Standard TT");
    expect(playerFontOf({ theme: normalizeTheme(getPreset("ink")!.theme) })).toBeNull();
    expect(playerFontOf({})).toBeNull();
  });

  // 真实字体只在本机下载过时验证(26 MB,不进仓库):LXGW_FONT_DIR 指向含 LXGWWenKai-Regular.ttf 的目录
  const dir = process.env.LXGW_FONT_DIR ?? "";
  it.skipIf(!dir || !existsSync(join(dir, "LXGWWenKai-Regular.ttf")))("真实字体:生成 WOFF2 子集,体积远小于源字体", async () => {
    const bundle = { meta: { title: "灯下来信" }, theme: normalizeTheme(getPreset("tang")!.theme) } as unknown as PlayBundle;
    const font = await buildPlayerFont("p1", bundle, dir);
    expect(font).not.toBeNull();
    expect(new TextDecoder().decode(font!.bytes.slice(0, 4))).toBe("wOF2");
    expect(font!.bytes.byteLength).toBeLessThan(400_000);
    expect(font!.storageKey).toMatch(/^p1\/fonts\/[0-9a-f]{24}\.woff2$/);
  });
});
