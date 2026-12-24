/**
 * 剧情回廊一章一卷（ADR-064 D10、E6）：章节列表与分章画卷的数据。纯函数，回廊与测试共用。
 * - 按章分卷：作品有章节，且这条剧情线从开始走得到的幕都归了章（发布时必定如此）；否则整条线一卷，与以前一致。
 * - 章节列表只列这条线上有幕的章，按章序。走过归它的任一幕的章、以及这条线开头的那一章能点开，其余「未解锁」。
 * - 分章画卷：本章、本线的子图重新排布。从别章（或开始点）进来的连线汇到一个开始点；
 *   连到别章的连线汇成卷尾出口，每个目标章一个，倒叙回前面的章也是出口。
 * - 有章节路线的线（ADR-097）按 playGraph 看：选路页能去的下一章也是连线，走得到的幕、卷尾出口都算上。
 * - 画卷背景（ADR-064 D9、E7）：分章画卷先用本章的那一套，本章没设再用本线的；横竖版取法同剧情线。
 */
import { playGraph, shotChapterIndex, type PlayBundle, type PlayProgress, type PlayStoryline, type RecapRecord } from "@actiwave/runtime-core";
import { isBackdropUrl } from "@actiwave/theme";
import { autoLayout, reachFrom, reachableShots, stableEdgeKeys, type ChoiceEdge, type LayoutMap } from "@actiwave/story-map";
import { chapterExploration, type ChapterExploration } from "./recap";
import { choiceEdgesOf } from "./story";

type Graph = PlayStoryline["graph"];
type GraphNode = Graph["nodes"][number];
type SceneNode = Extract<GraphNode, { kind: "shot" | "ending" }>;

const isScene = (n: GraphNode): n is SceneNode => n.kind === "shot" || n.kind === "ending";

/** 这条线按章分卷：作品有章节，且这条线从开始走得到的幕都归了章 */
export function lineChaptered(bundle: PlayBundle, line: PlayStoryline): boolean {
  if (!bundle.chapters?.length) return false;
  const graph = playGraph(bundle, line);
  const reach = reachableShots(graph, choiceEdgesOf(bundle, graph).edges);
  if (reach.size === 0) return false;
  for (const id of reach) if (shotChapterIndex(bundle, id) < 0) return false;
  return true;
}

/**
 * 回廊底层用哪一套画卷背景：看分章画卷时本章设了（横版地址合法）就用本章的整套，否则用本线的；
 * 章节列表与整条线一卷时 chapterId 为 null，用本线的。之后交给 galleryPanorama 按横竖屏与纹样包挑图。
 */
export function scrollBackdrop(bundle: PlayBundle, line: PlayStoryline, chapterId: string | null): PlayStoryline["backdrop"] {
  const own = chapterId ? bundle.chapters?.find((c) => c.id === chapterId)?.backdrop : undefined;
  return own && isBackdropUrl(own.landscape) ? own : line.backdrop;
}

/** 这条线上各节点所在章（章序）；开始点与没分章的节点不在表里 */
function nodeChapters(bundle: PlayBundle, graph: Graph): Map<string, number> {
  const out = new Map<string, number>();
  for (const n of graph.nodes) {
    if (!isScene(n)) continue;
    const index = shotChapterIndex(bundle, n.shot);
    if (index >= 0) out.set(n.id, index);
  }
  return out;
}

/** 节点按离开始点的远近排（图边与选项跳转都算）；走不到的排最后，按图中顺序 */
function bfsOrder(bundle: PlayBundle, graph: Graph): string[] {
  const start = graph.nodes.find((n) => n.kind === "start");
  const links = [...graph.edges, ...choiceEdgesOf(bundle, graph).edges];
  const { reachable, via } = reachFrom(start?.id, links);
  const dist = new Map<string, number>();
  const distOf = (id: string): number => {
    if (dist.has(id)) return dist.get(id)!;
    const i = via.get(id);
    const d = i === undefined ? 0 : distOf(links[i]!.from) + 1;
    dist.set(id, d);
    return d;
  };
  const order = graph.nodes.map((n, i) => ({ id: n.id, i, d: reachable.has(n.id) ? distOf(n.id) : Number.MAX_SAFE_INTEGER }));
  return order.sort((a, b) => a.d - b.d || a.i - b.i).map((o) => o.id);
}

export interface ChapterCard {
  id: string;
  /** 章序（从 0 起） */
  index: number;
  title: string;
  epigraph?: string;
  /** 卷首图：作者设的，缺省本章第一幕的首帧；没解锁的章不给 */
  coverUrl?: string;
  /** 能点开：进过这一章，或是这条线开头的那一章 */
  open: boolean;
  /** 游戏当前在这一章 */
  here: boolean;
  /** 本线本章探索（不含结局）；这一章在线上只有结局时为 null */
  exploration: ChapterExploration | null;
  /** 本线本章走过几幕、共几幕（含结局）：判断进没进过这一章，只有结局的章用它算探索度 */
  reached: { seen: number; total: number };
  /** 看过的结算（最近一次挑中的评语） */
  recap?: RecapRecord;
  /** 这一章写了结算（离开本章后可回看） */
  hasRecap: boolean;
}

/** 章节卡上的本章探索度：有过场幕时按过场幕算（同结算页），只有结局的章按走到的结局算 */
export const chapterPercent = (c: Pick<ChapterCard, "exploration" | "reached">): number =>
  c.exploration?.total ? Math.round((c.exploration.visited / c.exploration.total) * 100) : c.reached.total ? Math.round((c.reached.seen / c.reached.total) * 100) : 0;

/** 章节列表：这条线上有幕的章，按章序 */
export function lineChapters(bundle: PlayBundle, line: PlayStoryline, progress: Pick<PlayProgress, "visitedShots" | "choices" | "recaps">, currentShot?: string): ChapterCard[] {
  const chapters = bundle.chapters ?? [];
  const graph = playGraph(bundle, line);
  const byNode = nodeChapters(bundle, graph);
  const reach = reachableShots(graph, choiceEdgesOf(bundle, graph).edges);
  const order = bfsOrder(bundle, graph);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const visited = new Set(progress.visitedShots);
  const present = new Set<number>();
  for (const [id, index] of byNode) if (reach.has((nodes.get(id) as SceneNode).shot)) present.add(index);
  // 这条线开头的那一章：离开始点最近的一幕所在的章
  const firstNode = order.find((id) => byNode.has(id) && reach.has((nodes.get(id) as SceneNode).shot));
  const first = firstNode ? byNode.get(firstNode)! : -1;
  const here = currentShot ? shotChapterIndex(bundle, currentShot) : -1;
  return [...present]
    .sort((a, b) => a - b)
    .map((index) => {
      const ch = chapters[index]!;
      const inChapter = order.filter((id) => byNode.get(id) === index).map((id) => nodes.get(id) as SceneNode);
      const shots = new Set(inChapter.map((n) => n.shot));
      const seen = [...shots].filter((id) => visited.has(id)).length;
      const open = index === first || seen > 0;
      const frame = inChapter.find((n) => n.kind === "shot" && bundle.shots[n.shot]?.thumbUrl) ?? inChapter.find((n) => bundle.shots[n.shot]?.thumbUrl);
      const coverUrl = open ? (ch.coverUrl ?? (frame ? bundle.shots[frame.shot]!.thumbUrl ?? undefined : undefined)) : undefined;
      const recap = progress.recaps?.[ch.id];
      return {
        id: ch.id,
        index,
        title: ch.title,
        ...(ch.epigraph ? { epigraph: ch.epigraph } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        open,
        here: index === here,
        exploration: chapterExploration(bundle, progress, line.id, ch.id),
        reached: { seen, total: shots.size },
        ...(recap ? { recap } : {}),
        hasRecap: Boolean(ch.recap),
      };
    });
}

export interface ChapterExit {
  /** 卷尾出口节点 id（`exit:章节 id`） */
  nodeId: string;
  chapterId: string;
  index: number;
  /** 目标章能点开 */
  open: boolean;
}

export interface ChapterScroll {
  /** 子图：开始点、本章的幕、卷尾出口（出口画成结局节点，shot 即出口 id） */
  graph: Graph;
  choices: ChoiceEdge[];
  /** 子图重新排布（出口在最右一列） */
  layout: LayoutMap;
  exits: ChapterExit[];
  /** 子图的连线（稳定边 key 或选择线 id）→ 原图里对应的连线（汇到开始点、出口的有多条） */
  origin: Map<string, string[]>;
}

export const EXIT_PREFIX = "exit:";

/** 本章、本线的子图；open 判断目标章能不能点开（与章节列表一致） */
export function chapterScroll(bundle: PlayBundle, line: PlayStoryline, chapterIndex: number, open: (index: number) => boolean): ChapterScroll {
  const graph = playGraph(bundle, line);
  const byNode = nodeChapters(bundle, graph);
  const inside = (id: string) => byNode.get(id) === chapterIndex;
  const startId = graph.nodes.find((n) => n.kind === "start")?.id ?? "start";
  const keys = stableEdgeKeys(graph.edges).map((k) => k.replace(/#\d+$/, ""));
  const all = [
    ...graph.edges.map((e, i) => ({ key: keys[i]!, from: e.from, to: e.to, edge: e })),
    ...choiceEdgesOf(bundle, graph).edges.map((c) => ({ key: c.id, from: c.from, to: c.to, choice: c })),
  ];

  // 出口：本章连出去的每个目标章一个（目标没分章的不画）
  const exitIndex = new Set<number>();
  for (const l of all) if (inside(l.from) && !inside(l.to) && byNode.has(l.to)) exitIndex.add(byNode.get(l.to)!);
  const exits: ChapterExit[] = [...exitIndex]
    .sort((a, b) => a - b)
    .map((index) => {
      const id = bundle.chapters![index]!.id;
      return { nodeId: `${EXIT_PREFIX}${id}`, chapterId: id, index, open: open(index) };
    });
  const exitOf = (to: string) => `${EXIT_PREFIX}${bundle.chapters![byNode.get(to)!]!.id}`;

  const nodes: GraphNode[] = [
    { id: startId, kind: "start" },
    ...graph.nodes.filter((n) => inside(n.id)),
    ...exits.map((x) => ({ id: x.nodeId, kind: "ending" as const, shot: x.nodeId })),
  ];
  const edges: Graph["edges"] = [];
  const edgeOrigin: string[][] = [];
  const choices: ChoiceEdge[] = [];
  const origin = new Map<string, string[]>();
  // 进本章：开始点或别章连进来的，按目标幕汇成一条
  const entries = new Map<string, string[]>();
  for (const l of all) {
    if (!inside(l.to) || inside(l.from)) continue;
    entries.set(l.to, [...(entries.get(l.to) ?? []), l.key]);
  }
  for (const [to, from] of entries) {
    edges.push({ from: startId, to });
    edgeOrigin.push(from);
  }
  for (const l of all) {
    if (!inside(l.from)) continue;
    const to = inside(l.to) ? l.to : byNode.has(l.to) ? exitOf(l.to) : null;
    if (!to) continue;
    if ("choice" in l && l.choice) {
      choices.push({ ...l.choice, to });
      origin.set(l.choice.id, [l.key]);
    } else if ("edge" in l && l.edge) {
      edges.push({ ...l.edge, to });
      edgeOrigin.push([l.key]);
    }
  }
  stableEdgeKeys(edges).forEach((k, i) => origin.set(k, edgeOrigin[i]!));

  const sub: Graph = { nodes, edges };
  // 排布：与编辑器同一套规则，选项跳转参与深度（ADR-065）；卷尾出口排在最右一列
  const layout = autoLayout(sub, { choices, tail: exits.map((x) => x.nodeId) });
  return { graph: sub, choices, layout, exits, origin };
}

export interface LineSummary {
  /** 本线探索（幕与结局，0～100） */
  percent: number;
  scenesSeen: number;
  scenesTotal: number;
  /** 进过几章、看过几章的结算 */
  chaptersEntered: number;
  recapsSeen: number;
}

/** 章节列表底部：这条线的探索与章节进度 */
export function lineSummary(bundle: PlayBundle, line: PlayStoryline, progress: Pick<PlayProgress, "visitedShots" | "endings">, cards: ChapterCard[]): LineSummary {
  const graph = playGraph(bundle, line);
  const reach = reachableShots(graph, choiceEdgesOf(bundle, graph).edges);
  const endings = new Set(graph.nodes.flatMap((n) => (n.kind === "ending" ? [n.shot] : [])));
  const visited = new Set(progress.visitedShots);
  const reached = new Set(progress.endings.map((e) => e.shot));
  let done = 0;
  let scenesSeen = 0;
  let scenesTotal = 0;
  for (const id of reach) {
    const isEnding = endings.has(id);
    const seen = visited.has(id) || (isEnding && reached.has(id));
    if (seen) done++;
    if (isEnding) continue;
    scenesTotal++;
    if (seen) scenesSeen++;
  }
  const entered = cards.filter((c) => c.reached.seen > 0).length;
  return {
    percent: reach.size ? Math.floor((done / reach.size) * 100) : 0,
    scenesSeen,
    scenesTotal,
    chaptersEntered: entered,
    recapsSeen: cards.filter((c) => c.recap).length,
  };
}
