/**
 * AI 起草(ADR-063 C4)的上下文组装:纯函数,不碰库,单测直接喂发布包。
 * - 图鉴条目:这个实体出场或被提到的拍,节选成剧情片段。
 * - 结局提示:路径分析里走到这个结局的选法,与走到其他结局时同一处的选法对照,列成关键选择候选。
 * - 回响(C7):结局里出场的人物与本线主角排前面,每人带设定与几段剧情片段;再列出走到这个结局的选法。
 * - 章节路线(ADR-097):玩家自己挑下一章时,到这一章可能有好几种来路,写给这一章的文字每种来路都要说得通。
 * - 章节结算(ADR-064 E3):本章各幕(含选项改了哪些变量)、变量声明(本章改过的在前)、本章出场的人物。
 */
import { MENTION_RE, displayVar, extractMentions, routeArrivals, routeHops, startChapter } from "@actiwave/dsl";
import type { OptionReach, PlayBundle, PlayShot } from "@actiwave/runtime-core";

/** 按字(码点)截断并去首尾空白 */
export function clip(text: string | undefined | null, max: number): string {
  return [...(text ?? "").trim()].slice(0, max).join("").trim();
}

/** 分镜的阅读顺序:先按各剧情流图里的节点顺序,再补上没进图的分镜 */
function shotOrder(bundle: PlayBundle): PlayShot[] {
  const seen = new Set<string>();
  const out: PlayShot[] = [];
  const push = (id: string) => {
    const shot = bundle.shots[id];
    if (!shot || seen.has(id)) return;
    seen.add(id);
    out.push(shot);
  };
  for (const line of bundle.storylines) for (const n of line.graph.nodes) if (n.kind !== "start") push(n.shot);
  for (const id of Object.keys(bundle.shots)) push(id);
  return out;
}

/** 去掉 @ 记号,换成实体名 */
function plainText(bundle: PlayBundle): (text: string) => string {
  const nameOf = new Map<string, string>();
  for (const e of bundle.codex) {
    nameOf.set(e.id, e.name);
    nameOf.set(e.name, e.name);
  }
  return (text) => text.replace(new RegExp(MENTION_RE.source, "g"), (_m, token: string) => nameOf.get(token) ?? token).trim();
}

export interface SnippetOptions {
  /** 最多几段 */
  max?: number;
  /** 每段最多几个字 */
  each?: number;
  /** 每段开头标出它在故事里的位置(〔前段〕〔中段〕〔后段〕〔结局〕):图鉴条目靠它分清哪些事不能提前说 */
  stage?: boolean;
}

export type ShotStage = "前段" | "中段" | "后段" | "结局";
const STAGE_RANK: Record<ShotStage, number> = { 前段: 0, 中段: 1, 后段: 2, 结局: 3 };

/**
 * 分镜在故事里的位置:结局分镜是「结局」,其余按从起点走到它最少要几步,前三分之一「前段」、中间「中段」、最后「后段」。
 * 一个分镜在几条剧情流里都有时取最靠前的;没进图、从起点走不到的不标。
 */
export function shotStages(bundle: PlayBundle): Map<string, ShotStage> {
  const out = new Map<string, ShotStage>();
  const put = (shot: string, stage: ShotStage) => {
    const had = out.get(shot);
    if (!had || STAGE_RANK[stage] < STAGE_RANK[had]) out.set(shot, stage);
  };
  for (const line of bundle.storylines) {
    const { nodes } = line.graph;
    // 有章节路线的线(ADR-097):本章结束的幕接到后面各章的开头
    const nodeOf = new Map(nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.shot, n.id] as const])));
    const hops = [...routeHops(line.graph, line.route, (id) => bundle.shots[id])];
    const edges = [
      ...line.graph.edges.map((e) => ({ from: e.from, to: e.to })),
      ...hops.flatMap(([from, to]) => to.map((t) => ({ from: nodeOf.get(from) ?? "", to: nodeOf.get(t) ?? "" }))),
    ];
    const depth = new Map<string, number>();
    let frontier = nodes.filter((n) => n.kind === "start").map((n) => n.id);
    for (let d = 0; frontier.length > 0; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (depth.has(id)) continue;
        depth.set(id, d);
        for (const e of edges) if (e.from === id && !depth.has(e.to)) next.push(e.to);
      }
      frontier = next;
    }
    const deepest = Math.max(1, ...nodes.flatMap((n) => (n.kind === "shot" && depth.has(n.id) ? [depth.get(n.id)!] : [])));
    for (const n of nodes) {
      if (n.kind === "start") continue;
      if (n.kind === "ending") {
        put(n.shot, "结局");
        continue;
      }
      const d = depth.get(n.id);
      if (d === undefined) continue;
      const ratio = deepest <= 1 ? 0 : (d - 1) / (deepest - 1);
      put(n.shot, ratio < 0.34 ? "前段" : ratio < 0.67 ? "中段" : "后段");
    }
  }
  return out;
}

/**
 * 实体在剧情里的片段:情节描述或对白里 @ 了它、写到了它的名字或别称,或者它是说话人。
 * 每段带分镜标题,@ 记号换成实体名;按分镜顺序取前 max 段。
 */
export function entitySnippets(
  bundle: PlayBundle,
  entity: { slug: string; name: string; aliases?: readonly string[] },
  opts: SnippetOptions = {},
): string[] {
  const max = opts.max ?? 10;
  const each = opts.each ?? 160;
  const names = [entity.name, ...(entity.aliases ?? [])].filter((n) => n.trim().length > 0);
  const tokens = new Set([entity.slug, entity.name]);
  const hits = (text: string) => extractMentions(text).some((t) => tokens.has(t)) || names.some((n) => text.includes(n));
  const isSpeaker = (speaker: string) => tokens.has(speaker.replace(/^@/, "").trim());
  const plain = plainText(bundle);
  const stages = opts.stage ? shotStages(bundle) : undefined;
  const out: string[] = [];
  for (const shot of shotOrder(bundle)) {
    for (const beat of shot.beats) {
      if (out.length >= max) return out;
      const hit =
        hits(beat.description) || beat.dialogue.some((l) => hits(l.text) || (l.speaker ? isSpeaker(l.speaker) : false));
      if (!hit) continue;
      const lines = [
        plain(beat.description),
        ...beat.dialogue.map((l) => `${l.speaker ? plain(l.speaker) : "旁白"}:${plain(l.text)}`),
      ].filter(Boolean);
      const body = clip(lines.join(" "), each);
      const stage = stages?.get(shot.id);
      if (body) out.push(`${stage ? `〔${stage}〕` : ""}「${shot.title || shot.id}」${body}`);
    }
  }
  return out;
}

/** 结局分镜在哪些剧情流里(storyline 给了就只看那一条) */
export function endingLines(bundle: PlayBundle, shotId: string, storyline?: string): string[] {
  return bundle.storylines
    .filter((l) => (!storyline || l.id === storyline) && l.graph.nodes.some((n) => n.kind === "ending" && n.shot === shotId))
    .map((l) => l.id);
}

export interface KeyChoiceCandidate {
  shot: string;
  title: string;
  /** 走到本结局时这里选的 */
  here: string[];
  /** 走到其他结局时这里选的(选项 → 结局标题) */
  elsewhere: Array<{ label: string; endings: string[] }>;
  /** 有走到其他结局时的不同选法 */
  divergent: boolean;
}

/**
 * 关键选择候选:走到这个结局的选法里经过的选择卡所在分镜(从开始可达、带选择卡,与创作端下拉的候选一致),
 * 对照走到其他结局时同一张卡上的选法;选法不同的排前面,最多 limit 个。
 */
export function keyChoiceCandidates(
  bundle: PlayBundle,
  reach: readonly OptionReach[],
  shotId: string,
  opts: { storyline?: string; limit?: number } = {},
): KeyChoiceCandidate[] {
  const limit = opts.limit ?? 12;
  const lines = new Set(endingLines(bundle, shotId, opts.storyline));
  const relevant = reach.filter((o) => lines.has(o.storylineId) && o.shot !== shotId);
  const byShot = new Map<string, { card: Set<string>; here: Set<string>; elsewhere: Map<string, Set<string>> }>();
  for (const o of relevant) {
    if (!o.endings.includes(shotId)) continue;
    let entry = byShot.get(o.shot);
    if (!entry) byShot.set(o.shot, (entry = { card: new Set(), here: new Set(), elsewhere: new Map() }));
    entry.card.add(o.cardId);
    entry.here.add(o.label);
  }
  for (const o of relevant) {
    const entry = byShot.get(o.shot);
    const others = o.endings.filter((e) => e !== shotId);
    if (!entry?.card.has(o.cardId) || others.length === 0) continue;
    const set = entry.elsewhere.get(o.label) ?? new Set<string>();
    for (const e of others) set.add(bundle.shots[e]?.title || e);
    entry.elsewhere.set(o.label, set);
  }
  const out = [...byShot].map(([shot, e]): KeyChoiceCandidate => {
    const elsewhere = [...e.elsewhere].map(([label, endings]) => ({ label, endings: [...endings] }));
    return {
      shot,
      title: bundle.shots[shot]?.title || shot,
      here: [...e.here],
      elsewhere,
      divergent: elsewhere.some((x) => !e.here.has(x.label)),
    };
  });
  return [...out.filter((c) => c.divergent), ...out.filter((c) => !c.divergent)].slice(0, limit);
}

/** 候选 → 模型读的一行一个 */
export function candidateLines(candidates: readonly KeyChoiceCandidate[]): string {
  const quote = (xs: readonly string[]) => xs.map((x) => `「${clip(x, 30)}」`).join("");
  return candidates
    .map((c) => {
      const others = c.elsewhere
        .filter((x) => !c.here.includes(x.label))
        .map((x) => `${quote([x.label])}(→${x.endings.map((t) => `《${clip(t, 20)}》`).join("")})`);
      return `${c.shot}|${clip(c.title, 30)}|走到本结局时选${quote(c.here)}` + (others.length ? `;走到其他结局时选${others.join("、")}` : ";其他结局也这么选");
    })
    .join("\n");
}

/** 结局分镜的文字:标题、玩家简介与各拍情节(节选) */
export function endingText(bundle: PlayBundle, shotId: string, each = 400): string {
  const shot = bundle.shots[shotId];
  if (!shot) return "";
  const plain = plainText(bundle);
  const story = clip(
    shot.beats
      .flatMap((b) => [plain(b.description), ...b.dialogue.map((l) => `${l.speaker ? plain(l.speaker) : "旁白"}:${plain(l.text)}`)])
      .filter(Boolean)
      .join(" "),
    each,
  );
  return [`标题:${shot.title || shotId}`, shot.summary ? `简介:${clip(shot.summary, 200)}` : "", story ? `内容:${story}` : ""].filter(Boolean).join("\n");
}

/** 作品里其他结局(按剧情流、图中顺序去重):标题与简介 */
export function otherEndingsText(bundle: PlayBundle, shotId: string, limit = 8): string {
  const seen = new Set<string>([shotId]);
  const out: string[] = [];
  for (const line of bundle.storylines) {
    for (const n of line.graph.nodes) {
      if (n.kind !== "ending" || seen.has(n.shot)) continue;
      seen.add(n.shot);
      const shot = bundle.shots[n.shot];
      if (!shot) continue;
      out.push(`- ${clip(shot.title || n.shot, 30)}${shot.summary ? `:${clip(shot.summary, 80)}` : ""}`);
    }
  }
  return out.slice(0, limit).join("\n");
}

export interface EchoSpeaker {
  slug: string;
  name: string;
  /** 给模型读的一行:id|名字|设定|片段 */
  line: string;
  /** 用了几段剧情片段 */
  snippets: number;
}

/**
 * 回响的候选说话人(ADR-063 C7):设定集里的人物,本线主角第一,其次是结局里出场或被提到的,
 * 其余按剧情里出现的段数;剧情里没出现过的不列(主角和结局里的除外)。最多 max 个。
 */
export function echoSpeakers(
  bundle: PlayBundle,
  shotId: string,
  characters: ReadonlyArray<{ slug: string; name: string; profile?: string; aliases?: readonly string[] }>,
  opts: { storyline?: string; max?: number } = {},
): EchoSpeaker[] {
  const max = opts.max ?? 6;
  const lead = bundle.selection?.candidates.find((c) => c.storylineId === (opts.storyline ?? "main"))?.character;
  const ending = bundle.shots[shotId];
  const endingText = ending
    ? ending.beats.flatMap((b) => [b.description, ...b.dialogue.flatMap((l) => [l.speaker, l.text])]).join("\n")
    : "";
  const ranked = characters.map((c) => {
    const inEnding = extractMentions(endingText).some((t) => t === c.slug || t === c.name) || endingText.includes(c.name);
    const count = entitySnippets(bundle, c, { max: 30, each: 1 }).length;
    return { c, isLead: c.slug === lead, inEnding, count };
  });
  return ranked
    .filter((r) => r.isLead || r.inEnding || r.count > 0)
    .sort((a, b) => Number(b.isLead) - Number(a.isLead) || Number(b.inEnding) - Number(a.inEnding) || b.count - a.count)
    .slice(0, max)
    .map(({ c, isLead }) => {
      const snippets = entitySnippets(bundle, c, { max: 3, each: 80 });
      const parts = [
        c.slug,
        `${c.name}${isLead ? "(本线主角,即玩家)" : ""}`,
        `设定:${clip(c.profile, 200) || "(未填写)"}`,
        `片段:${snippets.join(" / ") || "(剧情里没出场)"}`,
      ];
      return { slug: c.slug, name: c.name, line: parts.join("|"), snippets: snippets.length };
    });
}

/** 走到这个结局时各处的选法,一行一处(给回响参考玩家做过什么) */
export function choicesToEnding(candidates: readonly KeyChoiceCandidate[]): string {
  return candidates.map((c) => `「${clip(c.title, 30)}」选了${c.here.map((x) => `「${clip(x, 30)}」`).join("或")}`).join("\n");
}

/** 变量效果的读法:trust+1、met=true(实体变量写成 实体.变量) */
function effectText(e: { key: string; entity?: string; op: "set" | "add"; value: unknown }): string {
  const ref = displayVar(e.entity, e.key);
  if (e.op === "add" && typeof e.value === "number") return `${ref}${e.value >= 0 ? "+" : ""}${e.value}`;
  return `${ref}=${String(e.value)}`;
}

/** 这一章在章节路线上时,玩家可能怎么走到它;不在任何一条路线上为 undefined */
function arrivalOf(bundle: PlayBundle, chapterId: string) {
  const line = bundle.storylines.find((l) => l.route?.stops.some((s) => s.chapter === chapterId));
  if (!line?.route) return undefined;
  const at = routeArrivals(line.route, startChapter(line.graph, (id) => bundle.shots[id])).get(chapterId);
  const quote = (ids: readonly string[]) => ids.map((id) => `「${bundle.chapters?.find((c) => c.id === id)?.title ?? id}」`).join("");
  return { at, quote };
}

/** 走到这个结局时不一定去过的章:回响里不能当成发生过的事提起。没有章节路线、都一定去过时为空串 */
export function unsureChapters(bundle: PlayBundle, shotId: string): string {
  const chapter = bundle.shots[shotId]?.chapter;
  const route = chapter ? arrivalOf(bundle, chapter) : undefined;
  return route?.at?.maybe.length ? `走到这个结局时,${route.quote(route.at.maybe)}这几章玩家可能去过,也可能没去过,不要把那里的事当成发生过的来说。` : "";
}

/**
 * 本章是哪一章,给模型读的几行。没有章节路线时写「第几章」;有路线时先后由玩家挑,不写第几章,
 * 改写玩家可能刚从哪几章过来、哪些章不一定去过,以及评语条件里怎么写「去过某一章」。
 */
export function chapterText(bundle: PlayBundle, chapterId: string): string {
  const chapters = bundle.chapters ?? [];
  const index = chapters.findIndex((c) => c.id === chapterId);
  const chapter = chapters[index]!;
  const epigraph = chapter.epigraph ? [`题记:${chapter.epigraph}`] : [];
  const route = arrivalOf(bundle, chapterId);
  if (!route) return [`第 ${index + 1} 章「${chapter.title}」`, ...epigraph].join("\n");
  const { at, quote } = route;
  return [
    `「${chapter.title}」`,
    ...epigraph,
    "这部作品走完一章由玩家自己挑下一章,没有固定的第几章。",
    at?.from.length ? `玩家可能刚从${quote(at.from)}中的一章过来,不要说死是从哪里来的。` : "",
    at?.maybe.length
      ? `到这一章时${quote(at.maybe)}可能去过,也可能没去过:完成事件和不带条件的评语不能提那里的事。` +
        `想说「去过那里」的看法,条件写 {"visited":"章 id","value":true}(没去过写 false),章 id:${at.maybe.map((id) => `${quote([id])}=${id}`).join("、")}。`
      : "",
  ].filter(Boolean).join("\n");
}

/**
 * 章节结算(ADR-064 E3)的本章各幕:按阅读顺序取归这一章的分镜,一行一幕:
 * 标题|简介|内容节选|选项与它们改的变量(给模型写条件用)。最多 max 幕。
 */
export function chapterScenes(bundle: PlayBundle, chapterId: string, opts: SnippetOptions = {}): string[] {
  const max = opts.max ?? 20;
  const each = opts.each ?? 160;
  const plain = plainText(bundle);
  return shotOrder(bundle)
    .filter((s) => s.chapter === chapterId)
    .slice(0, max)
    .map((s) => {
      const story = clip(
        s.beats
          .flatMap((b) => [plain(b.description), ...b.dialogue.map((l) => `${l.speaker ? plain(l.speaker) : "旁白"}:${plain(l.text)}`)])
          .filter(Boolean)
          .join(" "),
        each,
      );
      const options = s.choices.flatMap((c) =>
        c.options.map((o) => `「${clip(o.label, 20)}」${o.effects.length ? `(${o.effects.map(effectText).join(",")})` : ""}`),
      );
      return [
        clip(s.title || s.id, 30),
        s.summary ? `简介:${clip(s.summary, 80)}` : "",
        story ? `内容:${story}` : "",
        s.effects.length ? `进入时:${s.effects.map(effectText).join(",")}` : "",
        options.length ? `选项:${options.join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("|");
    });
}

/**
 * 变量声明,一行一个:var|entity|类型|初值|范围|说明|本章有没有改它。
 * 本章改过的排前面;模型写条件时 var、entity 原样抄这两列。
 */
export function variableLines(bundle: PlayBundle, chapterId: string, limit = 30): string {
  const touched = new Set<string>();
  for (const s of Object.values(bundle.shots)) {
    if (s.chapter !== chapterId) continue;
    for (const e of [...s.effects, ...s.choices.flatMap((c) => c.options.flatMap((o) => o.effects))]) touched.add(displayVar(e.entity, e.key));
  }
  return [...bundle.variables]
    .sort((a, b) => Number(touched.has(displayVar(b.entity, b.key))) - Number(touched.has(displayVar(a.entity, a.key))))
    .slice(0, limit)
    .map((v) =>
      [
        v.key,
        v.entity ?? "-",
        v.type,
        String(v.initial),
        v.min !== undefined || v.max !== undefined ? `${v.min ?? ""}~${v.max ?? ""}` : "-",
        clip(v.description, 40) || "-",
        touched.has(displayVar(v.entity, v.key)) ? "本章改过" : "-",
      ].join("|"),
    )
    .join("\n");
}

/**
 * 结算评语的候选说话人(ADR-064 E3):本章出场或被提到的人物,按本章段数排;各线主角(即玩家)排最后并标出。
 * 本章一个人物都没出现时,退回全作品出场最多的人物。最多 max 个。
 */
export function recapSpeakers(
  bundle: PlayBundle,
  chapterId: string,
  characters: ReadonlyArray<{ slug: string; name: string; profile?: string; aliases?: readonly string[] }>,
  opts: { max?: number } = {},
): EchoSpeaker[] {
  const max = opts.max ?? 6;
  const leads = new Set((bundle.selection?.candidates ?? []).map((c) => c.character));
  const chapterBundle: PlayBundle = { ...bundle, shots: Object.fromEntries(Object.entries(bundle.shots).filter(([, s]) => s.chapter === chapterId)) };
  const rank = (scope: PlayBundle) =>
    characters
      .map((c) => ({ c, isLead: leads.has(c.slug), count: entitySnippets(scope, c, { max: 30, each: 1 }).length }))
      .filter((r) => r.count > 0)
      .sort((a, b) => Number(a.isLead) - Number(b.isLead) || b.count - a.count);
  const inChapter = rank(chapterBundle);
  const scope = inChapter.length ? chapterBundle : bundle;
  return (inChapter.length ? inChapter : rank(bundle)).slice(0, max).map(({ c, isLead }) => {
    const snippets = entitySnippets(scope, c, { max: 3, each: 80 });
    const parts = [
      c.slug,
      `${c.name}${isLead ? "(某条线的主角,即玩家;尽量不让他说)" : ""}`,
      `设定:${clip(c.profile, 200) || "(未填写)"}`,
      `片段:${snippets.join(" / ") || "(本章没出场)"}`,
    ];
    return { slug: c.slug, name: c.name, line: parts.join("|"), snippets: snippets.length };
  });
}
