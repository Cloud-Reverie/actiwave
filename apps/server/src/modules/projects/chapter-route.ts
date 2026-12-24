import { ChapterRoute, activeRoute, cleanRoute, routeEntries, type Chapter, type Graph, type RouteMap, type RouteShotOf } from "@actiwave/dsl";
import type { PlayRoute, PlayRouteMap } from "@actiwave/runtime-core";

/**
 * 章节路线(ADR-097)在服务端的读取:c_storyboard_maps.route 只经保存接口校验后写入。
 * 读出时按 schema 解析,再去掉已经不成立的部分(删掉的章、断头的连线、不归这一章的开头),
 * 所以删章删幕时不用逐处去改路线。解析不过当作没有。
 */
export function readRoute(raw: unknown, ctx: { chapters: readonly Chapter[] | null | undefined; graph?: Graph; shotOf?: RouteShotOf }): ChapterRoute | null {
  if (raw === null || raw === undefined) return null;
  const parsed = ChapterRoute.safeParse(raw);
  if (!parsed.success) return null;
  return cleanRoute(parsed.data, { chapterIds: new Set((ctx.chapters ?? []).map((c) => c.id)), graph: ctx.graph, shotOf: ctx.shotOf });
}

/**
 * 发布包里的路线:打开了的才有;各站从哪一幕开始在这里定好,图换成地址(不可用的不带,播放器取卷首图、主题自带的地图)。
 * 选了卡片的,地图的底图、位置都不下发
 */
export function playRoute(route: ChapterRoute | null | undefined, graph: Graph, shotOf: RouteShotOf, urls: ReadonlyMap<string, string>): PlayRoute | undefined {
  const active = activeRoute(route);
  if (!active) return undefined;
  const entries = routeEntries(graph, active, shotOf);
  const mapped = active.look === "map";
  return {
    ...(active.title?.trim() ? { title: active.title.trim() } : {}),
    ...(mapped ? { map: playMap(active.map ?? {}, urls) } : {}),
    ...(active.warn === false ? { warn: false as const } : {}),
    stops: active.stops.map(({ at: _at, picture, entry: _entry, spot, ...s }) => {
      const entry = entries.get(s.chapter);
      const pictureUrl = picture ? urls.get(picture.assetId) : undefined;
      return { ...s, ...(entry ? { entry } : {}), ...(pictureUrl ? { pictureUrl } : {}), ...(mapped && spot ? { spot } : {}) };
    }),
    links: active.links,
  };
}

function playMap({ picture, here, aside, ...map }: RouteMap, urls: ReadonlyMap<string, string>): PlayRouteMap {
  const pictureUrl = picture ? urls.get(picture.assetId) : undefined;
  return { ...map, ...(pictureUrl ? { pictureUrl } : {}), ...(here?.trim() ? { here: here.trim() } : {}), ...(aside?.trim() ? { aside: aside.trim() } : {}) };
}
