import { describe, expect, it } from "vitest";
import {
  readCollectionPreferences,
  sizeKey,
  viewKey,
} from "./collection-preferences";
import { isCanvasPath, isImmersivePath, projectIdFromPath } from "./immersive";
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
  it("overview and publish are pages, all editors stay canvas workspaces", () => {
    for (const suffix of ["", "/codex", "/graph", "/route", "/graph/shot/s1"])
      expect(isCanvasPath(`/create/projects/abc${suffix}`)).toBe(true);
    for (const suffix of [
      "/overview",
      "/publish",
      "/play",
      "/graph/shot/s1/other",
    ])
      expect(isCanvasPath(`/create/projects/abc${suffix}`)).toBe(false);
    expect(projectIdFromPath("/create/projects/abc/overview")).toBe("abc");
    expect(projectIdFromPath("/create/new")).toBeNull();
  });
});
