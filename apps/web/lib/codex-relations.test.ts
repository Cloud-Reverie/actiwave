import { describe, expect, it } from "vitest";
import { appearancesOf, coOccurring } from "./codex-relations";

const data = {
  lines: [
    { slug: "main", title: "主线" },
    { slug: "b", title: "支线" },
  ],
  shots: [
    { slug: "s1", title: "开场", entities: ["ent_a", "ent_b"], lines: ["main"] },
    { slug: "s2", title: null, entities: ["ent_a", "ent_c", "ent_b"], lines: ["main", "b"] },
    { slug: "s3", title: "孤镜", entities: ["ent_a", "ent_c"], lines: [] },
    { slug: "s4", title: "无关", entities: ["ent_b"], lines: ["b"] },
  ],
};

describe("appearancesOf", () => {
  it("groups shots by storyline, loose shots last", () => {
    const r = appearancesOf(data, "ent_a");
    expect(r.total).toBe(3);
    expect(r.groups.map((g) => [g.line?.slug ?? null, g.shots.map((s) => s.slug)])).toEqual([
      ["main", ["s1", "s2"]],
      ["b", ["s2"]],
      [null, ["s3"]],
    ]);
  });
  it("is empty without data or hits", () => {
    expect(appearancesOf(undefined, "ent_a")).toEqual({ total: 0, groups: [] });
    expect(appearancesOf(data, "ent_z").groups).toEqual([]);
  });
});

describe("coOccurring", () => {
  it("ranks other entities by shared shots", () => {
    expect(coOccurring(data, "ent_a")).toEqual([
      { slug: "ent_b", count: 2 },
      { slug: "ent_c", count: 2 },
    ]);
    expect(coOccurring(data, "ent_b", 1)).toEqual([{ slug: "ent_a", count: 2 }]);
  });
});
