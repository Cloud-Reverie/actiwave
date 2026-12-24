import { describe, expect, it } from "vitest";
import { editPlaceOf, lastEditOf, recordLastEdit } from "./last-edit";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe("editPlaceOf", () => {
  it("recognises editor pages", () => {
    expect(editPlaceOf("/create/projects/p1")).toEqual({ projectId: "p1", label: "作品结构" });
    expect(editPlaceOf("/create/projects/p1/codex")?.label).toBe("人物与场景");
    expect(editPlaceOf("/create/projects/p1/graph/")?.label).toBe("剧情");
    expect(editPlaceOf("/create/projects/p1/route")?.label).toBe("章节路线");
    expect(editPlaceOf("/create/projects/p1/graph/shot/s0_prologue")?.label).toBe("分镜工作台");
    expect(editPlaceOf("/create/projects/p1/frames")?.label).toBe("画面与视频");
    expect(editPlaceOf("/create/projects/p1/translate")?.label).toBe("翻译");
  });

  it("ignores non-editing pages", () => {
    for (const p of ["/create/projects/p1/overview", "/create/projects/p1/play", "/create/projects/p1/publish", "/create/projects/p1/paths", "/create/projects/new", "/create/tasks", "/"]) {
      expect(editPlaceOf(p)).toBeNull();
    }
  });
});

describe("recordLastEdit / lastEditOf", () => {
  it("falls back to the story graph without a record", () => {
    expect(lastEditOf("p1", memoryStorage())).toEqual({ href: "/create/projects/p1/graph", label: "剧情" });
  });

  it("remembers the latest editor page with its query", () => {
    const s = memoryStorage();
    recordLastEdit("/create/projects/p1/codex", "?type=scene", s, 1);
    recordLastEdit("/create/projects/p1/overview", "", s, 2);
    recordLastEdit("/create/projects/p1/graph/shot/s1", "storyline=main", s, 3);
    expect(lastEditOf("p1", s)).toEqual({ href: "/create/projects/p1/graph/shot/s1?storyline=main", label: "分镜工作台" });
  });

  it("keeps works apart and survives broken storage", () => {
    const s = memoryStorage();
    recordLastEdit("/create/projects/p1/codex", "", s, 1);
    recordLastEdit("/create/projects/p2/frames", "", s, 2);
    expect(lastEditOf("p1", s).label).toBe("人物与场景");
    expect(lastEditOf("p2", s).label).toBe("画面与视频");
    s.setItem("actiwave.lastEdit.v1", "{not json");
    expect(lastEditOf("p1", s).label).toBe("剧情");
  });

  it("keeps only the most recent works", () => {
    const s = memoryStorage();
    for (let i = 0; i < 35; i++) recordLastEdit(`/create/projects/w${i}/codex`, "", s, i);
    expect(lastEditOf("w0", s).label).toBe("剧情");
    expect(lastEditOf("w34", s).label).toBe("人物与场景");
  });
});
