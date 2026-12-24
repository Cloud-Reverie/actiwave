/**
 * 画布上的章节路线(ADR-095):哪一幕是本章开头、哪一幕走完本章就结束、走完去哪。
 * 规则都在 dsl 的 route;这里换成节点 id,给画布、列表、检查器用同一份。纯函数,页面与测试共用。
 */
import {
  activeRoute,
  chapterExits,
  ensureEdgeOrder,
  fallsThrough,
  routeEntries,
  routeHops,
  routeNeighbors,
  type ChapterRoute,
  type Graph,
} from "@actiwave/dsl";
import type { ShotSummary } from "@actiwave/api";
import { shotLookup } from "../route/route-view";

export interface RouteEnd {
  /** 没分章的幕没有 */
  chapter?: string;
  /** 路线上接在本章后面的章;空的就是走到这里没有地方可去 */
  next: string[];
}

export interface RouteMarks {
  /** 本章开头:节点 → 章 */
  starts: ReadonlyMap<string, string>;
  /** 本章结束:走完就把下一步交给路线的幕 */
  ends: ReadonlyMap<string, RouteEnd>;
  /** 每章后面最多一章、前面也最多一章:玩家看不到选路页,走完直接去下一章 */
  chain: boolean;
  /** 路线带来的下一幕(节点 id),算走得到和排先后用 */
  hops: Array<{ from: string; to: string }>;
  /** 打开路线以后不走的连线(edges 下标):本章结束那一幕原来接着的下一章 */
  asleep: ReadonlySet<number>;
  /** 播完会往下走的幕:只有它们能当本章结束 */
  open: ReadonlySet<string>;
}

/** 路线没打开时为 null */
export function routeMarks(graph: Graph, shots: readonly ShotSummary[], saved: ChapterRoute | null | undefined): RouteMarks | null {
  const route = activeRoute(saved);
  if (!route) return null;
  const shotOf = shotLookup(shots);
  const nodeOf = new Map<string, string>();
  for (const n of graph.nodes) if (n.kind !== "start" && !nodeOf.has(n.shot)) nodeOf.set(n.shot, n.id);
  const entries = routeEntries(graph, route, shotOf);
  const { before, after } = routeNeighbors(route);
  const chain = route.stops.every((s) => before.get(s.chapter)!.length <= 1 && after.get(s.chapter)!.length <= 1);
  const ends = new Map(
    chapterExits(graph, entries, shotOf).map((x): [string, RouteEnd] => [x.node, { ...(x.chapter ? { chapter: x.chapter } : {}), next: x.chapter ? (after.get(x.chapter) ?? []) : [] }]),
  );
  const asleep = new Set<number>();
  graph.edges.forEach((e, i) => {
    const end = ends.get(e.from);
    if (!end || e.guard) return;
    // 一章接一章的路线上,连线指的就是下一章,和玩家走的一样
    if (chain && end.next[0] && nodeOf.get(entries.get(end.next[0]) ?? "") === e.to) return;
    asleep.add(i);
  });
  return {
    starts: new Map([...entries].flatMap(([chapter, shot]) => (nodeOf.has(shot) ? [[nodeOf.get(shot)!, chapter] as [string, string]] : []))),
    ends,
    chain,
    hops: [...routeHops(graph, route, shotOf)].flatMap(([from, tos]) => tos.map((to) => ({ from: nodeOf.get(from)!, to: nodeOf.get(to)! }))),
    asleep,
    open: new Set(graph.nodes.flatMap((n) => (n.kind === "shot" && fallsThrough(shotOf(n.shot)) ? [n.id] : []))),
  };
}

/** 走完这一幕去哪:「回到选路页」「去「沉船」」;没有地方可去为 null */
export function endText(end: RouteEnd, chain: boolean, titleOf: (chapter: string) => string): string | null {
  if (end.next.length === 0) return null;
  return chain ? `去「${titleOf(end.next[0]!)}」` : "回到选路页";
}

/**
 * 从一幕接到另一幕;已经接着、或接到自己为 null。
 * 本章结束的幕接上本章的另一幕,就不再是结束了:它原来接到下一章的那条让给新接的这一幕(那一幕已经有去向就去掉),
 * 不然那条排在前面,新接的永远走不到
 */
export function connectNodes(graph: Graph, from: string, to: string, marks: RouteMarks | null): Graph | null {
  if (from === to || graph.edges.some((e) => e.from === from && e.to === to)) return null;
  const end = marks?.ends.get(from);
  const across = marks?.starts.get(to);
  const carryOn = end !== undefined && (across === undefined || across === end.chapter);
  const free = graph.nodes.some((n) => n.id === to && n.kind === "shot") && !graph.edges.some((e) => e.from === to);
  const edges = carryOn
    ? graph.edges.flatMap((e) => (e.from !== from || e.guard ? [e] : free && e.to !== to ? [{ ...e, from: to }] : []))
    : graph.edges;
  return { ...graph, edges: ensureEdgeOrder([...edges, { from, to }]) };
}

/** 让本章在这一幕结束:去掉它无条件的去向;带条件的留着,条件满足时还照那条走 */
export function endChapterAt(graph: Graph, node: string): Graph {
  return { ...graph, edges: graph.edges.filter((e) => e.from !== node || e.guard) };
}

/**
 * 给一章加一幕时接在哪:这一章只有一个结尾才接在它后面(结尾原来接着下一章的,从那条连线中间插进去);
 * 拿不准(没有结尾、不止一个、结尾靠选项跳走)就不接,留给创作者连
 */
export function chapterTail(graph: Graph, inside: (node: string) => boolean, choices: ReadonlyArray<{ from: string; to: string }>): { from: string; edge?: number } | null {
  const tails = graph.nodes.filter((n) => n.kind === "shot" && inside(n.id) && ![...graph.edges, ...choices].some((e) => e.from === n.id && inside(e.to)));
  const tail = tails.length === 1 ? tails[0]!.id : undefined;
  if (!tail || choices.some((c) => c.from === tail)) return null;
  const edge = graph.edges.findIndex((e) => e.from === tail && !e.guard);
  return { from: tail, ...(edge >= 0 ? { edge } : {}) };
}
