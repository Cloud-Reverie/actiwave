/**
 * 章节路线(ADR-097)给模型看的样子,和卡片上写的人话。
 * 路线读出来先去掉已经不成立的部分(删掉的章、断头的线),和保存、发布时一样。
 */
import {
  chapterShots, cleanRoute, routeArrivals, routeEntry, routeNeighbors, routeProblems, startChapter,
  type ChapterRoute, type Project, type RouteShotOf, type RouteStop, type Storyline,
} from "@actiwave/dsl";
import { clip, conditionText, type Names } from "./format";

export function shotLookup(project: Project): RouteShotOf {
  const byId = new Map(project.shots.map((s) => [s.id, s]));
  return (id) => byId.get(id);
}

/** 这条线上现在的路线(打开关着都算);没建过为 undefined */
export function lineRoute(project: Project, line: Storyline): ChapterRoute | undefined {
  if (!line.route) return undefined;
  return cleanRoute(line.route, { chapterIds: new Set((project.chapters ?? []).map((c) => c.id)), graph: line.graph, shotOf: shotLookup(project) });
}

export function openText(open: RouteStop["open"], before: number): string {
  if (open === "all") return "前面几章全走完才开";
  return `前面任意 ${Math.min(open ?? 1, Math.max(before, 1))} 章走完就开`;
}

/** 没满足开启条件时玩家看到什么 */
export function lockedText(stop: Pick<RouteStop, "lockedDisplay" | "lockedHint">): string {
  if (stop.lockedDisplay === "hide") return "完全不显示";
  return stop.lockedHint ? `锁着,提示「${stop.lockedHint}」` : "锁着";
}

/** 还没接好的地方(没有开头、没有下一章、谁也进不去、绕成圈),写成一句一条 */
export function routeGaps(project: Project, lineId?: string): string[] {
  const storylines = lineId ? project.storylines.filter((l) => l.id === lineId) : project.storylines;
  return routeProblems({ storylines, shots: project.shots, ...(project.chapters ? { chapters: project.chapters } : {}) }).map((p) => `${p.title}:${p.detail}`);
}

/** story_get 里的 chapterRoute */
export function routeView(project: Project, line: Storyline, names: Names) {
  const chapters = project.chapters ?? [];
  if (!chapters.length) return undefined;
  const shotOf = shotLookup(project);
  const here = chapters.filter((c) => chapterShots(line.graph, c.id, shotOf).length > 0);
  const route = lineRoute(project, line);
  if (!route) return here.length > 1 ? { on: false, note: "没打开:章与章之间照剧情图的连线一章接一章,玩家不能自己挑" } : undefined;
  const { before, after } = routeNeighbors(route);
  const first = startChapter(line.graph, shotOf);
  const arrivals = routeArrivals(route, first);
  const onRoute = new Set(route.stops.map((s) => s.chapter));
  const left = here.filter((c) => !onRoute.has(c.id)).map((c) => c.title);
  const gaps = routeGaps(project, line.id);
  return {
    on: route.on,
    ...(route.on ? {} : { note: "关着:接好的线留着,玩起来和没有路线一样" }),
    ...(route.title ? { pageTitle: route.title } : {}),
    look: route.look === "map" ? "map" : "cards",
    ...(route.warn === false ? { remindMissed: false } : {}),
    chapters: route.stops.map((s) => {
      const prev = before.get(s.chapter)!;
      const entry = routeEntry(line.graph, s, shotOf);
      const arrival = arrivals.get(s.chapter);
      return {
        chapter: names.chapter(s.chapter),
        ...(s.chapter === first ? { first: true } : { after: prev.map(names.chapter) }),
        ...(arrival?.from.length ? { comesFrom: arrival.from.map(names.chapter) } : {}),
        ...(arrival?.maybe.length ? { maybeVisited: arrival.maybe.map(names.chapter) } : {}),
        next: after.get(s.chapter)!.map(names.chapter),
        shots: chapterShots(line.graph, s.chapter, shotOf).length,
        ...(entry ? { startsAt: names.shot(entry) } : {}),
        ...(prev.length > 1 ? { opens: openText(s.open, prev.length) } : {}),
        ...(s.condition ? { condition: conditionText(s.condition, names), whenLocked: lockedText(s) } : {}),
        ...(s.teaser ? { teaser: s.teaser } : {}),
      };
    }),
    ...(left.length ? { notOnRoute: left } : {}),
    ...(gaps.length ? { problems: gaps } : {}),
  };
}

const LOOK = { cards: "卡片", map: "地图" } as const;

/** 整条路线写成几行(卡片上「打开章节路线」那一项) */
export function routeText(route: ChapterRoute, names: Names, max = 900): string {
  const { before, after } = routeNeighbors(route);
  const head = [route.title ? `选路页标题「${route.title}」` : "", route.look === "map" ? "选路页用地图" : "", route.warn === false ? "去了会错过别处也不提醒" : ""].filter(Boolean).join(";");
  const lines = route.stops.map((s) => {
    const next = after.get(s.chapter)!.map((c) => `「${names.chapter(c)}」`).join("");
    const prev = before.get(s.chapter)!.length;
    const more = [
      prev > 1 && s.open ? openText(s.open, prev) : "",
      s.condition ? `开启条件 ${conditionText(s.condition, names)}(没满足时${lockedText(s)})` : "",
      s.teaser ? `介绍「${s.teaser}」` : "",
    ].filter(Boolean).join(";");
    return `「${names.chapter(s.chapter)}」走完${next ? `可以去${next}` : "后面没有接别的章"}${more ? `;${more}` : ""}`;
  });
  return clip([head, ...lines].filter(Boolean).join("\n"), max);
}

/** 路线上一个字段的值写成人话;没有值时写缺省是什么 */
export function routeFieldText(field: string, value: unknown, names: Names, before = 1): string | null {
  switch (field) {
    case "on": return value ? "打开" : "关上";
    case "look": return LOOK[(value ?? "cards") as keyof typeof LOOK] ?? String(value);
    case "warn": return value === false ? "不提醒" : "先提醒一句";
    case "open": return openText(value as RouteStop["open"], before);
    case "lockedDisplay": return value === "hide" ? "完全不显示" : "锁着显示";
    case "condition": return value ? conditionText(value as RouteStop["condition"], names) : null;
    case "entry": return value ? `「${names.shot(String(value))}」` : null;
    default: return value === undefined || value === null ? null : String(value);
  }
}

export const ROUTE_FIELD_LABELS: Record<string, string> = {
  on: "章节路线",
  title: "选路页的标题",
  look: "选路页的样子",
  warn: "去了会错过别处时",
  entry: "从哪一幕开始",
  open: "前面走完几章才开",
  condition: "开启条件",
  lockedDisplay: "没满足条件时",
  lockedHint: "没满足条件时的提示",
  teaser: "选路页上的一句介绍",
};

