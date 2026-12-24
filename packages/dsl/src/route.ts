/**
 * 章节路线的规则(ADR-097):开放、错过、本章从哪一幕开始、哪些幕是本章结束。
 * 纯函数,引擎、校验、创作端、回廊共用同一套;入参只要最少的形状,作品草稿与发布包都能直接传。
 *
 * - 开放:走完一章(离开它),路线上接在后面的章就开;前面有几章的,缺省走完任意一章即可(RouteStop.open)。
 * - 去过:每章一局去一次。
 * - 错过:进了某一章,路线上排在它前面、还没去的章就关了。
 * - 本章结束:一幕走完没有下一幕(也不是结局),或者下一条连线无条件地接到另一章的开头(那一章去没去过都算)。
 *   带守卫的连线、选项直接跳去别的章,是剧情自己决定的去向,照旧直接走过去,不出选路页。
 */
import type { ChapterRoute, Condition, Graph, RouteStop } from "./types";

/** 规则只看这几项:作品里的 ChapterRoute 与发布包里的路线都合这个形状 */
export interface RouteShape {
  stops: ReadonlyArray<{ chapter: string; entry?: string; open?: RouteStop["open"]; condition?: Condition }>;
  links: ReadonlyArray<{ from: string; to: string }>;
}

/** 分镜里与路线有关的部分 */
export interface RouteShot {
  chapter?: string;
  choices?: ReadonlyArray<{ options: ReadonlyArray<{ goto?: string; revisit?: boolean }> }>;
}
export type RouteShotOf = (shotId: string) => RouteShot | undefined;

/** 打开着、且至少有一站的路线;关着或没有时为 undefined(照原来一章接一章) */
export function activeRoute(route: ChapterRoute | null | undefined): ChapterRoute | undefined {
  return route?.on && route.stops.length > 0 ? route : undefined;
}

// ---------- 站与站的关系 ----------

/** 每一站前面直接接着哪几站、后面接着哪几站(只算两头都在路线上的连线,重复的算一条) */
export function routeNeighbors(route: RouteShape): { before: Map<string, string[]>; after: Map<string, string[]> } {
  const before = new Map<string, string[]>(route.stops.map((s) => [s.chapter, []]));
  const after = new Map<string, string[]>(route.stops.map((s) => [s.chapter, []]));
  for (const l of route.links) {
    const b = before.get(l.to);
    const a = after.get(l.from);
    if (!a || !b || l.from === l.to || b.includes(l.from)) continue;
    b.push(l.from);
    a.push(l.to);
  }
  return { before, after };
}

/** 路线上排在这一站前面的全部站(顺着连线往回数) */
export function routeUpstream(route: RouteShape, chapter: string): Set<string> {
  const { before } = routeNeighbors(route);
  const out = new Set<string>();
  const queue = [...(before.get(chapter) ?? [])];
  while (queue.length) {
    const c = queue.pop()!;
    if (out.has(c)) continue;
    out.add(c);
    queue.push(...(before.get(c) ?? []));
  }
  out.delete(chapter);
  return out;
}

/** 接在哪几站后面、要走完几处才开;没有前站的(故事开头)为 0 */
export function stopNeed(stop: Pick<RouteShape["stops"][number], "open">, before: number): number {
  if (before === 0) return 0;
  if (stop.open === "all") return before;
  return Math.min(stop.open ?? 1, before);
}

/**
 * 一站在这一局里的样子(不看开启条件,条件由引擎求值):
 * visited 去过;missed 错过了;ready 前面的章走够了;partial 走完了几处但还不够;ahead 还没连到这里。
 */
export type StopStage = "visited" | "missed" | "ready" | "partial" | "ahead";

export interface StopProgress {
  stage: StopStage;
  /** 还差几处(partial) */
  short: number;
}

/** 全部站在这一局里的样子;visited 是本局去过的章 */
export function stopProgress(route: RouteShape, visited: ReadonlySet<string>): Map<string, StopProgress> {
  const { before } = routeNeighbors(route);
  const missed = missedStops(route, visited);
  return new Map(
    route.stops.map((s): [string, StopProgress] => {
      if (visited.has(s.chapter)) return [s.chapter, { stage: "visited", short: 0 }];
      if (missed.has(s.chapter)) return [s.chapter, { stage: "missed", short: 0 }];
      const prev = before.get(s.chapter)!;
      const done = prev.filter((c) => visited.has(c)).length;
      const need = stopNeed(s, prev.length);
      if (done === 0) return [s.chapter, { stage: "ahead", short: need }];
      return [s.chapter, done >= need ? { stage: "ready", short: 0 } : { stage: "partial", short: need - done }];
    }),
  );
}

/** 错过的站:去过的某一章在路线上排在它后面 */
export function missedStops(route: RouteShape, visited: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const v of visited) for (const c of routeUpstream(route, v)) if (!visited.has(c)) out.add(c);
  return out;
}

/** 现在去这一章,会再错过哪几章(「不能回头」的提醒) */
export function closedByGoing(route: RouteShape, visited: ReadonlySet<string>, to: string): string[] {
  const now = missedStops(route, visited);
  const then = missedStops(route, new Set([...visited, to]));
  return route.stops.map((s) => s.chapter).filter((c) => then.has(c) && !now.has(c));
}

/** 玩家到一章时的来路(只看怎么接,不看开启条件) */
export interface RouteArrival {
  /** 刚走完的可能是哪几章;不一定直接接着:并排的几处可以换先后去 */
  from: string[];
  /** 不管怎么走,到这里时都去过的章 */
  sure: string[];
  /** 到这里时可能去过、也可能没去过的章 */
  maybe: string[];
}

const MAX_ARRIVAL_STATES = 5_000;

/**
 * 从故事开头那一章起把能走的先后都走一遍,看每一章可能怎么过来(AI 写这一章时要每种来路都说得通)。
 * 走法多到算不完时,不在它后面的都按「可能去过、可能刚从那里过来」算,宁可多说一章
 */
export function routeArrivals(route: RouteShape, first: string | undefined): Map<string, RouteArrival> {
  const order = route.stops.map((s) => s.chapter);
  if (!first || !order.includes(first)) return new Map();
  const { before } = routeNeighbors(route);
  // 去过哪几章记成一串二进制位,一章一位:状态多的时候比集合快得多
  const bit = new Map(order.map((c, i) => [c, 1n << BigInt(i)]));
  const maskOf = (chapters: Iterable<string>) => [...chapters].reduce((m, c) => m | (bit.get(c) ?? 0n), 0n);
  const listOf = (mask: bigint) => order.filter((c) => mask & bit.get(c)!);
  const upstream = new Map(order.map((c) => [c, routeUpstream(route, c)]));
  const stops = route.stops.map((s) => {
    const prev = before.get(s.chapter)!;
    const need = stopNeed(s, prev.length);
    const all = maskOf(prev);
    const prevBits = prev.map((p) => bit.get(p)!);
    return {
      self: bit.get(s.chapter)!,
      // 去过它自己,或去过排在它后面的,就不能再去了
      closed: bit.get(s.chapter)! | maskOf(order.filter((c) => upstream.get(c)!.has(s.chapter))),
      opened: (visited: bigint) =>
        need <= 1 ? (visited & all) !== 0n : need === prev.length ? (visited & all) === all : prevBits.filter((p) => visited & p).length >= need,
    };
  });
  const start = bit.get(first)!;
  const seen = new Map<bigint, { from: bigint; every: bigint; some: bigint }>([[start, { from: 0n, every: 0n, some: 0n }]]);
  // 一层一层往下走,每层多去一章:去过哪几章 → 最后去的可能是哪几章
  let level = new Map<bigint, bigint>([[start, start]]);
  let states = 0;
  let truncated = false;
  while (level.size && !truncated) {
    const next = new Map<bigint, bigint>();
    for (const [visited, last] of level) {
      if (++states > MAX_ARRIVAL_STATES) { truncated = true; break; }
      for (const { self, closed, opened } of stops) {
        if (visited & closed || !opened(visited)) continue;
        const at = seen.get(self);
        if (!at) seen.set(self, { from: last, every: visited, some: visited });
        else {
          at.from |= last;
          at.every &= visited;
          at.some |= visited;
        }
        next.set(visited | self, (next.get(visited | self) ?? 0n) | self);
      }
    }
    level = next;
  }
  if (truncated)
    return new Map(
      order.flatMap((chapter): Array<[string, RouteArrival]> => {
        if (chapter === first) return [[chapter, { from: [], sure: [], maybe: [] }]];
        if (!upstream.get(chapter)!.has(first)) return [];
        const open = order.filter((c) => c !== chapter && !upstream.get(c)!.has(chapter));
        return [[chapter, { from: open, sure: [first], maybe: open.filter((c) => c !== first) }]];
      }),
    );
  return new Map([...seen].map(([self, at]): [string, RouteArrival] => [listOf(self)[0]!, { from: listOf(at.from), sure: listOf(at.every), maybe: listOf(at.some & ~at.every) }]));
}

/** 路线上绕成圈的站(互相要求对方先走完),每个圈一组;没有圈为空 */
export function routeCycles(route: RouteShape): string[][] {
  const up = new Map(route.stops.map((s) => [s.chapter, routeUpstream(route, s.chapter)]));
  const out: string[][] = [];
  const seen = new Set<string>();
  for (const { chapter } of route.stops) {
    if (seen.has(chapter)) continue;
    const ring = route.stops.map((s) => s.chapter).filter((c) => c !== chapter && up.get(chapter)!.has(c) && up.get(c)!.has(chapter));
    if (ring.length === 0) continue;
    for (const c of [chapter, ...ring]) seen.add(c);
    out.push([chapter, ...ring]);
  }
  return out;
}

// ---------- 路线与分支图的接口:本章开头、本章结束 ----------

const shotNodes = (graph: Graph) => graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [n]));

/** 故事开头所在的章:「开始」接的第一幕归哪一章 */
export function startChapter(graph: Graph, shotOf: RouteShotOf): string | undefined {
  const start = graph.nodes.find((n) => n.kind === "start");
  const first = start ? graph.edges.find((e) => e.from === start.id) : undefined;
  const node = first ? shotNodes(graph).find((n) => n.id === first.to) : undefined;
  return node ? shotOf(node.shot)?.chapter : undefined;
}

/** 这条线上归这一章的幕(按图上的次序) */
export function chapterShots(graph: Graph, chapter: string, shotOf: RouteShotOf): string[] {
  return shotNodes(graph).filter((n) => shotOf(n.shot)?.chapter === chapter).map((n) => n.shot);
}

/** 一章里像开头的幕:本章别的幕都没有接到它(连线、选项跳转都算) */
export function entryCandidates(graph: Graph, chapter: string, shotOf: RouteShotOf): string[] {
  const inside = chapterShots(graph, chapter, shotOf);
  const own = new Set(inside);
  const shotOfNode = new Map(shotNodes(graph).map((n) => [n.id, n.shot]));
  const led = new Set<string>();
  for (const e of graph.edges) {
    const from = shotOfNode.get(e.from);
    const to = shotOfNode.get(e.to);
    if (from && to && from !== to && own.has(from)) led.add(to);
  }
  for (const id of inside) for (const c of shotOf(id)?.choices ?? []) for (const o of c.options) if (o.goto && o.goto !== id) led.add(o.goto);
  return inside.filter((id) => !led.has(id));
}

/**
 * 本章从哪一幕开始:作者选的那一幕还在这条线上、还归这一章就用它;故事开头所在的章从「开始」接的那一幕进;
 * 没选时,像开头的幕只有一个就是它;有好几个时先看别的章原来无条件接到哪一个,再放下孤零零的
 * (刚加进来、刚断开的幕,后面没接着本章的幕)。定不下来(没有幕,或者还是有好几个)为 undefined
 */
export function routeEntry(graph: Graph, stop: { chapter: string; entry?: string }, shotOf: RouteShotOf): string | undefined {
  if (startChapter(graph, shotOf) === stop.chapter) {
    const start = graph.nodes.find((n) => n.kind === "start");
    const first = graph.edges.find((e) => e.from === start?.id);
    return shotNodes(graph).find((n) => n.id === first?.to)?.shot;
  }
  const inside = chapterShots(graph, stop.chapter, shotOf);
  if (stop.entry && inside.includes(stop.entry)) return stop.entry;
  const heads = entryCandidates(graph, stop.chapter, shotOf);
  if (heads.length <= 1) return heads[0];
  const own = new Set(inside);
  const shotOfNode = new Map(shotNodes(graph).map((n) => [n.id, n.shot]));
  const edges = graph.edges.map((e) => ({ from: shotOfNode.get(e.from), to: shotOfNode.get(e.to), guard: e.guard }));
  const handed = heads.filter((h) => edges.some((e) => e.to === h && !e.guard && e.from !== undefined && !own.has(e.from)));
  if (handed.length === 1) return handed[0];
  const leading = heads.filter(
    (h) => edges.some((e) => e.from === h && e.to !== h && own.has(e.to!)) || (shotOf(h)?.choices ?? []).some((c) => c.options.some((o) => o.goto && o.goto !== h && own.has(o.goto))),
  );
  return leading.length === 1 ? leading[0] : undefined;
}

/** 各站的开头(定不下来的不在表里) */
export function routeEntries(graph: Graph, route: RouteShape, shotOf: RouteShotOf): Map<string, string> {
  return new Map(
    route.stops.flatMap((s) => {
      const entry = routeEntry(graph, s, shotOf);
      return entry ? [[s.chapter, entry] as [string, string]] : [];
    }),
  );
}

/** 这一幕播完会不会往下走连线:每张选择卡都留了一个不跳转的选项(没有选择卡也算) */
export function fallsThrough(shot: RouteShot | undefined): boolean {
  return (shot?.choices ?? []).every((c) => c.options.some((o) => !o.goto && !o.revisit));
}

export interface ChapterExit {
  shot: string;
  node: string;
  chapter?: string;
}

/**
 * 一条线上的「本章结束」:走完就把下一步交给路线的幕(规则见文件头)。
 * entries 是各站的开头(routeEntries)
 */
export function chapterExits(graph: Graph, entries: ReadonlyMap<string, string>, shotOf: RouteShotOf): ChapterExit[] {
  const chapterOfEntry = new Map([...entries].map(([chapter, shot]) => [shot, chapter]));
  const shotOfNode = new Map(shotNodes(graph).map((n) => [n.id, n.shot]));
  return shotNodes(graph).flatMap((n): ChapterExit[] => {
    if (n.kind !== "shot") return [];
    const shot = shotOf(n.shot);
    if (!fallsThrough(shot)) return [];
    const outs = graph.edges.filter((e) => e.from === n.id && shotOfNode.has(e.to));
    const plain = outs.find((e) => !e.guard);
    const next = plain ? chapterOfEntry.get(shotOfNode.get(plain.to)!) : undefined;
    const ends = !plain || (next !== undefined && next !== shot?.chapter);
    return ends ? [{ shot: n.shot, node: n.id, ...(shot?.chapter ? { chapter: shot.chapter } : {}) }] : [];
  });
}

/** 剧情里直接走到别的章(选项跳转、带守卫的连线):不出选路页 */
export interface DirectJump {
  shot: string;
  from: string;
  to: string;
  /** 经由选项跳转 */
  option?: true;
}

export function directJumps(graph: Graph, shotOf: RouteShotOf): DirectJump[] {
  const shotOfNode = new Map(shotNodes(graph).map((n) => [n.id, n.shot]));
  const onLine = new Set(shotOfNode.values());
  const out: DirectJump[] = [];
  const add = (shot: string, toShot: string, option: boolean) => {
    const from = shotOf(shot)?.chapter;
    const to = shotOf(toShot)?.chapter;
    if (!from || !to || from === to || out.some((j) => j.shot === shot && j.to === to)) return;
    out.push({ shot, from, to, ...(option ? { option: true as const } : {}) });
  };
  for (const e of graph.edges) {
    const from = shotOfNode.get(e.from);
    const to = shotOfNode.get(e.to);
    if (from && to && e.guard) add(from, to, false);
  }
  for (const id of onLine) for (const c of shotOf(id)?.choices ?? []) for (const o of c.options) if (o.goto && onLine.has(o.goto)) add(id, o.goto, true);
  return out;
}

/**
 * 路线带来的「下一幕」:本章结束的那一幕 → 接在本章后面各站的开头。
 * 算可达、排先后、画回廊时,与图边、选项跳转一起用,就不用另写一套遍历。没有路线时为空表
 */
export function routeHops(graph: Graph, route: RouteShape | undefined, shotOf: RouteShotOf): Map<string, string[]> {
  if (!route) return new Map();
  const entries = routeEntries(graph, route, shotOf);
  const { after } = routeNeighbors(route);
  return new Map(
    chapterExits(graph, entries, shotOf).map((x): [string, string[]] => [
      x.shot,
      (x.chapter ? (after.get(x.chapter) ?? []) : []).flatMap((c) => entries.get(c) ?? []),
    ]),
  );
}

/**
 * 把路线画进分支图(ADR-097):本章结束那条接到下一章的连线,换成通往后面各站开头的连线,带上那一站的开启条件。
 * 玩家的回廊、探索度按它遍历和排布;没有路线时就是原图
 */
export function routeGraph(graph: Graph, route: RouteShape | undefined, shotOf: RouteShotOf): Graph {
  if (!route) return graph;
  const entries = routeEntries(graph, route, shotOf);
  const nodeOfShot = new Map(shotNodes(graph).map((n) => [n.shot, n.id]));
  const conditionOf = new Map(route.stops.map((s) => [s.chapter, s.condition]));
  const { after } = routeNeighbors(route);
  const ending = new Set(chapterExits(graph, entries, shotOf).map((x) => x.node));
  const chapterOfNode = new Map(shotNodes(graph).map((n) => [n.id, shotOf(n.shot)?.chapter]));
  const entryNodes = new Set([...entries.values()].map((shot) => nodeOfShot.get(shot)!));
  const edges = graph.edges.filter((e) => !(ending.has(e.from) && !e.guard && entryNodes.has(e.to) && chapterOfNode.get(e.from) !== chapterOfNode.get(e.to)));
  for (const from of ending) {
    for (const chapter of after.get(chapterOfNode.get(from) ?? "") ?? []) {
      const to = nodeOfShot.get(entries.get(chapter) ?? "");
      const guard = conditionOf.get(chapter);
      if (to && !edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, ...(guard ? { guard } : {}) });
    }
  }
  return { ...graph, edges };
}

// ---------- 建一条、收拾一条 ----------

/**
 * 第一次打开时的路线:这条线上有幕的章都在,按现在的走法连好(无条件地接到下一章的连线),玩起来和原来一样。
 * 往回接的、会绕成圈的不连(每章一局去一次,回不去)。还没人接的章接在它前一章后面,前提是前一章还没有下一章。
 */
export function defaultRoute(graph: Graph, chapterIds: readonly string[], shotOf: RouteShotOf): ChapterRoute {
  const stops = chapterIds.filter((c) => chapterShots(graph, c, shotOf).length > 0).map((chapter): RouteStop => ({ chapter }));
  const on = new Set(stops.map((s) => s.chapter));
  const links: Array<{ from: string; to: string }> = [];
  const route = { stops, links };
  const link = (from: string, to: string) => {
    if (from === to || !on.has(from) || !on.has(to) || links.some((l) => l.from === from && l.to === to)) return;
    if (routeUpstream(route, from).has(to)) return;
    links.push({ from, to });
  };
  const shotOfNode = new Map(shotNodes(graph).map((n) => [n.id, n.shot]));
  for (const e of graph.edges) {
    const from = shotOf(shotOfNode.get(e.from) ?? "")?.chapter;
    const to = shotOf(shotOfNode.get(e.to) ?? "")?.chapter;
    if (!from || !to || e.guard) continue;
    const before = links.length;
    link(from, to);
    // 原来接到下一章的哪一幕,就从哪一幕开始(像开头的不止一幕、或不是这一幕时才要写明)
    const stop = links.length > before ? stops.find((x) => x.chapter === to) : undefined;
    const target = shotOfNode.get(e.to)!;
    if (stop && !stop.entry && routeEntry(graph, stop, shotOf) !== target) stop.entry = target;
  }
  const jumps = directJumps(graph, shotOf);
  const first = startChapter(graph, shotOf);
  stops.forEach(({ chapter }, i) => {
    const prev = stops[i - 1]?.chapter;
    if (!prev || chapter === first || links.some((l) => l.to === chapter) || jumps.some((j) => j.to === chapter)) return;
    if (!links.some((l) => l.from === prev) && !jumps.some((j) => j.from === prev)) link(prev, chapter);
  });
  return { on: true, stops, links };
}

/**
 * 去掉已经不成立的部分:作品里没有的章、断头的连线、不归这一章(或不在这条线上)的开头。
 * 读库、组装发布包、导入时都过一遍,删章删幕之后不用逐处去改路线
 */
export function cleanRoute(route: ChapterRoute, ctx: { chapterIds: ReadonlySet<string>; graph?: Graph; shotOf?: RouteShotOf }): ChapterRoute {
  const seen = new Set<string>();
  const stops = route.stops.flatMap((s): RouteStop[] => {
    if (!ctx.chapterIds.has(s.chapter) || seen.has(s.chapter)) return [];
    seen.add(s.chapter);
    const stale = s.entry && ctx.graph && ctx.shotOf && !chapterShots(ctx.graph, s.chapter, ctx.shotOf).includes(s.entry);
    if (!stale) return [s];
    const { entry: _entry, ...rest } = s;
    return [rest];
  });
  const pairs = new Set<string>();
  const links = route.links.filter((l) => {
    const key = `${l.from}>${l.to}`;
    if (l.from === l.to || !seen.has(l.from) || !seen.has(l.to) || pairs.has(key)) return false;
    pairs.add(key);
    return true;
  });
  const legs = route.map?.legs?.filter((l, i, all) => l.from !== l.to && seen.has(l.from) && seen.has(l.to) && all.findIndex((x) => sameLeg(x, l.from, l.to)) === i);
  return { ...route, stops, links, ...(route.map?.legs ? { map: { ...route.map, legs } } : {}) };
}

/** 这条弯线画的是不是这两站之间(不分方向) */
export const sameLeg = (leg: { from: string; to: string }, a: string, b: string) => (leg.from === a && leg.to === b) || (leg.from === b && leg.to === a);

/** 选路页用到的图:各站自己挑的、地图的底图。没挑的取卷首图、主题自带的地图,不在这里 */
export function routePictures(route: ChapterRoute | null | undefined): string[] {
  if (!route) return [];
  return [...route.stops.map((s) => s.picture), route.map?.picture].flatMap((p) => (p ? [p.assetId] : []));
}
