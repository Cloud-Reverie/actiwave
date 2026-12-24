import { describe, expect, it } from "vitest";
import type { ChapterRoute } from "@actiwave/dsl";
import { applyRouteOp, invertRouteOp, keepMineRoute, linkPosition, type RouteOp } from "./route-ops";

/** A 走完可以去 B、D;B 之后是 C;C、D 都到 E */
const route: ChapterRoute = {
  on: true,
  stops: [{ chapter: "ch_a" }, { chapter: "ch_b", teaser: "珊瑚林" }, { chapter: "ch_c" }, { chapter: "ch_d", at: { x: 1, y: 2 } }, { chapter: "ch_e", open: "all" }],
  links: [{ from: "ch_a", to: "ch_b" }, { from: "ch_a", to: "ch_d" }, { from: "ch_b", to: "ch_c" }, { from: "ch_c", to: "ch_e" }, { from: "ch_d", to: "ch_e" }],
};

const run = (from: ChapterRoute | null, ops: RouteOp[]) => {
  let now = from;
  const outcomes = ops.map((op) => {
    const r = applyRouteOp(now, op);
    now = r.route;
    return r.outcome.status === "rejected" ? r.outcome.rule : r.outcome.status;
  });
  return { route: now, outcomes };
};

describe("章节路线的操作", () => {
  it("移出一章连同它的接线,倒着撤销回到原样(先后也一样)", () => {
    const ops: RouteOp[] = [
      { op: "link-remove", link: { from: "ch_a", to: "ch_d" }, at: 1 },
      { op: "link-remove", link: { from: "ch_d", to: "ch_e" }, at: 3 },
      { op: "stop-remove", stop: route.stops[3]!, at: 3 },
    ];
    const r = run(route, ops);
    expect(r.outcomes).toEqual(["applied", "applied", "applied"]);
    expect(r.route!.stops.map((s) => s.chapter)).toEqual(["ch_a", "ch_b", "ch_c", "ch_e"]);
    expect(run(r.route, ops.map(invertRouteOp).reverse()).route).toEqual(route);
    expect(route.stops).toHaveLength(5);
  });

  it("改一个设置:对不上旧值是冲突,用我的就按现在的值再改;没有值 = 去掉这一项", () => {
    const op: RouteOp = { op: "stop-set", chapter: "ch_b", field: "teaser", old: "海底森林", value: "会发光的林子" };
    const { outcome } = applyRouteOp(route, op);
    expect(outcome).toEqual({ status: "conflict", current: "珊瑚林" });
    const again = keepMineRoute(op, outcome as { status: "conflict"; current: string });
    expect(applyRouteOp(route, again).route!.stops[1]!.teaser).toBe("会发光的林子");
    const cleared = applyRouteOp(route, { op: "stop-set", chapter: "ch_e", field: "open", old: "all" }).route!;
    expect("open" in cleared.stops[4]!).toBe(false);
    expect(applyRouteOp(route, { op: "stop-set", chapter: "ch_b", field: "teaser", old: "珊瑚林", value: "长".repeat(61) }).outcome).toMatchObject({ status: "rejected", rule: "shape" });
    expect(applyRouteOp(route, { op: "route-set", field: "warn", value: false }).route!.warn).toBe(false);
  });

  it("接线:绕成圈、接到自己、另一头不在路线上的当场拒绝;已经接上的、已经断开的算做到了", () => {
    expect(run(route, [
      { op: "link-add", link: { from: "ch_c", to: "ch_a" }, at: 9 },
      { op: "link-add", link: { from: "ch_b", to: "ch_b" }, at: 9 },
      { op: "link-add", link: { from: "ch_b", to: "ch_x" }, at: 9 },
      { op: "link-add", link: { from: "ch_a", to: "ch_b" }, at: 9 },
      { op: "link-remove", link: { from: "ch_b", to: "ch_d" }, at: 0 },
      { op: "stop-remove", stop: { chapter: "ch_x" }, at: 0 },
      { op: "stop-remove", stop: route.stops[1]!, at: 1 },
      { op: "stop-set", chapter: "ch_x", field: "teaser", value: "?" },
    ]).outcomes).toEqual(["shape", "shape", "target-missing", "applied", "applied", "applied", "shape", "target-missing"]);
    expect(linkPosition(run(route, [{ op: "link-add", link: { from: "ch_b", to: "ch_d" }, at: 1 }]).route!, "ch_b", "ch_d")).toBe(1);
  });

  it("第一次打开和撤销打开:只挪过图上位置的照样撤得掉,接线改过的是冲突", () => {
    const create: RouteOp = { op: "route-create", route };
    const opened = applyRouteOp(null, create).route!;
    expect(opened).toEqual(route);
    expect(applyRouteOp(null, { op: "route-set", field: "on", old: true, value: false }).outcome).toMatchObject({ status: "rejected", rule: "target-missing" });
    const moved = { ...opened, stops: opened.stops.map((s) => ({ ...s, at: { x: 9, y: 9 } })) };
    expect(applyRouteOp(moved, invertRouteOp(create))).toEqual({ route: null, outcome: { status: "applied" } });
    const rewired = { ...opened, links: opened.links.slice(1) };
    const { outcome } = applyRouteOp(rewired, invertRouteOp(create));
    expect(outcome.status).toBe("conflict");
    expect(applyRouteOp(rewired, keepMineRoute(invertRouteOp(create), outcome as { status: "conflict" })).route).toBeNull();
  });
});
