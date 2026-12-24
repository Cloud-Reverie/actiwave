/**
 * 路径表的一行怎么写(ADR-095):先后顺序、里面的具体选法、按去没去过某章筛选。纯函数,页面与测试共用。
 */
import type { PathReport, PathRow, PathSample } from "@actiwave/runtime-core";

/** 一行的步骤;null 是略过的一段(每种走法都一样的幕) */
export type RowStep = string | null;

/**
 * 按分镜排的走法动辄几十幕,只写各种走法不一样的那几幕,加上头尾;中间一样的收成「…」。
 * 按章排的、只有一种走法的、略不掉几幕的,原样写全。
 */
export function rowSteps(row: PathRow, rows: readonly PathRow[]): RowStep[] {
  if (row.by === "chapter") return row.steps;
  const peers = rows.filter((r) => r.storylineId === row.storylineId && r.by === "shot");
  if (peers.length < 2) return row.steps;
  const times = new Map<string, number>();
  for (const r of peers) for (const s of new Set(r.steps)) times.set(s, (times.get(s) ?? 0) + 1);
  const out: RowStep[] = [];
  row.steps.forEach((s, i) => {
    if (i === 0 || i === row.steps.length - 1 || times.get(s)! < peers.length) out.push(s);
    else if (out[out.length - 1] !== null) out.push(null);
  });
  return row.steps.length - out.length < 2 ? row.steps : out;
}

/** 问询选项(ADR-063 C5)标「问」:路径表按「不问 / 全部问一遍」两种走法列出 */
const choiceText = (c: PathSample["choices"][number]) => (c.revisit ? `问「${c.label}」` : c.label);

/** 一种选法读成一句:有路线的按章写「海底森林：陪他走到最后；沉船：念出船名」,没有路线的按先后写 */
export function sampleText(sample: PathSample, row: PathRow, chapterOf: (shot: string) => string | undefined): string {
  const picks = sample.choices.filter((c) => c.kind === "option");
  if (picks.length === 0) return "没有要选的";
  if (row.by === "shot") return picks.map(choiceText).join(" → ");
  const groups: Array<{ chapter: string | undefined; labels: string[] }> = [];
  for (const c of picks) {
    const chapter = c.shot ? chapterOf(c.shot) : undefined;
    const last = groups[groups.length - 1];
    if (last && last.chapter === chapter) last.labels.push(choiceText(c));
    else groups.push({ chapter, labels: [choiceText(c)] });
  }
  return groups.map((g) => (g.chapter ? `${g.chapter}：${g.labels.join("、")}` : g.labels.join("、"))).join("；");
}

export interface RowFilter {
  id: string;
  label: string;
  count: number;
  match: (row: PathRow) => boolean;
}

const lost = (row: PathRow) => row.ends.some((e) => e.outcome !== "ending");

/** 筛选:全部、去过和没去过带条件的章(最多两章)、没走到结局;分不出两拨的不给 */
export function rowFilters(report: PathReport, titleOf: (chapter: string) => string): RowFilter[] {
  const { rows } = report;
  const count = (match: RowFilter["match"]) => rows.filter(match).length;
  const out: RowFilter[] = [{ id: "all", label: "全部", count: rows.length, match: () => true }];
  for (const stop of report.stops.filter((s) => s.conditional).slice(0, 2)) {
    const went = (r: PathRow) => r.storylineId === stop.storylineId && r.steps.includes(stop.chapter);
    const skipped = (r: PathRow) => r.storylineId === stop.storylineId && !r.steps.includes(stop.chapter);
    if (count(went) === 0 || count(skipped) === 0) continue;
    out.push({ id: `went:${stop.chapter}`, label: `去过${titleOf(stop.chapter)}`, count: count(went), match: went });
    out.push({ id: `skipped:${stop.chapter}`, label: `没去${titleOf(stop.chapter)}`, count: count(skipped), match: skipped });
  }
  const bad = count(lost);
  if (bad > 0 && bad < rows.length) out.push({ id: "lost", label: "没走到结局", count: bad, match: lost });
  return out.length > 1 ? out : [];
}

/** 会变的变量才列出来:在任何一种走法里都是同一个值的,列一整列也看不出什么 */
export function changingVars(rows: readonly PathRow[], keys: readonly string[]): string[] {
  return keys.filter((k) => {
    const spans = rows.map((r) => JSON.stringify(r.vars[k] ?? null));
    return new Set(spans).size > 1 || rows.some((r) => (r.vars[k]?.values.length ?? 0) > 1 || (r.vars[k]?.min !== undefined && r.vars[k]!.min !== r.vars[k]!.max));
  });
}
