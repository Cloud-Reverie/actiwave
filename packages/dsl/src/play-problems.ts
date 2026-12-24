/**
 * 试玩、发布之前要改的地方,写成创作者看得懂的话(ADR-094):哪里、为什么、点过去改哪一处。
 * 规则只有一套,在 validate.ts;这里只负责把一条校验结果翻成人话并认出位置。没有专门写法的,退回「位置 + 原来的说明」。
 * 另外找出「走到这里就断了」的分镜(validateProject 不拦:草稿可以先玩到断的地方)。
 */
import { activeRoute, chapterExits, directJumps, routeCycles, routeEntries, routeHops, routeNeighbors, startChapter, type RouteShot } from "./route";
import type { ChapterRoute, Graph, Project, Shot } from "./types";
import { lineGotos, reachableShots, type ValidationIssue } from "./validate";

/** 点过去改哪里 */
export type ProblemTarget =
  /** 剧情图;node = 图上的节点 */
  | { kind: "graph"; storyline?: string; node?: string }
  /** 分镜;ref = 分镜页里打开哪一处(beat:… / choice:…) */
  | { kind: "shot"; shot: string; storyline?: string; ref?: string }
  | { kind: "entity"; entity: string; type?: string }
  /** 作品设定:选角、变量 */
  | { kind: "structure" }
  | { kind: "chapters" }
  /** 章节路线(ADR-097);chapter = 路线上的哪一章 */
  | { kind: "route"; storyline: string; chapter?: string };

export interface PlayProblem {
  title: string;
  detail: string;
  /** 按钮上的字 */
  action: string;
  target: ProblemTarget;
}

/** 翻成人话要用的最少内容(剧情图保存时手上只有分镜标题) */
type ProjectLike = Pick<Project, "codex" | "chapters"> & {
  storylines: ReadonlyArray<{ id: string; title?: string; graph: Graph; route?: ChapterRoute }>;
  shots: ReadonlyArray<Pick<Shot, "id" | "title"> & Partial<Pick<Shot, "beats" | "choices" | "chapter">>>;
};

interface Place {
  line?: string;
  shot?: ProjectLike["shots"][number];
  beat?: number;
  choice?: number;
  option?: number;
  chapter?: string;
  /** 章节路线上的一章 */
  stop?: string;
  entity?: string;
}

const quote = (s: string) => `「${s}」`;

function placeOf(at: string, project: ProjectLike): Place {
  const out: Place = {};
  const num = (re: RegExp) => {
    const m = re.exec(at);
    return m ? Number(m[1]) : undefined;
  };
  const line = /^storylines\.([^.\s]+)/.exec(at)?.[1];
  if (line) out.line = line;
  const shotId = /(?:^|\.)shots\.([^.[\s]+)/.exec(at)?.[1];
  const shot = shotId ? project.shots.find((s) => s.id === shotId) : undefined;
  if (shot) out.shot = shot;
  const beat = num(/\.beats\[(\d+)\]/);
  if (beat !== undefined) out.beat = beat;
  const choice = num(/choices\[(\d+)\]/);
  if (choice !== undefined) out.choice = choice;
  const option = num(/\.options\[(\d+)\]/);
  if (option !== undefined) out.option = option;
  const chapter = /^chapters\.([^.\s]+)/.exec(at)?.[1];
  if (chapter) out.chapter = chapter;
  const stop = /^storylines\.[^.\s]+\.route\.stops\.([^.\s]+)/.exec(at)?.[1];
  if (stop) out.stop = stop;
  const entity = /^codex\.([^.\s]+)/.exec(at)?.[1];
  if (entity) out.entity = entity;
  return out;
}

/** 一条校验结果 → 人话 */
export function describeIssue(issue: ValidationIssue, project: ProjectLike): PlayProblem {
  const place = placeOf(issue.at, project);
  const lineTitle = (id: string | undefined) => project.storylines.find((l) => l.id === id)?.title || "剧情线";
  const { shot } = place;
  const card = shot && place.choice !== undefined ? shot.choices?.[place.choice] : undefined;
  const option = card && place.option !== undefined ? card.options[place.option] : undefined;
  const beat = shot && place.beat !== undefined ? shot.beats?.[place.beat] : undefined;

  const graph: ProblemTarget = { kind: "graph", ...(place.line ? { storyline: place.line } : {}) };
  const entityType = project.codex.find((c) => c.id === place.entity)?.type;
  const target: ProblemTarget = shot
    ? { kind: "shot", shot: shot.id, ...(place.line ? { storyline: place.line } : {}), ...(card ? { ref: `choice:${card.id}` } : beat?.id ? { ref: `beat:${beat.id}` } : {}) }
    : place.stop && place.line ? { kind: "route", storyline: place.line, chapter: place.stop }
    : place.chapter ? { kind: "chapters" }
      : place.entity ? { kind: "entity", entity: place.entity, ...(entityType ? { type: entityType } : {}) }
        : /^(selection|variables)/.test(issue.at) || issue.at === "storylines" ? { kind: "structure" }
          : graph;
  const stopTitle = place.stop ? project.chapters?.find((c) => c.id === place.stop)?.title : undefined;
  const where = shot ? `${quote(shot.title || shot.id)}${place.beat !== undefined ? `第 ${place.beat + 1} 拍` : ""}` : stopTitle ? `${quote(stopTitle)}的开启条件` : "";
  const msg = issue.message;
  const make = (title: string, detail: string, action: string, to: ProblemTarget = target): PlayProblem => ({ title, detail, action, target: to });

  const starts = /必须有且仅有一个 start 节点\(当前 (\d+) 个\)/.exec(msg);
  if (starts)
    return starts[1] === "0"
      ? make(`${quote(lineTitle(place.line))}还没有开头`, "故事要从「开始」接到第一个分镜，玩家才知道从哪里看起。", "去加开头", graph)
      : make(`${quote(lineTitle(place.line))}有 ${starts[1]} 个开头`, "一条剧情线只能有一个「开始」，留一个就好。", "去看看", graph);
  if (msg.startsWith("至少需要一个 ending 节点")) return make(`${quote(lineTitle(place.line))}还没有结局`, "至少要有一个结局，故事才有地方停下来。", "去加结局", graph);
  if (msg === "至少需要一条剧情流") return make("还没有剧情线", "先建一条剧情线，再往里放分镜。", "去新建", { kind: "graph" });

  const mention = /^@"(.+)" 不在设定集中/.exec(msg);
  if (mention)
    return make(`${where || "章节结算里"}提到了一个还没有的设定`, `「人物与场景」里没有${quote(mention[1]!)}。先去建一个，或者把这里的 @${mention[1]} 改掉。`, "去改这里");
  if (/^选择卡锚定的拍/.test(msg)) return make(`${where}的选择没有挂在哪一拍上`, "原来那一拍已经删掉了，重新选一拍，玩家看完它就会看到选项。", "去选一拍");
  const goto = /^跳转目标分镜 "(.+)" 不存在/.exec(msg);
  if (goto)
    return make(`${where}有个选项没接好`, `选${quote(option?.label ?? "这个选项")}以后要去的那一镜，已经不在这条剧情线上了。`, "去选下一镜");
  if (/^每张选择卡至少要有一个/.test(msg))
    return make(`${where}的选择可能把玩家困住`, "每个选项都是问询，或者都有出现条件。留一个随时能选、选了就往下走的。", "去改选项");
  if (/^存在多条剧情流/.test(msg)) return make("还没写每条剧情线由谁来玩", "有两条以上的剧情线时，要给每条线配一位主角，玩家开场先选人。", "去配主角");
  const locked = /^剧情流 "(.+)" 未被选角卡绑定/.exec(msg);
  if (locked) return make(`玩家进不去${quote(lineTitle(locked[1]))}`, "这条剧情线还没有配主角。给它配一位，或者删掉这条线。", "去配主角", { kind: "structure" });
  const undeclared = /未声明的变量 "(.+)"/.exec(msg);
  if (undeclared)
    return make(`${where || quote(lineTitle(place.line))}用到了一个还没有的变量`, `${quote(undeclared[1]!)}已经删掉或者改名了。换一个变量，或者去掉这一条。`, "去改这里");
  if (/^条件里要去过的章节/.test(msg))
    return make(`${where || (place.chapter ? "章节结算里" : quote(lineTitle(place.line)))}有个条件要去过一章，那一章已经删掉了`, "换成别的章，或者去掉这一条。", "去改这里");
  const missingShot = /^(?:结局|shot)节点引用的分镜 "(.+)" 不存在/.exec(msg);
  if (missingShot) return make("剧情图上有一个空的节点", "它对应的分镜已经删掉了，把这个节点也删掉就好。", "去看看", graph);
  if (msg === "结局节点不能有出边(结局没有后续)") return make("有个结局后面还接着东西", "到了结局故事就结束了，把它后面的连线去掉。", "去看看", graph);
  if (msg === "自环边") return make("有个分镜接回了自己", "玩家会一直重看这一镜，把这条连线去掉或接到别处。", "去看看", graph);
  const chapter = /^分镜「(.+)」还没分章/.exec(msg);
  if (chapter) return make(`${quote(chapter[1]!)}还没有分章`, "作品分了章节，玩家走得到的分镜都要归到某一章，才能发布。", "去分章", { kind: "chapters" });

  // 没有专门写法的:位置 + 原来的说明。标识换成名字,已经不在的只说「不存在」,不把标识给人看
  const named = msg
    .replace(/(变量 )?"([^"]+)"/g, (_all, isVar: string | undefined, id: string) => {
      const name = isVar ? id : (project.shots.find((s) => s.id === id)?.title ?? project.codex.find((c) => c.id === id)?.name ?? project.storylines.find((l) => l.id === id)?.title);
      return `${isVar ?? ""}${name ? quote(name) : ""}`;
    })
    .replace(/\s*(「[^」]*」)\s*/g, "$1")
    .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "");
  const title = where
    || (place.chapter ? `章节${quote(project.chapters?.find((c) => c.id === place.chapter)?.title ?? "")}有一处要改` : "")
    || (place.entity ? `${quote(project.codex.find((c) => c.id === place.entity)?.name ?? place.entity)}有一处要改` : "")
    || (place.line ? `${quote(lineTitle(place.line))}有一处要改` : "作品设定有一处要改");
  return make(where ? `${title}有一处要改` : title, named, "去看看");
}

/** 找断头路要用的最少内容:播放包和作品草稿都有 */
export interface DeadEndInput {
  storylines: ReadonlyArray<{ id: string; title?: string; graph: Graph; route?: ChapterRoute }>;
  shots: ReadonlyArray<Pick<Shot, "id" | "title"> & Partial<Pick<Shot, "choices" | "chapter">>>;
}

/**
 * 玩家从开头走得到、走完却没有下一镜的分镜(结局不算):
 * 没有选择、也没有连线的,是「后面断了」;有选择、但某个选项没写去哪一镜的,点名那个选项。
 * 打开了章节路线的线(ADR-097):走完没有下一镜就是本章结束,下一章去哪由路线定,不算断头(路线自己的问题见 routeProblems)。
 */
export function deadEnds(input: DeadEndInput): PlayProblem[] {
  const shotOf = new Map(input.shots.map((s) => [s.id, s]));
  const out: PlayProblem[] = [];
  for (const line of input.storylines) {
    const { nodes, edges } = line.graph;
    const start = nodes.find((n) => n.kind === "start");
    if (!start) continue;
    const nodeOfShot = new Map(nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.shot, n.id] as const])));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const queue = [start.id];
    const route = activeRoute(line.route);
    const hops = routeHops(line.graph, route, (id) => shotOf.get(id));
    if (!edges.some((e) => e.from === start.id)) {
      const target: ProblemTarget = { kind: "graph", storyline: line.id, node: start.id };
      out.push(
        nodes.length > 1
          ? { title: `${quote(line.title || "剧情线")}的开头还没接到分镜`, detail: "从「开始」拉一条线到第一个分镜，玩家才进得去。", action: "去接上", target }
          : { title: `${quote(line.title || "剧情线")}还没有分镜`, detail: "先加第一个分镜，写上几拍画面和对白，就能试玩了。", action: "去加分镜", target },
      );
      continue;
    }
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (!node) continue;
      const next = edges.filter((e) => e.from === id).map((e) => e.to);
      queue.push(...next);
      if (node.kind !== "shot") continue;
      const shot = shotOf.get(node.shot);
      const options = (shot?.choices ?? []).flatMap((c) => c.options.map((o) => ({ card: c, o })));
      for (const { o } of options) if (o.goto && nodeOfShot.has(o.goto)) queue.push(nodeOfShot.get(o.goto)!);
      for (const to of hops.get(node.shot) ?? []) if (nodeOfShot.has(to)) queue.push(nodeOfShot.get(to)!);
      if (next.length > 0 || !shot || route) continue;
      const title = quote(shot.title || shot.id);
      const loose = options.filter(({ o }) => !o.goto && !o.revisit);
      if (options.length === 0)
        out.push({ title: `${title}后面断了`, detail: "玩到这里没有下一镜，也没有结局。", action: "去接上", target: { kind: "graph", storyline: line.id, node: id } });
      for (const { card, o } of loose)
        out.push({ title: `${title}有个选项没接好`, detail: `选${quote(o.label)}以后，没有写接着去哪一镜。`, action: "去选下一镜", target: { kind: "shot", shot: shot.id, storyline: line.id, ref: `choice:${card.id}` } });
    }
  }
  return out;
}

/** 找章节路线问题要用的最少内容 */
export interface RouteInput {
  storylines: DeadEndInput["storylines"];
  shots: ReadonlyArray<RouteShot & { id: string }>;
  chapters?: ReadonlyArray<{ id: string; title: string }>;
}

/**
 * 章节路线走不通的地方(ADR-097),只看怎么接,不看条件:
 * 没有开头、没有下一章、绕成圈、谁也进不去。条件够不够得到、会不会一章都打不开,要把每条路上的选项都算过才知道,
 * 由 runtime-core 的 routePlayProblems 给。
 */
export function routeProblems(input: RouteInput): PlayProblem[] {
  const shotById = new Map(input.shots.map((s) => [s.id, s]));
  const shotOf = (id: string) => shotById.get(id);
  const titleOf = (id: string) => quote(input.chapters?.find((c) => c.id === id)?.title ?? "这一章");
  const out: PlayProblem[] = [];
  for (const line of input.storylines) {
    const route = activeRoute(line.route);
    if (!route) continue;
    const to = (chapter?: string): ProblemTarget => ({ kind: "route", storyline: line.id, ...(chapter ? { chapter } : {}) });
    const entries = routeEntries(line.graph, route, shotOf);
    const exits = chapterExits(line.graph, entries, shotOf);
    const jumps = directJumps(line.graph, shotOf);
    const reached = reachableShots(line.graph, lineGotos(line, shotById));
    const { before, after } = routeNeighbors(route);
    const first = startChapter(line.graph, shotOf);
    if (first && !route.stops.some((s) => s.chapter === first))
      out.push({ title: `${titleOf(first)}不在路线上`, detail: "故事从这一章开始，路线要从它接起。", action: "去加上", target: to() });
    for (const { chapter } of route.stops) {
      if (!entries.has(chapter)) out.push({ title: `${titleOf(chapter)}没有开头`, detail: "还没选从哪一幕开始。", action: "去选", target: to(chapter) });
      if (chapter !== first && before.get(chapter)!.length === 0 && !jumps.some((j) => j.to === chapter))
        out.push({ title: `${titleOf(chapter)}谁也进不去`, detail: "它没有连到任何一章。不想要它，就把它移出路线。", action: "去接线", target: to(chapter) });
      if (after.get(chapter)!.length === 0 && exits.some((x) => x.chapter === chapter && reached.has(x.shot)))
        out.push({ title: `${titleOf(chapter)}没有下一章`, detail: "走完没有地方可去，也不是结局，玩家会卡在这里。", action: "去接线", target: to(chapter) });
    }
    for (const ring of routeCycles(route)) {
      const names = ring.map(titleOf);
      out.push({ title: "路线绕成了圈", detail: `${names.slice(0, -1).join("、")}和${names[names.length - 1]}互相要求对方先走完，都打不开。`, action: "去断开一条", target: to(ring[0]) });
    }
  }
  return out;
}

/** 校验结果全部翻成人话,再加上断头路;同样的话只说一次 */
export function playProblems(issues: readonly ValidationIssue[], project: ProjectLike): PlayProblem[] {
  const all = [...issues.map((i) => describeIssue(i, project)), ...deadEnds(project)];
  const seen = new Set<string>();
  return all.filter((p) => {
    const key = `${p.title}\n${p.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 几处要改的地方连成一段话(接口的报错、弹窗里的提示) */
export function problemText(problems: readonly PlayProblem[], max = 3): string {
  const head = problems.slice(0, max).map((p) => `${p.title}：${p.detail}`).join(" ");
  return problems.length > max ? `${head} 另外还有 ${problems.length - max} 处。` : head;
}
