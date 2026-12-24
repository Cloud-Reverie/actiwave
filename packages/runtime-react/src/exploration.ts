/**
 * 探索度（播放器皮肤执行计划 A6，主菜单）：
 * - 分母：每条剧情线从开始可达的分镜（含结局）的并集——走不到的分镜不算，所以总能到 100%。
 * - 分子：进入过的分镜与分母的交集。
 * 「幕」不含结局，结局单独计数；剧情线以走过它的连线或在它上面留下回放点为「走过」。
 */
import { playGraph, type PlayBundle, type PlayProgress } from "@actiwave/runtime-core";
import { reachableShots } from "@actiwave/story-map";
import { choiceEdgesOf } from "./story";

export interface Exploration {
  /** 0～100 的整数 */
  percent: number;
  shotsVisited: number;
  shotsTotal: number;
  endingsReached: number;
  endingsTotal: number;
  linesWalked: number;
  linesTotal: number;
}

export function exploration(progress: PlayProgress, bundle: PlayBundle): Exploration {
  const reach = new Set<string>();
  const endings = new Set<string>();
  for (const line of bundle.storylines) {
    const graph = playGraph(bundle, line);
    const shots = reachableShots(graph, choiceEdgesOf(bundle, graph).edges);
    for (const id of shots) reach.add(id);
    for (const n of line.graph.nodes) if (n.kind === "ending" && shots.has(n.shot)) endings.add(n.shot);
  }
  const visited = new Set(progress.visitedShots);
  const reached = new Set(progress.endings.map((e) => e.shot));
  let shotsVisited = 0;
  let shotsTotal = 0;
  let all = 0;
  for (const id of reach) {
    const done = endings.has(id) ? reached.has(id) || visited.has(id) : visited.has(id);
    if (done) all++;
    if (endings.has(id)) continue;
    shotsTotal++;
    if (done) shotsVisited++;
  }
  const endingsReached = [...endings].filter((id) => reached.has(id) || visited.has(id)).length;
  const walkedLines = new Set<string>();
  for (const key of progress.takenLinks) walkedLines.add(key.slice(0, key.indexOf("|")));
  for (const cp of Object.values(progress.checkpoints)) if (cp.storylineId) walkedLines.add(cp.storylineId);
  const lineIds = bundle.storylines.map((l) => l.id);
  // 只有一条剧情线时，进入过任何分镜就算走过
  const linesWalked = lineIds.filter((id) => walkedLines.has(id) || (lineIds.length === 1 && visited.size > 0)).length;
  return {
    percent: reach.size === 0 ? 0 : Math.floor((all / reach.size) * 100),
    shotsVisited,
    shotsTotal,
    endingsReached,
    endingsTotal: endings.size,
    linesWalked,
    linesTotal: lineIds.length,
  };
}

/** 存档停在哪：剧情线名与分镜名（主菜单「上次停在」） */
export function resumeOf(save: { storylineId?: string; position: { shot: string } | null } | null, bundle: PlayBundle): { storyline?: string; shot?: string } | null {
  if (!save?.position) return null;
  const line = bundle.storylines.find((l) => l.id === save.storylineId);
  const shot = bundle.shots[save.position.shot];
  return { storyline: bundle.storylines.length > 1 ? line?.title : undefined, shot: shot?.title };
}

/** 作品的全部结局：按剧情线顺序、图中节点顺序，同一结局分镜只列一次（结局页「结局收藏」） */
export function endingsOf(bundle: PlayBundle, progress: PlayProgress): { shot: string; title?: string; reached: boolean }[] {
  const reached = new Set(progress.endings.map((e) => e.shot));
  const seen = new Set<string>();
  const out: { shot: string; title?: string; reached: boolean }[] = [];
  for (const line of bundle.storylines) {
    for (const n of line.graph.nodes) {
      if (n.kind !== "ending" || seen.has(n.shot)) continue;
      seen.add(n.shot);
      out.push({ shot: n.shot, title: bundle.shots[n.shot]?.title, reached: reached.has(n.shot) });
    }
  }
  return out;
}
