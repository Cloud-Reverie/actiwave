import { describe, expect, it } from "vitest";
import {
  awpkgUrlOf,
  buildManifest,
  dataPathOf,
  isFilesUrl,
  rewriteBundleUrls,
  scanBundleUrls,
  sha256Hex,
  storageKeyOf,
} from "./awpkg";

/** PlayBundle 代表性形状:覆盖 meta/codex/selection/shots 的全部已知 URL 字段位 + 嵌套 graph */
const bundle = {
  schemaVersion: 1,
  meta: { title: "雨停之前", coverUrl: "/api/files/p1/cover.png" },
  variables: [],
  codex: [
    {
      id: "lin",
      name: "林晚",
      portraitUrl: "/api/files/p1/portrait/lin.png",
      fullFrontUrl: "/api/files/p1/full/lin.png",
    },
  ],
  selection: {
    candidates: [
      { storylineId: "main", character: "lin", portraitUrl: "/api/files/p1/portrait/lin.png" },
    ],
  },
  storylines: [{ id: "main", graph: { note: "无资产字符串不误伤", href: "https://example.com/x" } }],
  shots: {
    s1: {
      id: "s1",
      beats: [{ id: "b1", videoUrl: "/api/files/p1/videos/b1.mp4" }],
      choices: [],
      bgmUrl: null,
    },
  },
};

describe("scanBundleUrls", () => {
  it("收集全部 /api/files/ URL(嵌套/数组/null),保持首次出现序", () => {
    expect(scanBundleUrls(bundle)).toEqual([
      "/api/files/p1/cover.png",
      "/api/files/p1/portrait/lin.png",
      "/api/files/p1/full/lin.png",
      "/api/files/p1/videos/b1.mp4",
    ]);
  });
  it("重复 URL 去重(portrait 同 key 复用场景)", () => {
    const urls = scanBundleUrls(bundle);
    expect(urls.length).toBe(new Set(urls).size);
  });
  it("无资产时返回空数组;非 URL 字符串(外链/普通文本)不收集", () => {
    expect(scanBundleUrls({ a: "https://x/y.mp4", b: 1, c: null, d: [{ e: "文本" }] })).toEqual([]);
    expect(scanBundleUrls(null)).toEqual([]);
  });
});

describe("rewriteBundleUrls", () => {
  it("深遍历重写为 awpkg://{key},外链与结构原样保留,不改入参", () => {
    const before = JSON.stringify(bundle);
    const out = rewriteBundleUrls(bundle) as typeof bundle;
    expect(out.meta.coverUrl).toBe("awpkg://p1/cover.png");
    expect(out.codex[0]!.portraitUrl).toBe("awpkg://p1/portrait/lin.png");
    expect(out.shots.s1!.beats[0]!.videoUrl).toBe("awpkg://p1/videos/b1.mp4");
    expect(out.storylines[0]!.graph.href).toBe("https://example.com/x");
    expect(out.shots.s1!.bgmUrl).toBeNull();
    expect(JSON.stringify(bundle)).toBe(before);
  });

  it("作品主题与回廊设置原样进导出包(ADR-053)", () => {
    const theme = { version: 1, name: "鎏金", source: "preset", preset: "gilt", mode: "dark", palette: { bg: "#0a1620", ink: "#f2ece0" } };
    const gallery = { enabled: true, spoiler: "names" };
    const out = rewriteBundleUrls({ ...bundle, theme, gallery }) as typeof bundle & { theme: unknown; gallery: unknown };
    expect(out.theme).toEqual(theme);
    expect(out.gallery).toEqual(gallery);
  });

  it("选择卡的待机片段（ADR-063 C8）随包导出，区间原样保留", () => {
    const idles = { c1: { clips: [{ url: "/api/files/p1/idle/a.mp4", from: 1, to: 3 }, { url: "/api/files/p1/idle/b.mp4" }] } };
    const withIdle = { ...bundle, shots: { s9: { id: "s9", beats: [], choices: [], effects: [], idles } } };
    expect(scanBundleUrls(withIdle)).toEqual(expect.arrayContaining(["/api/files/p1/idle/a.mp4", "/api/files/p1/idle/b.mp4"]));
    const out = rewriteBundleUrls(withIdle) as { shots: Record<string, { idles: typeof idles }> };
    expect(out.shots.s9!.idles.c1.clips).toEqual([{ url: awpkgUrlOf("p1/idle/a.mp4"), from: 1, to: 3 }, { url: awpkgUrlOf("p1/idle/b.mp4") }]);
  });
});

describe("url/key/path 换算", () => {
  it("prefix 判定与 key 提取往返", () => {
    expect(isFilesUrl("/api/files/a/b.mp4")).toBe(true);
    expect(isFilesUrl("https://cdn/api/files/a.mp4")).toBe(false);
    const key = storageKeyOf("/api/files/p/x.png");
    expect(key).toBe("p/x.png");
    expect(awpkgUrlOf(key)).toBe("awpkg://p/x.png");
    expect(dataPathOf(key)).toBe("data/p/x.png");
  });
});

describe("buildManifest", () => {
  it("files 带 key→path/size/sha256 映射,format/schemaVersion 锁 v1", () => {
    const body = new TextEncoder().encode("hello");
    const m = buildManifest({
      projectId: "p1",
      version: 3,
      title: "t",
      files: [{ key: "p1/a.mp4", size: body.byteLength, sha256: sha256Hex(body) }],
      generator: "test",
      createdAt: new Date("2026-09-08T00:00:00Z"),
    });
    expect(m.format).toBe("awpkg");
    expect(m.schemaVersion).toBe(1);
    expect(m.bundle).toBe("bundle.json");
    expect(m.files[0]).toEqual({
      key: "p1/a.mp4",
      path: "data/p1/a.mp4",
      size: 5,
      sha256: sha256Hex(body),
    });
  });
});

describe("纹样包全景随导出打包（B3）", () => {
  it("扫描到 skin.assets 里的全景地址，改写成包内路径；没用到的纹样包素材不会出现", () => {
    const bundle = {
      skin: {
        kit: {},
        assets: { backdrop: { landscape: "/api/files/packs/tang-palace/1/backdrop/landscape.webp", portrait: "/api/files/packs/tang-palace/1/backdrop/portrait.webp" } },
      },
    };
    const urls = scanBundleUrls(bundle);
    expect(urls).toEqual(["/api/files/packs/tang-palace/1/backdrop/landscape.webp", "/api/files/packs/tang-palace/1/backdrop/portrait.webp"]);
    expect(urls.some((u) => u.includes("steampunk") || u.includes("future-tech"))).toBe(false);
    const rewritten = rewriteBundleUrls(bundle) as typeof bundle;
    expect(rewritten.skin.assets.backdrop.landscape).not.toContain("/api/files/");
  });
});
