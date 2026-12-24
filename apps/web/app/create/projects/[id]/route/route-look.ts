/**
 * 选路页样式(ADR-097):卡片或地图、每一处放在图上哪里、线怎么弯,以及预览里给玩家看的那一刻。纯函数,页面与测试共用。
 */
import { sameLeg, type ChapterRoute, type MapSpot, type RouteMap } from "@actiwave/dsl";
import { routeStopViews, type PlayRouteMap, type RouteCommand, type RouteStopView } from "@actiwave/runtime-core";
import { arcVia, layeredSpots, legVia } from "@actiwave/runtime-react/route-map";
import { patchStop, type StopCard } from "./route-view";

type Cards = ReadonlyMap<string, StopCard>;
export const MAX_BENDS = 8;

const round = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
export const roundSpot = (p: MapSpot): MapSpot => ({ x: round(p.x), y: round(p.y) });

/** 改地图的设置;值为 undefined 的那几项去掉 */
export function patchMap(route: ChapterRoute, patch: { [K in keyof RouteMap]?: RouteMap[K] | undefined }): ChapterRoute {
  return { ...route, map: Object.fromEntries(Object.entries({ ...route.map, ...patch }).filter(([, v]) => v !== undefined)) as RouteMap };
}

/** 换成卡片或地图。第一次换成地图时,按先后顺序把每一处先摆上去,作者再拖到想要的位置;换回卡片,摆好的都留着 */
export function withLook(route: ChapterRoute, look: "cards" | "map"): ChapterRoute {
  if (look === "cards") {
    const { look: _look, ...rest } = route;
    return rest;
  }
  const next: ChapterRoute = { ...route, look, map: route.map ?? {} };
  if (route.stops.some((s) => s.spot)) return next;
  const spots = layeredSpots(route.stops.map((s) => s.chapter), route.links);
  return { ...next, stops: route.stops.map((s) => ({ ...s, spot: roundSpot(spots.get(s.chapter)!) })) };
}

/** 把收在角落的一处放到图上:从正中往外找一个离别处都不太近的位置 */
export function freeMapSpot(route: ChapterRoute): MapSpot {
  const taken = route.stops.flatMap((s) => (s.spot ? [s.spot] : []));
  const far = (p: MapSpot) => Math.min(2, ...taken.map((q) => Math.hypot((p.x - q.x) * 16, (p.y - q.y) * 9) / 16));
  const grid = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].flatMap((x) => [0.5, 0.35, 0.65].map((y) => ({ x, y })));
  return grid.find((p) => far(p) >= 0.14) ?? grid.reduce((a, b) => (far(b) > far(a) ? b : a));
}

export const withSpot = (route: ChapterRoute, chapter: string, spot: MapSpot | undefined) => patchStop(route, chapter, { spot: spot && roundSpot(spot) });

/** 两头都在图上的每一条线 */
export function mapLinks(route: ChapterRoute): Array<{ from: string; to: string }> {
  const on = new Set(route.stops.flatMap((s) => (s.spot ? [s.chapter] : [])));
  return route.links.filter((l) => on.has(l.from) && on.has(l.to));
}

/** 一条线依次经过的弯折点;没配过时是默认那道弧的顶 */
export function bends(route: ChapterRoute, from: string, to: string): MapSpot[] {
  const via = legVia(route.map?.legs, from, to);
  if (via.length) return via;
  const spot = (c: string) => route.stops.find((s) => s.chapter === c)!.spot!;
  return [arcVia(spot(from), spot(to))];
}

/** 改一条线怎么弯;via 为空 = 恢复默认的弧 */
export function withBends(route: ChapterRoute, from: string, to: string, via: readonly MapSpot[]): ChapterRoute {
  const rest = (route.map?.legs ?? []).filter((l) => !sameLeg(l, from, to));
  const legs = via.length ? [...rest, { from, to, via: via.map(roundSpot) }] : rest;
  return patchMap(route, { legs: legs.length ? legs : undefined });
}

// ---------- 预览 ----------

const playMap = (route: ChapterRoute, pictures: Readonly<Record<string, string>>): PlayRouteMap | undefined => {
  if (route.look !== "map") return undefined;
  const { picture, here, aside, ...map } = route.map ?? {};
  const pictureUrl = picture && pictures[picture.assetId];
  return { ...map, ...(pictureUrl ? { pictureUrl } : {}), ...(here?.trim() ? { here: here.trim() } : {}), ...(aside?.trim() ? { aside: aside.trim() } : {}) };
};

const command = (route: ChapterRoute, map: PlayRouteMap | undefined, stops: RouteStopView[], cards: Cards, walked: readonly string[]): RouteCommand => ({
  type: "SHOW_ROUTE",
  storylineId: "preview",
  ...(route.title?.trim() ? { title: route.title.trim() } : {}),
  ...(map ? { map } : {}),
  ...(walked.length ? { from: walked.at(-1)! } : {}),
  stops,
  walked: walked.map((chapter) => ({ chapter, title: cards.get(chapter)?.title ?? "" })),
});

/** 摆地点时:每一处都亮着、写着名字 */
export function planView(route: ChapterRoute, cards: Cards, pictures: Readonly<Record<string, string>>): RouteCommand {
  const map = playMap(route, pictures);
  const stops = route.stops.flatMap((s): RouteStopView[] => {
    const card = cards.get(s.chapter);
    return card ? [{ chapter: s.chapter, state: "open", title: card.title, ...(s.teaser ? { teaser: s.teaser } : {}), ...(card.pictureUrl ? { pictureUrl: card.pictureUrl } : {}), ...(map && s.spot ? { spot: s.spot } : {}) }] : [];
  });
  return command(route, map, stops, cards, []);
}

/** 摆地点时画出来的线:第一段画成走过的样子,好看出「走过的路线」什么样 */
export const planLinks = (route: ChapterRoute) => mapLinks(route).map((l, i) => ({ ...l, ...(i === 0 && route.map?.trail !== false ? { walked: true } : {}) }));

/** 试一下:去过这几章以后的选路页。有开启条件的先锁着给作者看;除了它没有别处可去时放行 */
export function tryView(route: ChapterRoute, cards: Cards, pictures: Readonly<Record<string, string>>, walked: readonly string[]): RouteCommand {
  const map = playMap(route, pictures);
  const gated = new Set(route.stops.flatMap((s) => (s.condition ? [s.chapter] : [])));
  const views = (met: boolean) =>
    routeStopViews({ ...route, map }, new Set(walked), (chapter) => {
      const card = cards.get(chapter);
      return card && { title: card.title, ...(card.pictureUrl ? { pictureUrl: card.pictureUrl } : {}), ready: true, met: met || !gated.has(chapter) };
    });
  const strict = views(false);
  return command(route, map, strict.some((s) => s.state === "open") ? strict : views(true), cards, walked);
}

/** 从这里接着走:只有一处可去时直接过去,停在玩家真要挑的那一次;没有地方可去了 choices 为 0 */
export function tryWalk(route: ChapterRoute, cards: Cards, walked: readonly string[]): { walked: string[]; choices: number } {
  const path = [...walked];
  for (;;) {
    const { stops } = tryView(route, cards, {}, path);
    const open = stops.filter((s) => s.state === "open");
    if (open.length !== 1 || stops.some((s) => s.state === "locked")) return { walked: path, choices: open.length };
    path.push(open[0]!.chapter);
  }
}

/** 从故事开头的那一章走起 */
export function tryStart(route: ChapterRoute, cards: Cards): { walked: string[]; choices: number } {
  const first = route.stops.find((s) => cards.get(s.chapter)?.first)?.chapter;
  return first ? tryWalk(route, cards, [first]) : { walked: [], choices: 0 };
}
