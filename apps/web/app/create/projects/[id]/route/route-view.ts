/**
 * 章节路线页怎么摆、怎么写(ADR-097):各站的位置、卡片上的字、开启条件的读法和够不够得到。纯函数,页面与测试共用。
 */
import {
  activeRoute,
  chapterExits,
  chapterShots,
  defaultRoute,
  directJumps,
  routeEntries,
  routeEntry,
  routeGraph,
  routeNeighbors,
  routeUpstream,
  startChapter,
  varKeyOf,
  visitKeyOf,
  type Chapter,
  type ChapterRoute,
  type Condition,
  type Graph,
  type RouteShot,
  type RouteShotOf,
  type RouteStop,
} from "@actiwave/dsl";
import type { ShotSummary } from "@actiwave/api";
import { spanPhrase, variableTitle, type StopCoverage } from "@actiwave/runtime-core";
import { chapterOrdinal } from "../graph/chapter-view";

/** 路线图上一张卡的大小,与 styles/route.css 一致 */
export const STOP_BOX = { w: 152, h: 128 };
const GAP = { x: 236, y: 172 };

export type Pos = { x: number; y: number };

/** 分镜表里路线规则要的那一点内容 */
export const routeShot = (s: ShotSummary): RouteShot & { id: string } => ({ id: s.id, ...(s.chapter ? { chapter: s.chapter } : {}), ...(s.cards ? { choices: s.cards } : {}) });
export function shotLookup(shots: readonly ShotSummary[]): RouteShotOf {
  const byId = new Map(shots.map((s) => [s.id, routeShot(s)]));
  return (id) => byId.get(id);
}

/** 玩家实际走的图:打开了章节路线的,接到下一章的连线换成通往后面各站的;没打开的原样 */
export function playedGraph(graph: Graph, shots: readonly ShotSummary[], route: ChapterRoute | null | undefined): Graph {
  return routeGraph(graph, activeRoute(route), shotLookup(shots));
}

/**
 * 自动排列:从左到右按要走完几章才到,同一列上下排开、尽量对着前面的章;没接上的放最下面一行。
 */
export function autoPlace(route: Pick<ChapterRoute, "stops" | "links">): Map<string, Pos> {
  const { before, after } = routeNeighbors(route);
  const order = route.stops.map((s) => s.chapter);
  const loose = order.length > 1 ? order.filter((c) => before.get(c)!.length === 0 && after.get(c)!.length === 0) : [];
  const linked = order.filter((c) => !loose.includes(c));
  const depth = new Map<string, number>();
  const depthOf = (c: string, on: ReadonlySet<string>): number => {
    const known = depth.get(c);
    if (known !== undefined) return known;
    // 绕成圈的回头线不算
    const prev = before.get(c)!.filter((p) => !on.has(p));
    const d = prev.length ? Math.max(...prev.map((p) => depthOf(p, new Set([...on, c])) + 1)) : 0;
    if (on.size === 0) depth.set(c, d);
    return d;
  };
  for (const c of linked) depthOf(c, new Set());
  const columns: string[][] = [];
  for (const c of linked) (columns[depth.get(c)!] ??= []).push(c);
  const row = new Map<string, number>();
  columns.forEach((column) => {
    const wish = new Map(
      column.map((c) => {
        const rows = before.get(c)!.flatMap((p) => row.get(p) ?? []);
        return [c, rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 0] as const;
      }),
    );
    const sorted = [...column].sort((a, b) => wish.get(a)! - wish.get(b)! || order.indexOf(a) - order.indexOf(b));
    const middle = sorted.reduce((n, c) => n + wish.get(c)!, 0) / Math.max(1, sorted.length);
    sorted.forEach((c, i) => row.set(c, middle + i - (sorted.length - 1) / 2));
  });
  const out = new Map(linked.map((c): [string, Pos] => [c, { x: depth.get(c)! * GAP.x, y: Math.round(row.get(c)! * GAP.y) }]));
  const bottom = Math.max(-GAP.y, ...[...out.values()].map((p) => p.y)) + GAP.y;
  loose.forEach((c, i) => out.set(c, { x: i * GAP.x, y: bottom }));
  return out;
}

/** 各站画在哪儿:作者摆过的照他的,没摆过的按自动排列 */
export function stopPositions(route: Pick<ChapterRoute, "stops" | "links">): Map<string, Pos> {
  const auto = autoPlace(route);
  return new Map(route.stops.map((s) => [s.chapter, s.at ?? auto.get(s.chapter)!]));
}

/** 新加进来的一站放哪儿:最右边那张的下面,不压着别的 */
export function freeSpot(route: Pick<ChapterRoute, "stops" | "links">): Pos {
  const at = [...stopPositions(route).values()];
  if (at.length === 0) return { x: 0, y: 0 };
  const x = Math.max(...at.map((p) => p.x));
  let y = Math.max(...at.filter((p) => p.x > x - STOP_BOX.w).map((p) => p.y)) + GAP.y;
  while (at.some((p) => Math.abs(p.x - x) < STOP_BOX.w && Math.abs(p.y - y) < STOP_BOX.h)) y += GAP.y;
  return { x, y };
}

// ---------- 开启条件 ----------

const isLeaf = (c: Condition) => c.var !== undefined || c.visited !== undefined;

/** 一条条件看的是哪一项:变量,或者「去过某章」 */
export const leafKey = (leaf: Condition): string => (leaf.visited ? visitKeyOf(leaf.visited) : varKeyOf(leaf.entity, leaf.var ?? ""));

/** 编辑器能逐条改的条件:一条,或几条都要满足 / 满足一条;更复杂的(导入、AI 写的)为 null,只能看和清掉 */
export function conditionRows(cond: Condition | undefined): { mode: "all" | "any"; rows: Condition[] } | null {
  if (!cond) return { mode: "all", rows: [] };
  if (isLeaf(cond)) return { mode: "all", rows: [cond] };
  const mode = cond.all ? "all" : cond.any ? "any" : null;
  const rows = mode ? cond[mode]! : [];
  return mode && rows.every(isLeaf) ? { mode, rows } : null;
}

export function rowsCondition(mode: "all" | "any", rows: readonly Condition[]): Condition | undefined {
  return rows.length === 0 ? undefined : rows.length === 1 ? rows[0] : { [mode]: [...rows] };
}

const SYMBOL: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

/** 卡片上的条件:「要信任 ≥ 2」「要救过尼莫」「要满足 2 个条件」 */
export function conditionBadge(cond: Condition, titleOf: (key: string) => string): string {
  const parsed = conditionRows(cond);
  if (!parsed) return "有开启条件";
  if (parsed.rows.length !== 1) return `要${parsed.mode === "any" ? "满足任意 1 个" : `满足 ${parsed.rows.length} 个`}条件`;
  const leaf = parsed.rows[0]!;
  const name = titleOf(leafKey(leaf));
  if (leaf.visited) return `要${leaf.value === false ? "没" : ""}${name}`;
  if (typeof leaf.value === "boolean") return leaf.value === (leaf.op !== "ne") ? `要${name}` : `要没有${name}`;
  return `要${name} ${SYMBOL[leaf.op ?? "eq"]} ${String(leaf.value)}`;
}

/** 前面有几章时,走完几处才开:「走完任意 1 处就开」「走完全部 3 处才开」 */
export function openText(open: RouteStop["open"], before: number): string | null {
  if (before < 2) return null;
  const need = open === "all" ? before : Math.min(open ?? 1, before);
  return need === before ? `走完全部 ${before} 处才开` : `走完任意 ${need} 处就开`;
}

/** 条件够不够得到:每种选法都算过以后,玩家走到这里之前那几个变量可能是多少 */
export function reachText(cover: StopCoverage | undefined, titleOf: (key: string) => string): { tone: "ok" | "bad" | "info"; text: string } | null {
  if (!cover) return null;
  if (cover.ready === 0) return { tone: "info", text: "还没有人走得到这里，接好前面的线才算得出够不够得到。" };
  const spans = Object.entries(cover.vars).flatMap(([k, s]) => spanPhrase(titleOf(k), s) ?? []).join("，");
  const where = `玩家走到这里之前${spans ? `，${spans}` : "的选法都算过了"}。`;
  if (cover.open === 0) return { tone: "bad", text: `够不到：${where}` };
  if (cover.open === cover.ready) return { tone: "info", text: `谁都满足：${where}加不加都一样。` };
  return { tone: "ok", text: `够得到：${where}每次回到选路页都会重新看一遍。` };
}

// ---------- 站 ----------

export interface StopCard {
  chapter: string;
  title: string;
  /** 章序的读法「第三章」(还没打开路线时用) */
  ordinal: string;
  /** 这条线上归这一章的幕数 */
  scenes: number;
  /** 有几幕走完本章就结束 */
  exits: number;
  first: boolean;
  /** 本章里有结局 */
  ending: boolean;
  /** 从哪一幕开始;定不下来为 undefined */
  entry?: string;
  pictureUrl?: string;
  before: string[];
  after: string[];
}

export interface RouteContext {
  graph: Graph;
  shots: readonly ShotSummary[];
  chapters: readonly Chapter[];
  /** 资产 id → 地址 */
  pictures: Readonly<Record<string, string>>;
}

/** 一站在选路页上用的图:自己挑的 → 卷首图 → 开头那一幕的首帧 → 本章随便哪一幕的首帧 */
export function stopPicture(stop: RouteStop, ctx: RouteContext, entry: string | undefined): string | undefined {
  const cover = ctx.chapters.find((c) => c.id === stop.chapter)?.cover;
  const frame = (s: ShotSummary | undefined) => s?.thumbUrl ?? undefined;
  return (
    (stop.picture && ctx.pictures[stop.picture.assetId]) ||
    (cover && ctx.pictures[cover.assetId]) ||
    frame(ctx.shots.find((s) => s.id === entry)) ||
    ctx.shots.filter((s) => s.chapter === stop.chapter).map(frame).find(Boolean)
  );
}

export function stopCards(route: Pick<ChapterRoute, "stops" | "links">, ctx: RouteContext): StopCard[] {
  const shotOf = shotLookup(ctx.shots);
  const { before, after } = routeNeighbors(route);
  const first = startChapter(ctx.graph, shotOf);
  const exits = chapterExits(ctx.graph, routeEntries(ctx.graph, route, shotOf), shotOf);
  const endings = new Set(ctx.graph.nodes.flatMap((n) => (n.kind === "ending" ? [shotOf(n.shot)?.chapter] : [])));
  return route.stops.map((stop) => {
    const index = ctx.chapters.findIndex((c) => c.id === stop.chapter);
    const entry = routeEntry(ctx.graph, stop, shotOf);
    const pictureUrl = stopPicture(stop, ctx, entry);
    return {
      chapter: stop.chapter,
      title: ctx.chapters[index]?.title ?? "已删除的章",
      ordinal: chapterOrdinal(index + 1),
      scenes: chapterShots(ctx.graph, stop.chapter, shotOf).length,
      exits: exits.filter((x) => x.chapter === stop.chapter).length,
      first: stop.chapter === first,
      ending: endings.has(stop.chapter),
      ...(entry ? { entry } : {}),
      ...(pictureUrl ? { pictureUrl } : {}),
      before: before.get(stop.chapter)!,
      after: after.get(stop.chapter)!,
    };
  });
}

/** 卡片第二行:「8 幕」「6 幕 · 故事从这里开始」「11 幕 · 通向结局」「还没有分镜」 */
export function stopNote(card: StopCard): { text: string; warn?: true } {
  if (card.scenes === 0) return { text: "还没有分镜", warn: true };
  if (!card.entry) return { text: `${card.scenes} 幕 · 没选开头`, warn: true };
  return { text: `${card.scenes} 幕${card.first ? " · 故事从这里开始" : card.ending ? " · 通向结局" : ""}` };
}

/** 能不能接这条线:不能时说原因 */
export function linkProblem(route: Pick<ChapterRoute, "stops" | "links">, from: string, to: string, first: string | undefined, titleOf: (chapter: string) => string): string | null {
  if (from === to) return "一章不能接到自己。";
  if (route.links.some((l) => l.from === from && l.to === to)) return "这两章已经接上了。";
  if (to === first) return `故事从「${titleOf(to)}」开始，不能再接到它前面。`;
  if (routeUpstream(route, from).has(to)) return `「${titleOf(from)}」本来就排在「${titleOf(to)}」后面，接回去会绕成圈，两章都打不开。`;
  return null;
}

/** 把一站移出路线,连着它的线也去掉 */
export function withoutStop(route: ChapterRoute, chapter: string): ChapterRoute {
  return { ...route, stops: route.stops.filter((s) => s.chapter !== chapter), links: route.links.filter((l) => l.from !== chapter && l.to !== chapter) };
}

/** 改一站;值为 undefined 的那几项去掉 */
export function patchStop(route: ChapterRoute, chapter: string, patch: { [K in keyof RouteStop]?: RouteStop[K] | undefined }): ChapterRoute {
  return {
    ...route,
    stops: route.stops.map((s) => (s.chapter === chapter ? (Object.fromEntries(Object.entries({ ...s, ...patch }).filter(([, v]) => v !== undefined)) as RouteStop) : s)),
  };
}

/** 剧情里直接走到别的章的地方(选项跳转、带守卫的连线),两头都在路线上的,同一对章合成一条 */
export function jumpLines(route: Pick<ChapterRoute, "stops" | "links">, ctx: RouteContext): Array<{ from: string; to: string; shots: string[] }> {
  const on = new Set(route.stops.map((s) => s.chapter));
  const out: Array<{ from: string; to: string; shots: string[] }> = [];
  for (const j of directJumps(ctx.graph, shotLookup(ctx.shots))) {
    if (!on.has(j.from) || !on.has(j.to)) continue;
    const same = out.find((x) => x.from === j.from && x.to === j.to);
    if (same) same.shots.push(j.shot);
    else out.push({ from: j.from, to: j.to, shots: [j.shot] });
  }
  return out;
}

/** 打开路线:接过线的照原来的,没有的按现在的走法连好 */
export function openedRoute(route: ChapterRoute | null, ctx: RouteContext): ChapterRoute {
  if (route && route.stops.length > 0) return { ...route, on: true };
  return defaultRoute(ctx.graph, ctx.chapters.map((c) => c.id), shotLookup(ctx.shots));
}

/** 变量键(连同「去过某章」)→ 给创作者看的名字 */
export function varTitles(
  variables: ReadonlyArray<{ entity?: string; key: string; description?: string }>,
  entityName: (id: string) => string | undefined,
  chapters: ReadonlyArray<{ id: string; title: string }> = [],
): (key: string) => string {
  const titles = new Map([
    ...variables.map((v) => [varKeyOf(v.entity, v.key), variableTitle(v, entityName)] as const),
    ...chapters.map((c) => [visitKeyOf(c.id), `去过「${c.title}」`] as const),
  ]);
  return (key) => titles.get(key) ?? key;
}
