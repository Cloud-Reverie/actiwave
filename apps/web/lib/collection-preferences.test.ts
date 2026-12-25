import { describe, expect, it } from "vitest";
import {
  readCollectionPreferences,
  sizeKey,
  viewKey,
} from "./collection-preferences";
import { hasAssetDock, isCanvasPath, isImmersivePath, projectIdFromPath } from "./immersive";
const storage = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
});
describe("collection preferences", () => {
  it("migrates the old size globally but keeps page size local", () => {
    const s = storage({
      "actiwave.projects-view:v1": JSON.stringify({ size: "lg", pageSize: 50 }),
    });
    expect(readCollectionPreferences(s, "projects")).toMatchObject({
      size: "lg",
      pageSize: 50,
    });
    expect(readCollectionPreferences(s, "public")).toMatchObject({
      size: "lg",
      pageSize: 20,
    });
  });
  it("v2 shared size wins; modes and filters stay scoped", () => {
    const s = storage({
      [sizeKey]: "sm",
      [viewKey("projects")]: JSON.stringify({
        mode: "list",
        pageSize: 10,
        filters: { q: "雨", bad: 12 },
      }),
    });
    expect(readCollectionPreferences(s, "projects")).toEqual({
      size: "sm",
      mode: "list",
      pageSize: 10,
      filters: { q: "雨" },
    });
    expect(readCollectionPreferences(s, "assets")).toMatchObject({
      size: "sm",
      mode: "cards",
      filters: {},
    });
  });
  it("corrupt or inaccessible storage is safe", () => {
    for (const s of [
      storage({ [viewKey("projects")]: "{" }),
      {
        getItem: () => {
          throw new Error("blocked");
        },
      },
    ])
      expect(readCollectionPreferences(s, "projects")).toMatchObject({
        size: "md",
        mode: "cards",
        pageSize: 20,
      });
  });
});
describe("surface routing", () => {
  it("only actual playback hides the site frame", () => {
    for (const path of ["/works/abc/play", "/create/projects/abc/play/"])
      expect(isImmersivePath(path)).toBe(true);
    for (const path of [
      "/create/projects/abc",
      "/create/projects/abc/graph",
      "/create/projects/abc/overview",
      "/works/abc/play/other",
      null,
    ])
      expect(isImmersivePath(path)).toBe(false);
  });
  it("画布页铺满工作区;概览、人物与场景、发布是普通页面", () => {
    for (const suffix of ["", "/graph", "/route", "/graph/shot/s1"])
      expect(isCanvasPath(`/create/projects/abc${suffix}`)).toBe(true);
    for (const suffix of [
      "/overview",
      "/codex",
      "/publish",
      "/play",
      "/graph/shot/s1/other",
    ])
      expect(isCanvasPath(`/create/projects/abc${suffix}`)).toBe(false);
    expect(projectIdFromPath("/create/projects/abc/overview")).toBe("abc");
    expect(projectIdFromPath("/create/new")).toBeNull();
  });
  it("素材栏在剧情、分镜画布和人物与场景", () => {
    for (const suffix of ["/codex", "/graph", "/graph/shot/s1"]) expect(hasAssetDock(`/create/projects/abc${suffix}`)).toBe(true);
    for (const suffix of ["", "/route", "/frames", "/overview"]) expect(hasAssetDock(`/create/projects/abc${suffix}`)).toBe(false);
  });
});
