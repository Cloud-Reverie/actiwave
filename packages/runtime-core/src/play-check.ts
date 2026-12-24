/**
 * 路径表算完之后才知道的问题(ADR-097):章节路线上永远打不开的章、走完一章却哪儿都去不了。
 * 只看怎么接的问题(没有开头、绕成圈)不用算路径,在 dsl 的 routeProblems。
 */
import { deadEnds, routeNeighbors, routeProblems, routeUpstream, varKeyOf, walkCondition, type Condition, type PlayProblem, type VarEffect, type VarValue } from "@actiwave/dsl";
import type { PlayBundle, PlayStoryline } from "./engine";
import type { PathReport, VarSpan } from "./paths";

const quote = (s: string) => `「${s}」`;

/** 变量给创作者看的名字:说明的短形式(去掉括号里的补充);没写说明或写得太长时用变量名(实体变量带上名字) */
export function variableTitle(v: { entity?: string; key: string; description?: string }, entityName: (id: string) => string | undefined): string {
  const short = v.description?.replace(/[(（][^)）]*[)）]/g, "").trim();
  if (short && short.length <= 12) return short;
  return v.entity ? `${entityName(v.entity) ?? v.entity}.${v.key}` : v.key;
}

/** 一个变量的取值范围:「0」「0 到 3」「是」 */
export function spanText(span: VarSpan | undefined): string {
  const one = (v: VarValue) => (typeof v === "boolean" ? (v ? "是" : "否") : String(v));
  if (!span) return "—";
  if (span.min !== undefined) return span.min === span.max ? String(span.min) : `${span.min} 到 ${span.max}`;
  return span.values.map(one).join("、") || "—";
}

/**
 * 一个变量在玩家那里可能是什么,写成半句话:「信任可能是 0 到 3」「救过采珠人」「没有救过采珠人」;
 * brief 只写名字和值:「信任 0 到 3」。是和否都有的说不出什么,为 null
 */
export function spanPhrase(name: string, span: VarSpan, brief = false): string | null {
  if (span.values.some((v) => typeof v === "boolean")) return span.values.length > 1 ? null : span.values[0] ? name : `没有${name}`;
  if (brief) return `${name} ${spanText(span)}`;
  const one = span.min !== undefined ? span.min === span.max : span.values.length === 1;
  return `${name}${one ? "只能是" : "可能是"} ${spanText(span)}`;
}

/** 只比一个数的条件 */
function numberNeed(cond: Condition | undefined): { key: string; op: "gte" | "gt" | "lte" | "lt"; value: number } | null {
  if (!cond) return null;
  const only = cond.all?.length === 1 ? cond.all[0]! : cond.any?.length === 1 ? cond.any[0]! : cond;
  if (only.var === undefined || typeof only.value !== "number") return null;
  return only.op === "gte" || only.op === "gt" || only.op === "lte" || only.op === "lt" ? { key: varKeyOf(only.entity, only.var), op: only.op, value: only.value } : null;
}

const SYMBOL = { gte: "≥", gt: ">", lte: "≤", lt: "<" } as const;

/** 不用算路径就看得出来的、还没接完的地方:断头、没接好的选项、章节路线怎么接的问题。试玩与发布前检查用 */
export function bundleProblems(bundle: PlayBundle): { loose: PlayProblem[]; route: PlayProblem[] } {
  // 发布包里只有打开了的路线
  const storylines = bundle.storylines.map(({ route, ...line }) => ({ ...line, ...(route ? { route: { ...route, on: true } } : {}) }));
  const input = { storylines, shots: Object.values(bundle.shots), ...(bundle.chapters ? { chapters: bundle.chapters } : {}) };
  return { loose: deadEnds(input), route: routeProblems(input) };
}

export function routePlayProblems(bundle: PlayBundle, report: PathReport): PlayProblem[] {
  // 没算完时说不准,不拦
  if (report.truncated) return [];
  const names = new Map(bundle.codex.map((e) => [e.id, e.name]));
  const varName = new Map(bundle.variables.map((v) => [varKeyOf(v.entity, v.key), variableTitle(v, (id) => names.get(id))]));
  const titleOf = (id: string) => quote(bundle.chapters?.find((c) => c.id === id)?.title ?? "这一章");
  const spans = (vars: Record<string, VarSpan>) => Object.entries(vars).flatMap(([k, s]) => spanPhrase(varName.get(k) ?? k, s, true) ?? []).join("、");
  const out: PlayProblem[] = [];
  for (const line of bundle.storylines) {
    if (!line.route) continue;
    const to = (chapter?: string): PlayProblem["target"] => ({ kind: "route", storyline: line.id, ...(chapter ? { chapter } : {}) });
    const covers = new Map(report.stops.filter((s) => s.storylineId === line.id).map((s) => [s.chapter, s]));
    const { before } = routeNeighbors(line.route);
    for (const stop of line.route.stops) {
      const cover = covers.get(stop.chapter);
      if (!cover || !stop.entry || cover.entered > 0) continue;
      if (cover.ready > 0) {
        const need = numberNeed(stop.condition);
        const span = need ? cover.vars[need.key] : undefined;
        const most = need?.op === "gte" || need?.op === "gt";
        const reach = most ? span?.max : span?.min;
        out.push({
          title: `${titleOf(stop.chapter)}永远打不开`,
          detail:
            need && reach !== undefined
              ? `要${varName.get(need.key) ?? need.key} ${SYMBOL[need.op]} ${need.value}，玩家走到这里${most ? "最多只能拿到" : "最少也有"} ${reach}。`
              : "每条路上的选项都算过了，它的开启条件一次也没成立。",
          action: "去改条件",
          target: to(stop.chapter),
        });
      } else if (before.get(stop.chapter)!.some((c) => arrived(c, line, covers)))
        out.push({ title: `没有人走得到${titleOf(stop.chapter)}`, detail: "每种先后顺序都算过了，轮不到它：前面要走完的几处凑不齐。", action: "去看看", target: to(stop.chapter) });
    }
    const order = line.route.stops.map((s) => s.chapter);
    for (const stall of [...report.stalls].sort((a, b) => order.indexOf(a.chapter ?? "") - order.indexOf(b.chapter ?? ""))) {
      if (stall.storylineId !== line.id || !stall.chapter) continue;
      const after = line.route.links.some((l) => l.from === stall.chapter);
      // 没有接下一章的,dsl 的 routeProblems 已经说过
      if (!after) continue;
      const at = titleOf(stall.chapter);
      out.push(
        stall.locked.length
          ? {
              title: `走完${at}可能一章都打不开`,
              detail: `${stall.locked.map(titleOf).join("")}${stall.locked.length > 1 ? "都" : ""}有条件，${spans(stall.vars) || "有些"}${/\d$/.test(spans(stall.vars)) ? " " : ""}的玩家哪儿都去不了。至少留一处不带条件。`,
              action: "去放开一处",
              target: to(stall.locked[0]),
            }
          : { title: `走完${at}可能没有地方可去`, detail: "剩下的几处要么已经错过，要么还要先走完别的章。", action: "去看看", target: to(stall.chapter) },
      );
    }
  }
  const seen = new Set<string>();
  return out.filter((p) => !seen.has(p.title) && seen.add(p.title));
}

/** 发布不拦、但值得说一声的:玩家先去哪一章,数值会不一样 */
export interface OrderNote extends PlayProblem {
  storyline: string;
  /** 把数设死的那一章 */
  chapter: string;
}

/**
 * 先后能由玩家挑的两章,一章把一个数「设为」多少,另一章也改这个数:先去另一章的话,那边改的会被盖掉。
 * 只看条件会读到的数;谁在前谁在后已经由连线定死的(一章排在另一章前面)不算。
 */
export function routeOrderNotes(bundle: PlayBundle): OrderNote[] {
  const names = new Map(bundle.codex.map((e) => [e.id, e.name]));
  const numbers = new Map(bundle.variables.flatMap((v) => (v.type === "number" ? [[varKeyOf(v.entity, v.key), variableTitle(v, (id) => names.get(id))] as const] : [])));
  const read = new Set<string>();
  const look = (cond: Condition | undefined) => cond && walkCondition(cond, "", (leaf) => leaf.var && read.add(varKeyOf(leaf.entity, leaf.var)));
  for (const line of bundle.storylines) {
    for (const e of line.graph.edges) look(e.guard);
    for (const s of line.route?.stops ?? []) look(s.condition);
  }
  for (const shot of Object.values(bundle.shots)) for (const o of shot.choices.flatMap((c) => c.options)) look(o.condition);

  const titleOf = (id: string) => quote(bundle.chapters?.find((c) => c.id === id)?.title ?? "这一章");
  const out: OrderNote[] = [];
  for (const line of bundle.storylines) {
    if (!line.route) continue;
    /** 变量 → 各章怎么改它 */
    const writes = new Map<string, Map<string, Array<{ effect: VarEffect; shot: string; card?: string }>>>();
    for (const n of line.graph.nodes) {
      const shot = n.kind === "start" ? undefined : bundle.shots[n.shot];
      if (!shot?.chapter) continue;
      const mine = [...shot.effects.map((effect) => ({ effect, shot: shot.id })), ...shot.choices.flatMap((c) => c.options.flatMap((o) => o.effects.map((effect) => ({ effect, shot: shot.id, card: c.id }))))];
      for (const w of mine) {
        const key = varKeyOf(w.effect.entity, w.effect.key);
        if (!numbers.has(key) || !read.has(key)) continue;
        const by = writes.get(key) ?? new Map();
        by.set(shot.chapter, [...(by.get(shot.chapter) ?? []), w]);
        writes.set(key, by);
      }
    }
    const stops = line.route.stops.map((s) => s.chapter);
    const upstream = new Map(stops.map((c) => [c, routeUpstream(line.route!, c)]));
    const free = (a: string, b: string) => a !== b && !upstream.get(a)!.has(b) && !upstream.get(b)!.has(a);
    for (const [key, by] of writes)
      for (const chapter of stops) {
        const fixed = by.get(chapter)?.find((w) => w.effect.op === "set");
        const others = fixed ? stops.filter((c) => by.has(c) && free(chapter, c)) : [];
        if (!fixed || others.length === 0) continue;
        const name = numbers.get(key)!;
        out.push({
          storyline: line.id,
          chapter,
          title: `${titleOf(chapter)}把${quote(name)}直接设为 ${String(fixed.effect.value)}`,
          detail: `玩家先去过${others.map(titleOf).join("")}的话，在那里攒的${quote(name)}会被盖掉。先后能自己挑的章里，用「增减」更稳。`,
          action: "去看看",
          target: { kind: "shot", shot: fixed.shot, storyline: line.id, ...(fixed.card ? { ref: `choice:${fixed.card}` } : {}) },
        });
      }
  }
  return out;
}

/** 有人去过,或者就是故事开始的那一章 */
const arrived = (chapter: string, line: PlayStoryline, covers: ReadonlyMap<string, { entered: number }>) =>
  (covers.get(chapter)?.entered ?? 0) > 0 || !line.route!.links.some((l) => l.to === chapter);

/** 章节路线一句话:「16 种先后顺序,都能走到结局」;没算完、没有打开路线时为 null */
export function routeSummary(report: PathReport, storylineId: string): { orders: number; more: boolean; allEnd: boolean } | null {
  const rows = report.rows.filter((r) => r.storylineId === storylineId && r.by === "chapter");
  if (report.truncated || rows.length === 0) return null;
  return { orders: rows.length, more: report.moreRows, allEnd: rows.every((r) => r.ends.every((e) => e.outcome === "ending")) };
}
