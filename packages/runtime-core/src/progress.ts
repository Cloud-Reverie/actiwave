/**
 * 游玩进度与回放点（ADR-053 T6，剧情回廊用）。纯函数，不改引擎语义。
 *
 * - 播放器在每次状态推进后调用 recordProgress(progress, before, event, after, bundle)。
 * - 进度跨发布版本保留：键里只有分镜 id 与图节点 id，已删除的分镜在回廊里自然不显示。
 * - 回放点 = 进入某幕时的引擎状态（已应用该幕 effects，停在第 0 拍）；
 *   checkpointFor 校验分镜、剧情线、变量仍然有效，失效返回 null（回廊隐藏「从这里重玩」）。
 *   回放点带着当时去过、结算过哪些章（ADR-097）：从这一幕重来，选路页照当时的样子接着走。
 * - 章节结算（ADR-064）：进入结算页时记下这一章挑中的评语，回廊章节列表回看。
 */
import { cleanChapters, cleanInquiry, recapCommand, type EngineEvent, type EngineState, type PlayBundle, type PlayStoryline } from "./engine";
import { mergeVoyages, normalizeVoyages, recordVoyage, reviveVars, type Voyage } from "./voyage";

export interface PlayProgress {
  version: 1;
  /** 进入过的分镜 id（含结局分镜） */
  visitedShots: string[];
  /** 走过的连线：图边 `${storyline}|${fromNode}->${toNode}`，选项跳转 `${storyline}|choice:${optionId}` */
  takenLinks: string[];
  /** 选过的选项 `${shotId}:${optionId}`（详情卡「你的选择」） */
  choices: string[];
  /** 达成的结局，按首次达成时间 */
  endings: { shot: string; at: string }[];
  /** 每幕最近一次进入时的状态 */
  checkpoints: Record<string, EngineState>;
  /** 看完过的拍 `${shotId}#${beatIndex}`：重玩时这些拍的视频可以点击跳过（整改计划阶段 4）；旧进度缺省为空 */
  seenBeats: string[];
  /** 上次打开剧情回廊的时间（ISO）：之后达成的结局在主菜单显示「新内容」角标（ADR-061）；旧进度缺省 */
  galleryOpenedAt?: string;
  /** 在图鉴里点开看过的条目（实体 id，ADR-063）：已收录但没看过的条目显示「新内容」角标；旧进度缺省 */
  codexViewed?: string[];
  /** 每章最近一次结算挑中的评语（按章节 id，ADR-064 D7；回廊章节列表回看）；旧进度没有 = 没结算过 */
  recaps?: Record<string, RecapRecord>;
  /** 有章节路线的剧情线走过的路线,一局一条,最近的在前(ADR-097);旧进度没有 */
  voyages?: Voyage[];
}

/** 一次章节结算的记录：挑中的评语（配音回看时按说话人与台词从发布包里找）与时间 */
export interface RecapRecord {
  /** index:评语在本章里的序号(ADR-074,换了语言回看时按它取当前语言的台词;旧记录没有,按台词找) */
  quotes: Array<{ speaker: string; text: string; index?: number }>;
  at: string;
}

/** 有没有回廊里还没看过的新结局 */
export function hasNewEndings(progress: PlayProgress): boolean {
  const opened = progress.galleryOpenedAt;
  return progress.endings.some((e) => !opened || e.at > opened);
}

/** 看过的拍的键 */
export const seenBeatKey = (shotId: string, beatIndex: number) => `${shotId}#${beatIndex}`;

export function emptyProgress(): PlayProgress {
  return { version: 1, visitedShots: [], takenLinks: [], choices: [], endings: [], checkpoints: {}, seenBeats: [] };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** 任何输入都得到合法进度（读本机存储、读云端） */
export function normalizeProgress(input: unknown): PlayProgress {
  const v = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const endings = Array.isArray(v.endings)
    ? v.endings.filter((e): e is { shot: string; at: string } => !!e && typeof e === "object" && typeof (e as { shot?: unknown }).shot === "string").map((e) => ({ shot: e.shot, at: typeof e.at === "string" ? e.at : new Date(0).toISOString() }))
    : [];
  const checkpoints: Record<string, EngineState> = {};
  if (v.checkpoints && typeof v.checkpoints === "object") {
    for (const [k, s] of Object.entries(v.checkpoints as Record<string, unknown>)) {
      if (s && typeof s === "object" && (s as EngineState).schemaVersion === 1 && (s as EngineState).position) checkpoints[k] = s as EngineState;
    }
  }
  const galleryOpenedAt = typeof v.galleryOpenedAt === "string" ? { galleryOpenedAt: v.galleryOpenedAt } : {};
  const codexViewed = Array.isArray(v.codexViewed) ? { codexViewed: strings(v.codexViewed) } : {};
  const recaps = normalizeRecaps(v.recaps);
  const voyages = normalizeVoyages(v.voyages);
  return {
    version: 1, visitedShots: strings(v.visitedShots), takenLinks: strings(v.takenLinks), choices: strings(v.choices), endings, checkpoints, seenBeats: strings(v.seenBeats),
    ...galleryOpenedAt, ...codexViewed, ...(recaps ? { recaps } : {}), ...(voyages ? { voyages } : {}),
  };
}

function normalizeRecaps(input: unknown): Record<string, RecapRecord> | null {
  if (!input || typeof input !== "object") return null;
  const out: Record<string, RecapRecord> = {};
  for (const [chapter, raw] of Object.entries(input as Record<string, unknown>)) {
    const r = (raw && typeof raw === "object" ? raw : {}) as { quotes?: unknown; at?: unknown };
    if (!Array.isArray(r.quotes) || typeof r.at !== "string") continue;
    const quotes = r.quotes.flatMap((q) => {
      const x = (q && typeof q === "object" ? q : {}) as { speaker?: unknown; text?: unknown; index?: unknown };
      if (typeof x.speaker !== "string" || typeof x.text !== "string") return [];
      return [{ speaker: x.speaker, text: x.text, ...(Number.isInteger(x.index) && (x.index as number) >= 0 ? { index: x.index as number } : {}) }];
    });
    out[chapter] = { quotes, at: r.at };
  }
  return Object.keys(out).length ? out : null;
}

/** 合并两份进度（本机与云端）：记录取并集，结局取较早时间，回放点以 primary 为准 */
export function mergeProgress(primary: PlayProgress, other: PlayProgress): PlayProgress {
  const voyages = mergeVoyages(primary.voyages, other.voyages);
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const endings = new Map<string, string>();
  for (const e of [...other.endings, ...primary.endings]) {
    const cur = endings.get(e.shot);
    if (!cur || e.at < cur) endings.set(e.shot, e.at);
  }
  return {
    version: 1,
    visitedShots: union(primary.visitedShots, other.visitedShots),
    takenLinks: union(primary.takenLinks, other.takenLinks),
    choices: union(primary.choices, other.choices),
    endings: [...endings].map(([shot, at]) => ({ shot, at })).sort((a, b) => a.at.localeCompare(b.at)),
    checkpoints: { ...other.checkpoints, ...primary.checkpoints },
    seenBeats: union(primary.seenBeats, other.seenBeats),
    ...latest(primary.galleryOpenedAt, other.galleryOpenedAt),
    ...(primary.codexViewed || other.codexViewed ? { codexViewed: union(primary.codexViewed ?? [], other.codexViewed ?? []) } : {}),
    ...mergeRecaps(primary.recaps, other.recaps),
    ...(voyages ? { voyages } : {}),
  };
}

/** 两边都结算过同一章时取较晚的那次 */
function mergeRecaps(a?: Record<string, RecapRecord>, b?: Record<string, RecapRecord>) {
  if (!a && !b) return {};
  const out: Record<string, RecapRecord> = { ...b };
  for (const [chapter, r] of Object.entries(a ?? {})) {
    const cur = out[chapter];
    if (!cur || r.at >= cur.at) out[chapter] = r;
  }
  return { recaps: out };
}

const latest = (a?: string, b?: string) => {
  const v = a && b ? (a > b ? a : b) : (a ?? b);
  return v ? { galleryOpenedAt: v } : {};
};

function nodeOfShot(line: PlayStoryline, shotId: string) {
  return line.graph.nodes.find((n) => (n.kind === "shot" || n.kind === "ending") && n.shot === shotId);
}

const add = (list: string[], item: string) => (list.includes(item) ? list : [...list, item]);

/**
 * 一次状态推进后的进度更新。没有变化时返回原对象（调用方可据此跳过写存储）。
 * 读档（LOAD）不计入：读档不是「走到」。
 */
export function recordProgress(
  progress: PlayProgress,
  before: EngineState | null,
  event: EngineEvent,
  after: EngineState,
  bundle: PlayBundle,
  now: () => string = () => new Date().toISOString(),
): PlayProgress {
  if (event.type === "LOAD") return progress;
  let next = progress;
  const edit = () => (next === progress ? (next = { ...progress, checkpoints: { ...progress.checkpoints } }) : next);
  const line = after.storylineId ? bundle.storylines.find((s) => s.id === after.storylineId) : undefined;

  // 选项
  // 引擎忽略的选择(锁定选项,ADR-057)原样返回状态,不算选过
  if (event.type === "SELECT_OPTION" && before?.position && after !== before) {
    const key = `${before.position.shot}:${event.optionId}`;
    if (!progress.choices.includes(key)) edit().choices = add(next.choices, key);
  }

  // 看完一拍：从这一拍往下推进（播放器只在视频播完、或这拍以前看过时放行推进）
  if (event.type === "ADVANCE" && before?.phase === "beat" && before.position && after !== before) {
    const key = seenBeatKey(before.position.shot, before.position.beatIndex);
    if (!progress.seenBeats.includes(key)) edit().seenBeats = add(next.seenBeats, key);
  }

  // 进入新的一幕：位置落在某镜第 0 拍，且不是同一拍的重复渲染
  const pos = after.position;
  const prev = before?.position ?? null;
  const option = event.type === "SELECT_OPTION" && prev
    ? bundle.shots[prev.shot]?.choices.flatMap((c) => c.options).find((o) => o.id === event.optionId)
    : undefined;
  // 问询分支播完回到卡上(phase=choices)不算进入新的一幕
  const entered = !!pos && pos.beatIndex === 0 && after.phase === "beat" &&
    (!prev || prev.shot !== pos.shot || prev.beatIndex > 0 || option?.goto === pos.shot);
  /** 走过的连线：选项跳转记选择线，其余记图边（从上一镜所在节点到目标节点） */
  const linkTo = (target: string): string | undefined => {
    if (!line) return undefined;
    if (option?.goto === target) return `${line.id}|choice:${option.id}`;
    const to = nodeOfShot(line, target);
    const fromNode = prev ? nodeOfShot(line, prev.shot) : line.graph.nodes.find((x) => x.kind === "start");
    return to && fromNode ? `${line.id}|${fromNode.id}->${to.id}` : undefined;
  };
  // 跨章先出结算(ADR-064):走的是哪条连线在进结算页这一步才知道(选项还在),那时就记;
  // 确认后进下一章只记进镜,不再记连线(否则选项跳转会被记成一条并不存在的图边)。
  // 从选路页进下一章(ADR-097)照记:从刚走完的那一幕到选中那一章的开头(与 routeHops 一致)
  const nextAfterRecap = prev && after.phase === "recap" && before?.phase !== "recap" ? after.recap?.next : undefined;
  const recapLink = nextAfterRecap ? linkTo(nextAfterRecap) : undefined;
  if (recapLink && !progress.takenLinks.includes(recapLink)) edit().takenLinks = add(next.takenLinks, recapLink);
  if (entered && pos) {
    const n = edit();
    n.visitedShots = add(n.visitedShots, pos.shot);
    n.checkpoints[pos.shot] = { ...after, vars: { ...after.vars }, position: { ...pos } };
    const link = before?.phase === "recap" ? undefined : linkTo(pos.shot);
    if (link) n.takenLinks = add(n.takenLinks, link);
  }

  // 章节结算(ADR-064):进入结算页时记下这一章挑中的评语(按当时的变量重挑,与指令一致)
  if (after.phase === "recap" && after.recap && !(before?.phase === "recap" && before.recap?.chapter === after.recap.chapter)) {
    const index = bundle.chapters?.findIndex((c) => c.id === after.recap!.chapter) ?? -1;
    const cmd = index >= 0 ? recapCommand(bundle, index, after, after.recap.next ? "next" : after.recap.route ? "route" : "ending") : null;
    if (cmd) edit().recaps = { ...next.recaps, [cmd.chapter]: { quotes: cmd.quotes.map((q) => ({ speaker: q.speaker, text: q.text, ...(q.index !== undefined ? { index: q.index } : {}) })), at: now() } };
  }

  // 结局
  if (after.phase === "ended" && before?.phase !== "ended" && after.endingShot) {
    const shot = after.endingShot;
    if (!progress.endings.some((e) => e.shot === shot)) {
      const n = edit();
      n.endings = [...n.endings, { shot, at: now() }];
      n.visitedShots = add(n.visitedShots, shot);
    }
  }

  // 走过的路线(ADR-097)
  const voyages = recordVoyage(progress.voyages, before, after, bundle, now);
  if (voyages !== progress.voyages) edit().voyages = voyages;
  return next;
}

/** 回放点：分镜、剧情线、变量都仍有效才返回（变量按当前声明补齐初值、去掉已删除的） */
export function checkpointFor(progress: PlayProgress, bundle: PlayBundle, shotId: string): EngineState | null {
  const cp = progress.checkpoints[shotId];
  if (!cp?.position || cp.position.shot !== shotId || cp.position.beatIndex !== 0) return null;
  if (!bundle.shots[shotId]) return null;
  const line = cp.storylineId ? bundle.storylines.find((s) => s.id === cp.storylineId) : undefined;
  if (!line || !nodeOfShot(line, shotId)) return null;
  const vars = reviveVars(cp.vars, bundle);
  if (!vars) return null;
  // 问询分支(C5)的回放点带着返回点:从这一幕重来,播完仍回到问询卡;卡已不存在的返回点丢掉
  return {
    schemaVersion: 1, storylineId: cp.storylineId, playerCharacter: cp.playerCharacter, vars, position: { shot: shotId, beatIndex: 0 }, phase: "beat", bgUrl: cp.bgUrl,
    ...cleanInquiry(cp, bundle),
    ...cleanChapters(cp, bundle),
    ...(cp.run ? { run: cp.run } : {}),
  };
}
