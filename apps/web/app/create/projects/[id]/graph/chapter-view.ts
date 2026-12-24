/**
 * 章节在剧情长卷上的视图态(ADR-064 E2,设计稿「创作端 · 章节分段与只看本章」):
 * 节点归章、章节色带、「只看本章」筛选、倒叙连线、章节面板的统计。纯函数,页面与测试共用。
 * 颜色只给 CSS 变量(tokens.css 的 --chapter-*),按章序取模。
 */
import type { SceneNode } from "./layout-core";
import { displayVar, reachableShots, type Chapter, type ChapterRecap, type Condition, type Graph, type RecapQuote, type VarEffect } from "@actiwave/dsl";

export const CHAPTER_COLOR_COUNT = 8;
export const chapterColor = (index: number): string => `var(--chapter-${(index % CHAPTER_COLOR_COUNT) + 1})`;
export const LOOSE_COLOR = "var(--chapter-loose)";

const DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
/** 章序的中文写法:1 → 第一章,10 → 第十章,21 → 第二十一章(最多 30 章) */
export function chapterOrdinal(n: number): string {
  if (n <= 10) return `第${n === 10 ? "十" : DIGITS[n]}章`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `第${tens === 1 ? "" : DIGITS[tens]}十${ones ? DIGITS[ones] : ""}章`;
}
export const chapterLabel = (index: number, title: string): string => `${chapterOrdinal(index + 1)} ${title}`;
/** 打开了章节路线的线上章没有固定的先后,只写章名(ADR-097) */
export const chapterTitleOnly = (_index: number, title: string): string => title;
/** 轨道边上写不下长章名:超过 7 个字的留前 6 个 */
export const clipTitle = (title: string): string => ([...title].length > 7 ? `${[...title].slice(0, 6).join("")}…` : title);

/** 节点所属章:章节存在时给序号;没分章、或指向已删的章 → null;开始节点不在表里 */
export type NodeChapter = { id: string; index: number } | null;

export function nodeChapters(
  graph: Graph,
  chapterOfShot: (shotId: string) => string | undefined,
  chapters: readonly Chapter[],
): Map<string, NodeChapter> {
  const index = new Map(chapters.map((c, i) => [c.id, i]));
  const out = new Map<string, NodeChapter>();
  for (const n of graph.nodes) {
    if (n.kind === "start") continue;
    const ch = chapterOfShot(n.shot);
    const i = ch === undefined ? undefined : index.get(ch);
    out.set(n.id, i === undefined ? null : { id: ch!, index: i });
  }
  return out;
}

/** 「只看本章」:all = 全部;loose = 未分章;其余为章节 id */
export type ChapterFilter = string;

/** 不在筛选里的节点(淡化);开始节点只在「全部」时不淡化 */
export function dimmedNodes(graph: Graph, assign: ReadonlyMap<string, NodeChapter>, filter: ChapterFilter): Set<string> {
  const out = new Set<string>();
  if (filter === "all") return out;
  for (const n of graph.nodes) {
    if (n.kind === "start") {
      out.add(n.id);
      continue;
    }
    const ch = assign.get(n.id) ?? null;
    const keep = filter === "loose" ? ch === null : ch?.id === filter;
    if (!keep) out.add(n.id);
  }
  return out;
}

export interface ChapterChip {
  id: ChapterFilter;
  label: string;
  color: string;
  count: number;
}

/** 筛选标签:全部、各章(本线的幕数)、未分章(本线有才出现) */
export function chapterChips(chapters: readonly Chapter[], assign: ReadonlyMap<string, NodeChapter>, nameOf = chapterLabel): ChapterChip[] {
  const counts = new Map<string, number>();
  let loose = 0;
  for (const ch of assign.values()) {
    if (ch === null) loose += 1;
    else counts.set(ch.id, (counts.get(ch.id) ?? 0) + 1);
  }
  return [
    { id: "all", label: "全部", color: "var(--ink-faint)", count: assign.size },
    ...chapters.map((c, i) => ({ id: c.id, label: nameOf(i, c.title), color: chapterColor(i), count: counts.get(c.id) ?? 0 })),
    ...(loose > 0 ? [{ id: "loose", label: `未分章 ${loose}`, color: LOOSE_COLOR, count: loose }] : []),
  ];
}

export interface ChapterBand {
  id: string;
  index: number;
  label: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 章节色带:本章在本线的节点外接框加留白(画布坐标);本线没有节点的章不画 */
export function chapterBands(
  nodes: ReadonlyArray<{ id: string; position: { x: number; y: number } }>,
  assign: ReadonlyMap<string, NodeChapter>,
  chapters: readonly Chapter[],
  box: { w: number; h: number },
  pad = { x: 20, top: 44, bottom: 24 },
  nameOf = chapterLabel,
): ChapterBand[] {
  const boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number; index: number }>();
  for (const n of nodes) {
    const ch = assign.get(n.id);
    if (!ch) continue;
    const b = boxes.get(ch.id);
    const x1 = n.position.x + box.w;
    const y1 = n.position.y + box.h;
    if (!b) boxes.set(ch.id, { x0: n.position.x, y0: n.position.y, x1, y1, index: ch.index });
    else {
      b.x0 = Math.min(b.x0, n.position.x);
      b.y0 = Math.min(b.y0, n.position.y);
      b.x1 = Math.max(b.x1, x1);
      b.y1 = Math.max(b.y1, y1);
    }
  }
  return [...boxes.entries()]
    .sort((a, b) => a[1].index - b[1].index)
    .map(([id, b]) => ({
      id,
      index: b.index,
      label: nameOf(b.index, chapters[b.index]?.title ?? id),
      color: chapterColor(b.index),
      x: b.x0 - pad.x,
      y: b.y0 - pad.top,
      w: b.x1 - b.x0 + pad.x * 2,
      h: b.y1 - b.y0 + pad.top + pad.bottom,
    }));
}

/**
 * 「只看本章」点选后要定位的范围(画布坐标):本章(或未分章)节点的外接框,留白与章节色带一致,
 * 色带上沿的章名也在框里。全部、或本线没有这一章的节点时返回 null。
 */
export function chapterFocusBox(
  nodes: ReadonlyArray<{ id: string; position: { x: number; y: number } }>,
  assign: ReadonlyMap<string, NodeChapter>,
  filter: ChapterFilter,
  box: { w: number; h: number },
  pad = { x: 20, top: 44, bottom: 24 },
): { x: number; y: number; w: number; h: number } | null {
  if (filter === "all") return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const n of nodes) {
    if (!assign.has(n.id)) continue;
    const ch = assign.get(n.id) ?? null;
    if (filter === "loose" ? ch !== null : ch?.id !== filter) continue;
    x0 = Math.min(x0, n.position.x);
    y0 = Math.min(y0, n.position.y);
    x1 = Math.max(x1, n.position.x + box.w);
    y1 = Math.max(y1, n.position.y + box.h);
  }
  if (x0 === Infinity) return null;
  return { x: x0 - pad.x, y: y0 - pad.top, w: x1 - x0 + pad.x * 2, h: y1 - y0 + pad.top + pad.bottom };
}

/** 往前跨章(倒叙)的连线:目标所在章比出发所在章靠前;两端有一端没分章的不算 */
export function isBackward(assign: ReadonlyMap<string, NodeChapter>, from: string, to: string): boolean {
  const a = assign.get(from);
  const b = assign.get(to);
  return !!a && !!b && b.index < a.index;
}

export interface ListSection {
  /** 章节 id;loose = 未分章;all = 作品没有章节 */
  id: string;
  title: string;
  color: string | null;
  rows: SceneNode[];
  /** 从开始走不到的幕(排在本章最后) */
  loose: ReadonlySet<string>;
}

/** 列表视图:一章一节,幕按故事的先后排。没有幕的章只在单独看它时出现 */
export function listSections(
  order: { reached: SceneNode[]; loose: SceneNode[] },
  chapters: readonly Chapter[],
  assign: ReadonlyMap<string, NodeChapter>,
  filter: ChapterFilter,
  nameOf = chapterLabel,
): ListSection[] {
  const all = [...order.reached, ...order.loose];
  const loose = new Set(order.loose.map((n) => n.id));
  if (chapters.length === 0) return [{ id: "all", title: "全部分镜", color: null, rows: all, loose }];
  const sections: ListSection[] = [
    ...chapters.map((c, i) => ({ id: c.id, title: nameOf(i, c.title), color: chapterColor(i), rows: all.filter((n) => assign.get(n.id)?.id === c.id), loose })),
    { id: "loose", title: "未分章", color: LOOSE_COLOR, rows: all.filter((n) => !assign.get(n.id)), loose },
  ];
  return filter === "all" ? sections.filter((s) => s.rows.length > 0) : sections.filter((s) => s.id === filter);
}

/** 本线还没分章的节点(章节面板的提示与「在画布上定位」);没有章节时为空 */
export function looseNodes(chapters: readonly Chapter[], assign: ReadonlyMap<string, NodeChapter>): string[] {
  if (chapters.length === 0) return [];
  return [...assign.entries()].filter(([, ch]) => ch === null).map(([id]) => id);
}

/** 章节面板一行的统计:全作品归这一章的幕数、评语条数、配音齐了几条(台词改过的不算) */
export function chapterSummary(chapter: Chapter, shots: ReadonlyArray<{ chapter?: string }>): string {
  const scenes = shots.filter((s) => s.chapter === chapter.id).length;
  const quotes = chapter.recap?.quotes ?? [];
  if (!chapter.recap) return `${scenes} 幕 · 还没写结算`;
  const voiced = quotes.filter((q) => q.voice && q.voice.text === q.text).length;
  return `${scenes} 幕 · 结算 ${quotes.length} 条评语，配音 ${voiced}/${quotes.length}`;
}

/** 卷首图与画卷背景的一句话状态(ADR-064 E7,章节面板的按钮旁) */
export function chapterArtSummary(chapter: Pick<Chapter, "cover" | "backdrop">): string {
  const cover = chapter.cover ? "卷首图已设" : "卷首图用第一幕首帧";
  const backdrop = !chapter.backdrop ? "背景跟剧情线" : chapter.backdrop.portrait ? "背景横竖两版" : "背景只有横版";
  return `${cover} · ${backdrop}`;
}

/** 「取某一幕的首帧」的候选:归这一章、已有首帧的分镜,按分镜表顺序 */
export function coverFrames<S extends { id: string; title?: string | null; chapter?: string; thumbUrl?: string | null; thumbAsset?: string }>(
  chapterId: string,
  shots: readonly S[],
): Array<S & { thumbUrl: string; thumbAsset: string }> {
  return shots.filter((s): s is S & { thumbUrl: string; thumbAsset: string } => s.chapter === chapterId && !!s.thumbUrl && !!s.thumbAsset);
}

/** 新章节 id:ch_ + 6 位,满足 EntityId,与已有的不重复 */
export function newChapterId(taken: ReadonlySet<string>, random: () => number = Math.random): string {
  for (;;) {
    const id = `ch_${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!taken.has(id)) return id;
  }
}

/** 把第 from 项移到第 to 项(拖动排序与上移、下移共用) */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * 发布前检查(ADR-064 D6,与服务端 chapterCoverageIssues 同一规则):这条线从开始走得到(沿连线、选项跳转与章节路线)、
 * 却没分章的节点。shots 是分支图接口给的全作品分镜表,choiceLines 是选项跳转,hops 是章节路线带来的下一幕(分镜 id)。
 */
export function unassignedReachable(
  graph: Graph,
  shots: ReadonlyArray<{ id: string; title?: string | null; chapter?: string }>,
  choiceLines: ReadonlyArray<{ fromShot: string; toShot: string }>,
  chapters: readonly Chapter[],
  hops: ReadonlyMap<string, string[]> = new Map(),
): Array<{ nodeId: string; shotId: string; title: string }> {
  if (chapters.length === 0) return [];
  const valid = new Set(chapters.map((c) => c.id));
  const byId = new Map(shots.map((s) => [s.id, s]));
  const gotos = new Map<string, string[]>();
  for (const c of choiceLines) gotos.set(c.fromShot, [...(gotos.get(c.fromShot) ?? []), c.toShot]);
  const reach = reachableShots(graph, (id) => [...(gotos.get(id) ?? []), ...(hops.get(id) ?? [])]);
  const out: Array<{ nodeId: string; shotId: string; title: string }> = [];
  for (const n of graph.nodes) {
    if (n.kind === "start" || !reach.has(n.shot)) continue;
    const shot = byId.get(n.shot);
    if (shot?.chapter && valid.has(shot.chapter)) continue;
    out.push({ nodeId: n.id, shotId: n.shot, title: shot?.title || n.shot });
  }
  return out;
}

const OP_TEXT: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

/** 设定集 id → 名字;查不到返回 undefined(按 id 显示) */
export type EntityName = (id: string) => string | undefined;

/** 变量的显示名:实体变量写设定集名字(康阿罗.trust),查不到名字时按 id */
export const varLabel = (entity: string | undefined, key: string, entityName?: EntityName): string =>
  displayVar(entity ? (entityName?.(entity) ?? entity) : undefined, key);

/** 「去过某章」的条件里能选的章 */
export type ChapterNames = ReadonlyArray<{ id: string; title: string }>;

/** 「去过某章」的读法(ADR-097):去过「锡兰采珠场」 */
export function visitedText(id: string, chapters: ChapterNames | undefined, been = true): string {
  return `${been ? "" : "没"}去过「${chapters?.find((c) => c.id === id)?.title ?? id}」`;
}

/** 条件的读法(结算评语、AI 草稿预览、组合守卫):trust ≥ 1、苏小小.met = true、去过「锡兰采珠场」;组合写成「且」「或」「非」 */
export function conditionText(cond: Condition, entityName?: EntityName, chapters?: ChapterNames): string {
  const sub = (c: Condition) => conditionText(c, entityName, chapters);
  if (cond.all) return cond.all.map((c) => (c.any ? `（${sub(c)}）` : sub(c))).join(" 且 ");
  if (cond.any) return cond.any.map((c) => (c.all ? `（${sub(c)}）` : sub(c))).join(" 或 ");
  if (cond.not) return `非（${sub(cond.not)}）`;
  if (cond.visited) return visitedText(cond.visited, chapters, cond.value !== false);
  return `${varLabel(cond.entity, cond.var ?? "?", entityName)} ${OP_TEXT[cond.op ?? "eq"] ?? cond.op} ${String(cond.value)}`;
}

/** 变量效果的读法:顾晚秋.trust +2、met = true */
export function effectText(e: VarEffect, entityName?: EntityName): string {
  const name = varLabel(e.entity, e.key, entityName);
  return e.op === "add" ? `${name} ${Number(e.value) < 0 ? "" : "+"}${e.value}` : `${name} = ${String(e.value)}`;
}

/** 一条评语的配音状态:有配音且台词没改过 = done;台词改过 = stale(播放器不播,ADR-058) */
export function quoteVoiceStatus(quote: RecapQuote): "done" | "stale" | "none" {
  return quote.voice ? (quote.voice.text === quote.text ? "done" : "stale") : "none";
}

/**
 * 只有带条件评语的说话人(ADR-064 D8:每位说话人最多显示一条,带条件且成立的优先,其次是不带条件的那条):
 * 条件都不成立时这位人物不出场,编辑器提醒补一条不带条件的兜底。按第一次出现的顺序。
 */
export function speakersWithoutFallback(recap: ChapterRecap): string[] {
  const bySpeaker = new Map<string, boolean>();
  for (const q of recap.quotes) bySpeaker.set(q.speaker, (bySpeaker.get(q.speaker) ?? false) || !q.condition);
  return [...bySpeaker.entries()].filter(([, fallback]) => !fallback).map(([speaker]) => speaker);
}
