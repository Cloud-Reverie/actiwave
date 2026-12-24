/**
 * 走过的路线(ADR-095):有章节路线的剧情线,每一局按什么先后去了哪几章,每次停在选路页时是什么样子。
 * 回廊的路线图照它画,「从这次选路重来」回到当时的选路页另开一局,原来那一局停在哪也留着、可以接着玩。
 * 纯函数;存在游玩进度里(progress.voyages),最近的在前,最多留 MAX_VOYAGES 局。
 */
import { varKeyOf } from "@actiwave/dsl";
import { deserialize, serialize, visitedChapters, type EngineState, type PlayBundle, type StepResult } from "./engine";

export interface Voyage {
  /** 这一局的编号(EngineState.run) */
  run: string;
  /** 剧情线 */
  line: string;
  /** 最近一次走动的时间(ISO) */
  at: string;
  /** 去过的章,按先后 */
  chapters: string[];
  /** 走完一章、停在选路页时的状态,按刚走完的那一章记。没得选、直接进下一章的不记 */
  leaves: Record<string, EngineState>;
  /** 到达的结局 */
  ending?: string;
  /** 换去玩另一局时,这一局停在哪;玩着的、走到结局的没有 */
  parked?: EngineState;
}

export const MAX_VOYAGES = 8;

const newestFirst = (list: Voyage[]) => [...list].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_VOYAGES);

/** 这条线有章节路线才记 */
const routed = (state: EngineState, bundle: PlayBundle) => !!state.run && !!bundle.storylines.find((l) => l.id === state.storylineId)?.route;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 一次状态推进后的路线记录;没有变化时返回原来的列表(调用方据此跳过写存储) */
export function recordVoyage(voyages: Voyage[] | undefined, before: EngineState | null, after: EngineState, bundle: PlayBundle, now: () => string): Voyage[] | undefined {
  if (!routed(after, bundle)) return voyages;
  const chapters = visitedChapters(after, bundle);
  const last = chapters.at(-1);
  if (!last) return voyages;
  const cur = voyages?.find((v) => v.run === after.run);
  const leaving = after.phase === "route" && before?.phase !== "route";
  const ending = after.phase === "ended" ? after.endingShot : undefined;
  if (cur && !leaving && !cur.parked && sameList(cur.chapters, chapters) && (!ending || cur.ending === ending)) return voyages;
  const { parked: _parked, ...kept }: Voyage = cur ?? { run: after.run!, line: after.storylineId!, at: "", chapters, leaves: {} };
  const next: Voyage = {
    ...kept,
    at: now(),
    chapters,
    ...(leaving ? { leaves: { ...kept.leaves, [last]: after } } : {}),
    ...(ending ? { ending } : {}),
  };
  return newestFirst([next, ...(voyages ?? []).filter((v) => v !== cur)]);
}

/** 离开这一局之前记下它停在哪(还没走到结局的才记),以后可以接着玩 */
export function parkVoyage(voyages: Voyage[] | undefined, state: EngineState | null): Voyage[] | undefined {
  if (!state?.run || state.phase === "ended" || state.phase === "select_storyline" || state.endingShot) return voyages;
  if (!voyages?.some((v) => v.run === state.run)) return voyages;
  return voyages.map((v) => (v.run === state.run ? { ...v, parked: state } : v));
}

/**
 * 从一个早先的状态另开一局:新的一局带着到那时为止的路线,原来那一局不动。
 * 这条线没有章节路线时状态原样返回,不分局。
 */
export function forkVoyage(voyages: Voyage[] | undefined, from: EngineState, run: string, bundle: PlayBundle, now: () => string = () => new Date().toISOString()): { voyages: Voyage[] | undefined; state: EngineState } {
  const state = { ...from, run };
  if (!routed(state, bundle)) return { voyages, state: from };
  const chapters = visitedChapters(state, bundle);
  const source = voyages?.find((v) => v.run === from.run);
  const past = new Set(from.phase === "route" ? chapters : chapters.slice(0, -1));
  const leaves = Object.fromEntries(Object.entries(source?.leaves ?? {}).flatMap(([c, s]) => (past.has(c) ? [[c, { ...s, run }]] : [])));
  return { voyages: newestFirst([{ run, line: state.storylineId!, at: now(), chapters, leaves }, ...(voyages ?? [])]), state };
}

/** 变量按当前声明补齐初值、去掉已删除的;类型改了的不可信,返回 null */
export function reviveVars(vars: EngineState["vars"], bundle: PlayBundle): EngineState["vars"] | null {
  const out: EngineState["vars"] = {};
  for (const decl of bundle.variables) {
    const key = varKeyOf(decl.entity, decl.key);
    const value = vars[key];
    if (value === undefined) out[key] = decl.initial;
    else if (typeof value !== typeof decl.initial) return null;
    else out[key] = value;
  }
  return out;
}

function revive(state: EngineState | undefined, bundle: PlayBundle): StepResult | null {
  const vars = state && reviveVars(state.vars, bundle);
  return vars ? deserialize(serialize({ ...state, vars }), bundle) : null;
}

/** 这一局里选去这一章的那次选路:回到当时的选路页。那次没得选、内容改到回不去了时为 null */
export function choiceBefore(voyage: Voyage, chapter: string, bundle: PlayBundle): StepResult | null {
  const from = voyage.chapters[voyage.chapters.indexOf(chapter) - 1];
  const step = from ? revive(voyage.leaves[from], bundle) : null;
  return step?.state.phase === "route" ? step : null;
}

/** 接着玩一局:回到它停下的地方;没有停下的地方、内容改到回不去了时为 null */
export const resumeVoyage = (voyage: Voyage, bundle: PlayBundle): StepResult | null => revive(voyage.parked, bundle);

const isState = (v: unknown): v is EngineState => !!v && typeof v === "object" && (v as EngineState).schemaVersion === 1 && typeof (v as EngineState).vars === "object" && typeof (v as EngineState).phase === "string";

/** 读存储:不成形的丢掉 */
export function normalizeVoyages(input: unknown): Voyage[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out = input.flatMap((raw): Voyage[] => {
    const v = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Voyage, unknown>>;
    if (typeof v.run !== "string" || typeof v.line !== "string" || typeof v.at !== "string" || !Array.isArray(v.chapters)) return [];
    return [{
      run: v.run,
      line: v.line,
      at: v.at,
      chapters: v.chapters.filter((c): c is string => typeof c === "string"),
      leaves: Object.fromEntries(Object.entries(v.leaves && typeof v.leaves === "object" ? v.leaves : {}).filter(([, s]) => isState(s))),
      ...(typeof v.ending === "string" ? { ending: v.ending } : {}),
      ...(isState(v.parked) ? { parked: v.parked } : {}),
    }];
  });
  return out.length ? newestFirst(out) : undefined;
}

/** 合并本机与云端:同一局取较晚的那份 */
export function mergeVoyages(a: Voyage[] | undefined, b: Voyage[] | undefined): Voyage[] | undefined {
  if (!a || !b) return a ?? b;
  const byRun = new Map(b.map((v) => [v.run, v]));
  for (const v of a) if (!(byRun.get(v.run)?.at! > v.at)) byRun.set(v.run, v);
  return newestFirst([...byRun.values()]);
}
