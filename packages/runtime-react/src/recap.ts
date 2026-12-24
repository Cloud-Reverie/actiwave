/**
 * 章节结算页的数据（ADR-064 D8、E5）：评语的说话人、本章探索、新收入图鉴。纯函数，播放器与测试共用。
 * - 本章探索：这条剧情线从开始走得到的、归这一章的幕（不含结局）里走过几幕；走过的幕里还有几个选项没选过。
 * - 新收入图鉴：已收录的条目里，最早在这一章的拍里收录的（按章序算，不看时间：倒叙、重玩都稳定）。
 */
import {
  beatCodexRefs,
  codexEnabled,
  codexMatcher,
  playGraph,
  shotChapterIndex,
  type EchoView,
  type PlayBundle,
  type PlayEntity,
  type PlayProgress,
  type PlayStoryline,
  type RecapCommand,
} from "@actiwave/runtime-core";
import { reachableShots } from "@actiwave/story-map";
import { choiceEdgesOf } from "./story";
import type { PlayerStrings } from "./strings";

/** 评语 → 头像、名字、台词、配音（同回响）；说话人不在发布包里的跳过 */
export function recapQuoteViews(bundle: PlayBundle, quotes: RecapCommand["quotes"]): EchoView[] {
  return quotes.flatMap((q) => {
    const entity = bundle.codex.find((c) => c.id === q.speaker);
    if (!entity || !q.text.trim()) return [];
    const portraitUrl = entity.portraitUrl ?? entity.fullFrontUrl;
    return [{ speaker: entity.id, name: entity.name, ...(portraitUrl ? { portraitUrl } : {}), text: q.text, ...(q.voice ? { voice: q.voice } : {}) }];
  });
}

export interface ChapterExploration {
  visited: number;
  total: number;
  /** 走过的幕里还没选过的选项数 */
  untried: number;
}

/** 本章探索；这条线上没有归这一章的幕时为 null（不显示） */
export function chapterExploration(bundle: PlayBundle, progress: Pick<PlayProgress, "visitedShots" | "choices">, storylineId: string | undefined, chapterId: string): ChapterExploration | null {
  const line = bundle.storylines.find((l) => l.id === storylineId);
  if (!line) return null;
  const graph = playGraph(bundle, line);
  const reach = reachableShots(graph, choiceEdgesOf(bundle, graph).edges);
  const endings = new Set(line.graph.nodes.flatMap((n) => (n.kind === "ending" ? [n.shot] : [])));
  const visited = new Set(progress.visitedShots);
  const chosen = new Set(progress.choices);
  let total = 0;
  let seen = 0;
  let untried = 0;
  for (const id of reach) {
    const shot = bundle.shots[id];
    if (!shot || shot.chapter !== chapterId || endings.has(id)) continue;
    total++;
    if (!visited.has(id)) continue;
    seen++;
    for (const card of shot.choices) for (const o of card.options) if (!chosen.has(`${id}:${o.id}`)) untried++;
  }
  return total ? { visited: seen, total, untried } : null;
}

/**
 * 新收入图鉴：已收录（看过的拍里在场或被提到）的条目中，最早一次收录所在章就是这一章的；按设定集顺序。
 * 「最早」按章序；章节由玩家自己选先后的线（ADR-097）没有固定章序，byPlay 时按看到的先后（seenBeats 就是按先后记的）
 */
export function chapterNewCodex(bundle: PlayBundle, progress: Pick<PlayProgress, "seenBeats">, chapterIndex: number, byPlay = false): PlayEntity[] {
  if (chapterIndex < 0 || !codexEnabled(bundle)) return [];
  const visible = new Set(bundle.codex.filter((e) => e.player?.visible).map((e) => e.id));
  const match = codexMatcher(bundle.codex);
  const first = new Map<string, number>();
  for (const key of progress.seenBeats) {
    const cut = key.lastIndexOf("#");
    const shotId = key.slice(0, cut);
    const at = shotChapterIndex(bundle, shotId);
    if (at < 0) continue;
    const refs = beatCodexRefs(bundle, shotId, Number(key.slice(cut + 1)), match);
    for (const id of [...refs.present, ...refs.mentioned]) {
      if (!visible.has(id)) continue;
      const cur = first.get(id);
      if (cur === undefined || (!byPlay && at < cur)) first.set(id, at);
    }
  }
  return bundle.codex.filter((e) => first.get(e.id) === chapterIndex);
}

const ZH_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
/** 中文章序：1 → 一，10 → 十，21 → 二十一（最多 30 章） */
export function zhNumber(n: number): string {
  if (n <= 10) return n === 10 ? "十" : ZH_DIGITS[n]!;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens === 1 ? "" : ZH_DIGITS[tens]}十${ones ? ZH_DIGITS[ones] : ""}`;
}

/** 「第一章」「Chapter 1」 */
export function chapterNo(t: PlayerStrings, index: number): string {
  return t.chapterNo.replace("{n}", t.lang === "zh" ? zhNumber(index + 1) : String(index + 1));
}

/** 这条线的章节编不编号：有章节路线时先后由玩家定，「第几章」对不上，只写章名（ADR-097） */
export const lineNumbered = (line: Pick<PlayStoryline, "route"> | undefined): boolean => !line?.route;

/** 顶栏与结算页标题：「第一章　灯市」「Chapter 1 · Lantern Market」；不编号时只有章名 */
export function chapterHeading(t: PlayerStrings, index: number, title: string, numbered = true): string {
  return !numbered ? title : `${chapterNo(t, index)}${t.lang === "zh" ? "　" : " · "}${title}`;
}

/** 当前分镜所在章（顶栏章名）；作品没有章节、分镜没分章时为 null */
export function currentChapter(bundle: PlayBundle, shotId: string | undefined): { index: number; title: string } | null {
  if (!shotId) return null;
  const index = shotChapterIndex(bundle, shotId);
  return index >= 0 ? { index, title: bundle.chapters![index]!.title } : null;
}
