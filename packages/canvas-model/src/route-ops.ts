/**
 * 章节路线的操作与重放(ADR-097,写法同 graph-ops.ts):一条剧情线的路线上打开关上、加减章、接线断线、改一章的开启条件和说明。
 * - 章按 id 认,接线按「哪一章 → 哪一章」认;route 为 null = 这条线还没有路线(route-create 建一条,route-remove 是它的逆操作)。
 * - 带旧值:要加的已经在了、要减的已经不在了,算已经应用;改的字段现在的值和旧值对不上就是冲突。
 * - 章在制作端图上的位置(at)是摆放,不参与比较:别人挪过位置不算冲突。
 * - 逆操作:加和减对调,旧值和新值对调,小秘书的撤销和应用走同一个重放。
 * - 这里只查一个操作自己看得出的问题:两头在不在、自己接自己、接成圈。条件里的变量、去过的章在不在由调用方查。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { ChapterRoute, EntityId, RouteLink, RouteStop, routeUpstream } from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json } from "./json";
import type { OpOutcome, RejectRule } from "./ops";

/** 整条路线上能改的:打开着没有、选路页标题、选路页样子、错过前先不先提醒 */
export const ROUTE_FIELDS = ["on", "title", "look", "warn"] as const;
export type RouteField = (typeof ROUTE_FIELDS)[number];

/** 一章在路线上能改的:从哪一幕开始、前面走完几章才开、开启条件、没满足时显示还是藏起来、没满足时的提示、选路页上的一句介绍 */
export const STOP_FIELDS = ["entry", "open", "condition", "lockedDisplay", "lockedHint", "teaser"] as const;
export type StopField = (typeof STOP_FIELDS)[number];

const Position = z.number().int().min(0).max(1000);

export const RouteOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("route-create"), route: ChapterRoute }).strict(),
  z.object({ op: z.literal("route-remove"), route: ChapterRoute }).strict(),
  z.object({ op: z.literal("route-set"), field: z.enum(ROUTE_FIELDS), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("stop-add"), stop: RouteStop, at: Position }).strict(),
  z.object({ op: z.literal("stop-remove"), stop: RouteStop, at: Position }).strict(),
  z.object({ op: z.literal("stop-set"), chapter: EntityId, field: z.enum(STOP_FIELDS), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("link-add"), link: RouteLink, at: Position }).strict(),
  z.object({ op: z.literal("link-remove"), link: RouteLink, at: Position }).strict(),
]);
export type RouteOp = z.infer<typeof RouteOp>;

function rejected(rule: RejectRule, message: string): OpOutcome {
  return { status: "rejected", rule, message };
}

const conflict = (current: unknown): OpOutcome => ({ status: "conflict", ...(current === undefined ? {} : { current: cloneJson(current) as Json }) });

const placeless = ({ at: _at, ...stop }: RouteStop) => stop;
const sameStop = (a: RouteStop, b: RouteStop) => jsonEqual(placeless(a), placeless(b));
const sameRoute = (a: ChapterRoute, b: ChapterRoute) => jsonEqual({ ...a, stops: a.stops.map(placeless) }, { ...b, stops: b.stops.map(placeless) });
const linkAt = (route: ChapterRoute, link: RouteLink) => route.links.findIndex((l) => l.from === link.from && l.to === link.to);

/** 一章排在路线列表的第几个、一条接线排第几(拼操作时用);不在为 -1 */
export const stopPosition = (route: ChapterRoute, chapter: string): number => route.stops.findIndex((s) => s.chapter === chapter);
export const linkPosition = (route: ChapterRoute, from: string, to: string): number => linkAt(route, { from, to });

/** 改一个字段:对得上旧值才改,没有值就去掉这一项;改完整条路线的形状要对 */
function setField(target: Record<string, unknown>, field: string, op: { old?: unknown; value?: unknown }, valid: () => boolean): OpOutcome | null {
  const current = target[field];
  if (jsonEqual(current, op.value)) return { status: "applied" };
  if (!jsonEqual(current, op.old)) return conflict(current);
  if (op.value === undefined) delete target[field];
  else target[field] = cloneJson(op.value);
  return valid() ? null : rejected("shape", "这个值的写法不对");
}

const GONE = "这条剧情线现在没有章节路线";

/** 在 draft 上就地执行;返回 null 表示改了,否则返回结局(包括「已经是这样」的 applied) */
function mutate(draft: ChapterRoute, op: Exclude<RouteOp, { op: "route-create" | "route-remove" }>): OpOutcome | null {
  switch (op.op) {
    case "route-set": return setField(draft as unknown as Record<string, unknown>, op.field, op, () => ChapterRoute.safeParse(draft).success);
    case "stop-add": {
      const existing = draft.stops[stopPosition(draft, op.stop.chapter)];
      if (existing) return sameStop(existing, op.stop) ? { status: "applied" } : rejected("duplicate-id", "这一章已经在路线上了");
      draft.stops.splice(Math.min(op.at, draft.stops.length), 0, cloneJson(op.stop) as RouteStop);
      return null;
    }
    case "stop-remove": {
      const i = stopPosition(draft, op.stop.chapter);
      if (i < 0) return { status: "applied" };
      if (!sameStop(draft.stops[i]!, op.stop)) return conflict(draft.stops[i]);
      if (draft.links.some((l) => l.from === op.stop.chapter || l.to === op.stop.chapter)) return rejected("shape", "这一章在路线上还接着别的章,要先把这些接线断开");
      draft.stops.splice(i, 1);
      return null;
    }
    case "stop-set": {
      const stop = draft.stops[stopPosition(draft, op.chapter)];
      if (!stop) return rejected("target-missing", "这一章已经不在路线上了");
      return setField(stop as unknown as Record<string, unknown>, op.field, op, () => RouteStop.safeParse(stop).success);
    }
    case "link-add": {
      const { from, to } = op.link;
      if (stopPosition(draft, from) < 0 || stopPosition(draft, to) < 0) return rejected("target-missing", "接线的一头已经不在路线上了");
      if (from === to) return rejected("shape", "一章不能接到自己");
      if (linkAt(draft, op.link) >= 0) return { status: "applied" };
      if (routeUpstream(draft, from).has(to)) return rejected("shape", "接回去会绕成圈,圈里的章都打不开");
      draft.links.splice(Math.min(op.at, draft.links.length), 0, { from, to });
      return null;
    }
    case "link-remove": {
      const i = linkAt(draft, op.link);
      if (i < 0) return { status: "applied" };
      draft.links.splice(i, 1);
      return null;
    }
  }
}

/** 执行一个操作:返回新的路线(没改动时是同一个对象)和这个操作的结局 */
export function applyRouteOp(route: ChapterRoute | null, op: RouteOp): { route: ChapterRoute | null; outcome: OpOutcome } {
  if (op.op === "route-create") {
    if (!route) return { route: cloneJson(op.route) as ChapterRoute, outcome: { status: "applied" } };
    return { route, outcome: sameRoute(route, op.route) ? { status: "applied" } : conflict(route) };
  }
  if (op.op === "route-remove") {
    if (!route) return { route, outcome: { status: "applied" } };
    return sameRoute(route, op.route) ? { route: null, outcome: { status: "applied" } } : { route, outcome: conflict(route) };
  }
  if (!route) return { route, outcome: rejected("target-missing", GONE) };
  const draft = cloneJson(route) as ChapterRoute;
  const result = mutate(draft, op);
  if (result) return { route, outcome: result };
  return { route: draft, outcome: { status: "applied" } };
}

const swap = (op: { old?: unknown; value?: unknown }) => ({ ...(op.value !== undefined ? { old: op.value } : {}), ...(op.old !== undefined ? { value: op.old } : {}) });

/** 逆操作:加和减对调,旧值和新值对调 */
export function invertRouteOp(op: RouteOp): RouteOp {
  switch (op.op) {
    case "route-create": return { op: "route-remove", route: op.route };
    case "route-remove": return { op: "route-create", route: op.route };
    case "route-set": return { op: "route-set", field: op.field, ...swap(op) };
    case "stop-add": return { op: "stop-remove", stop: op.stop, at: op.at };
    case "stop-remove": return { op: "stop-add", stop: op.stop, at: op.at };
    case "stop-set": return { op: "stop-set", chapter: op.chapter, field: op.field, ...swap(op) };
    case "link-add": return { op: "link-remove", link: op.link, at: op.at };
    case "link-remove": return { op: "link-add", link: op.link, at: op.at };
  }
}

/** 冲突时选「用我的」:旧值换成现在的值再发一次 */
export function keepMineRoute(op: RouteOp, c: Extract<OpOutcome, { status: "conflict" }>): RouteOp {
  switch (op.op) {
    case "route-remove": {
      const now = ChapterRoute.safeParse(c.current);
      return now.success ? { ...op, route: now.data } : op;
    }
    case "stop-remove": {
      const now = RouteStop.safeParse(c.current);
      return now.success ? { ...op, stop: now.data } : op;
    }
    case "route-set":
    case "stop-set": {
      const { old: _old, ...rest } = op;
      return c.current === undefined || c.current === null ? rest : { ...rest, old: c.current };
    }
    default: return op;
  }
}
