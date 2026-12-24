import { describe, expect, it } from "vitest";
import { analyzePaths, type PlayBundle, type PlayRoute, type PlayShot } from "@actiwave/runtime-core";
import { storyVerdict } from "./story-check";

/** a - (b, c) - d:四章各一幕,b 里攒 1 点信任 */
const route: PlayRoute = {
  stops: [{ chapter: "a", entry: "a1" }, { chapter: "b", entry: "b1" }, { chapter: "c", entry: "c1" }, { chapter: "d", entry: "d1" }],
  links: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }, { from: "c", to: "d" }],
};
function bundle(over: PlayRoute | null = route, edges: Array<{ from: string; to: string }> = [{ from: "d1", to: "fin" }]): PlayBundle {
  const shot = (id: string, chapter: string): PlayShot => ({
    id, title: id, chapter, choices: [], effects: id === "b1" ? [{ key: "trust", op: "add", value: 1 }] : [],
    beats: [{ id: `${id}_b`, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" }],
  });
  const ids = ["a1", "b1", "c1", "d1"];
  return {
    schemaVersion: 1,
    meta: { title: "航线" },
    variables: [{ key: "trust", type: "number", initial: 0 }],
    codex: [],
    storylines: [{
      id: "main",
      title: "阿龙纳斯线",
      graph: {
        nodes: [{ id: "s", kind: "start" }, ...ids.map((x) => ({ id: x, kind: "shot" as const, shot: x })), { id: "fin", kind: "ending", shot: "fin" }],
        edges: [{ from: "s", to: "a1" }, ...edges],
      },
      ...(over ? { route: over } : {}),
    }],
    shots: { a1: shot("a1", "a"), b1: shot("b1", "b"), c1: shot("c1", "c"), d1: shot("d1", "d"), fin: shot("fin", "d") },
    chapters: ["a", "b", "c", "d"].map((id) => ({ id, title: `${id} 章` })),
  };
}
const check = (b: PlayBundle) => storyVerdict(b, analyzePaths(b));

describe("发布前检查的故事部分", () => {
  it("路线走得通:说有几种先后,不再另说故事走得通", () => {
    expect(check(bundle())).toMatchObject({ problems: [], lost: 0, routes: [{ title: "阿龙纳斯线", orders: "4 种" }], routed: true });
  });

  it("没有路线的线:每种选法都到结局才算走得通", () => {
    const line = [{ from: "a1", to: "b1" }, { from: "b1", to: "fin" }];
    expect(check(bundle(null, line))).toMatchObject({ problems: [], lost: 0, ways: 1, routes: [], routed: false });
    expect(check(bundle(null, line.slice(0, 1)))).toMatchObject({ problems: [], lost: 1, ways: 1 });
  });

  it("条件够不到、没有开头、没有下一章:一处一条,点过去是路线上那一章", () => {
    const locked = { ...route, stops: route.stops.map((s) => (s.chapter === "c" ? { ...s, condition: { var: "trust", op: "gte" as const, value: 4 } } : s)) };
    expect(check(bundle(locked)).problems).toEqual([
      expect.objectContaining({ title: "「c 章」永远打不开", action: "去改条件", target: { kind: "route", storyline: "main", chapter: "c" } }),
    ]);
    const b = bundle({ ...route, links: route.links.filter((l) => l.from !== "c") });
    // 没算出来的时候,不用算就知道的照样说
    expect(storyVerdict(b, null).problems.map((p) => p.title)).toEqual(["「c 章」没有下一章"]);
  });

  it("先后能自己挑的章里把数设死:说一声,不拦发布", () => {
    const gated = { ...route, stops: route.stops.map((s) => (s.chapter === "d" ? { ...s, condition: { var: "trust", op: "gte" as const, value: 0 } } : s)) };
    const b = bundle(gated);
    b.shots.c1!.effects = [{ key: "trust", op: "set", value: 2 }];
    expect(check(b)).toMatchObject({ problems: [], notes: [{ title: "「c 章」把「trust」直接设为 2", target: { kind: "shot", shot: "c1" } }] });
    expect(check(bundle(gated)).notes).toEqual([]);
  });
});
