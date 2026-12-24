import { describe, expect, it } from "vitest";
import { MapSpot, type ChapterRoute } from "@actiwave/dsl";
import { bends, freeMapSpot, mapLinks, patchMap, planLinks, planView, tryStart, tryView, tryWalk, withBends, withLook, withSpot } from "./route-look";
import type { StopCard } from "./route-view";

const links = (...pairs: string[]) => pairs.map((p) => ({ from: p[0]!, to: p[1]! }));
/** a →(b → c | d | x,要条件)→ e */
const route = (over: Partial<ChapterRoute> = {}): ChapterRoute => ({
  on: true,
  stops: ["a", "b", "c", "d", "x", "e"].map((chapter) => ({ chapter, ...(chapter === "x" ? { condition: { var: "trust", op: "gte" as const, value: 2 }, lockedHint: "还不信任你" } : {}) })),
  links: links("ab", "bc", "ad", "ax", "ce", "de", "xe"),
  ...over,
});
const cards = new Map(route().stops.map(({ chapter }) => [chapter, { chapter, title: chapter.toUpperCase(), first: chapter === "a", pictureUrl: `/${chapter}.jpg` } as StopCard]));
const states = (r: ReturnType<typeof tryView>) => Object.fromEntries(r.stops.map((s) => [s.chapter, s.state]));

describe("卡片与地图", () => {
  it("第一次换成地图,每一处按先后摆上去;换回卡片,摆好的都留着", () => {
    const map = withLook(route(), "map");
    expect(map.stops.every((s) => MapSpot.safeParse(s.spot).success)).toBe(true);
    const at = Object.fromEntries(map.stops.map((s) => [s.chapter, s.spot!]));
    expect(at.a!.x).toBeLessThan(at.b!.x);
    expect(at.b!.x).toBeLessThan(at.e!.x);
    const moved = withSpot(map, "b", { x: 0.33333, y: 0.2 });
    const back = withLook(moved, "cards");
    expect(back.look).toBeUndefined();
    expect(withLook(back, "map").stops.find((s) => s.chapter === "b")!.spot).toEqual({ x: 0.333, y: 0.2 });
  });

  it("收到角落的不再有位置;放回图上时不压着别处", () => {
    const map = withSpot(withLook(route(), "map"), "x", undefined);
    expect(map.stops.find((s) => s.chapter === "x")).not.toHaveProperty("spot");
    expect(mapLinks(map).some((l) => l.from === "x" || l.to === "x")).toBe(false);
    const spot = freeMapSpot(map);
    for (const s of map.stops) if (s.spot) expect(Math.hypot(s.spot.x - spot.x, s.spot.y - spot.y)).toBeGreaterThan(0.08);
  });

  it("设置里清空的那一项不留在数据里", () => {
    expect(patchMap(route({ map: { here: "船在这里" } }), { here: undefined, trail: false }).map).toEqual({ trail: false });
  });
});

describe("线怎么弯", () => {
  const map = withLook(route(), "map");
  it("没配过时给默认那道弧的顶;配了照配的,反着读也对", () => {
    expect(bends(map, "a", "b")).toHaveLength(1);
    const bent = withBends(map, "a", "b", [{ x: 0.1, y: 0.9 }, { x: 0.2, y: 0.8 }]);
    expect(bends(bent, "a", "b")).toEqual([{ x: 0.1, y: 0.9 }, { x: 0.2, y: 0.8 }]);
    expect(bends(bent, "b", "a")).toEqual([{ x: 0.2, y: 0.8 }, { x: 0.1, y: 0.9 }]);
  });

  it("同一对地方只留一条;恢复原样后不留空数据", () => {
    const twice = withBends(withBends(map, "a", "b", [{ x: 0.1, y: 0.1 }]), "a", "b", [{ x: 0.2, y: 0.2 }]);
    expect(twice.map!.legs).toEqual([{ from: "a", to: "b", via: [{ x: 0.2, y: 0.2 }] }]);
    expect(withBends(twice, "a", "b", []).map).toEqual({});
  });
});

describe("预览", () => {
  it("摆地点时每一处都亮着;线都画出来,走过的样子只画一段,关掉就不画", () => {
    const map = withLook(route(), "map");
    const view = planView(map, cards, {});
    expect(new Set(view.stops.map((s) => s.state))).toEqual(new Set(["open"]));
    expect(view.stops.every((s) => s.spot && s.title)).toBe(true);
    expect(planLinks(map).filter((l) => l.walked)).toHaveLength(1);
    expect(planLinks(patchMap(map, { trail: false })).some((l) => l.walked)).toBe(false);
  });

  it("自己选的底图带地址,卡片式不带地图", () => {
    const map = patchMap(withLook(route(), "map"), { picture: { assetId: "p" }, aside: " " });
    expect(planView(map, cards, { p: "/map.webp" }).map).toEqual({ pictureUrl: "/map.webp" });
    expect(planView(withLook(map, "cards"), cards, { p: "/map.webp" })).not.toHaveProperty("map");
  });

  it("试一下从第一次真要挑的地方开始;要条件的先锁着,带着提示", () => {
    const start = tryStart(route(), cards);
    expect(start).toEqual({ walked: ["a"], choices: 2 });
    const view = tryView(route(), cards, {}, start.walked);
    expect(states(view)).toEqual({ a: "visited", b: "open", c: "ahead", d: "open", x: "locked", e: "ahead" });
    expect(view.stops.find((s) => s.chapter === "x")!.hint).toBe("还不信任你");
  });

  it("去了 e 会错过没去的,先提醒;作者关了提醒就不说", () => {
    const at = (r: ChapterRoute) => tryView(r, cards, {}, ["a", "d"]).stops.find((s) => s.chapter === "e")!;
    expect(at(route()).closes).toEqual({ chapters: ["b", "x"], hidden: 1 });
    expect(at(route({ warn: false }))).not.toHaveProperty("closes");
  });

  it("走到头就停;只剩要条件的一处时放行,不会卡住", () => {
    expect(tryWalk(route(), cards, ["a", "d", "e"])).toEqual({ walked: ["a", "d", "e"], choices: 0 });
    const gate = route({ links: links("ax", "xe") });
    expect(tryStart(gate, cards)).toEqual({ walked: ["a", "x", "e"], choices: 0 });
  });
});
