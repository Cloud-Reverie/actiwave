/**
 * P0 的 6 个读类工具(方案「工具清单」):作品概况、检索、剧情图、分镜、设定、校验。
 * 纯函数:输入是作品的 dsl Project(server 从库里组装;P1 起是工作副本 = 快照 + 已暂存的操作)。
 * 工具参数里没有作品 id:作品和用户取自线程,模型没有办法把手伸到别的作品。
 * 结果按设计规则:返回名字和 id;默认精简,可要详细;长结果分页并说明怎么取下一页;错误能照着改。
 */
import { z } from "zod";
import { activeRoute, lineGotos, projectWarnings, reachableShots, routeHops, routeNeighbors, validateProject, type EntityCard, type Graph, type Project, type Shot, type Storyline } from "@actiwave/dsl";
import { candidates, clip, conditionText, effectText, namesOf, type Names } from "./format";
import { searchWork, SEARCH_KINDS } from "./search";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";
import type { L10nState } from "./l10n";
import type { ShotBoard } from "@actiwave/dsl";
import { boardView, videoModelsView } from "./board-view";
import { bgmText } from "./beat-look";
import type { MusicFile } from "./changeset";
import { genDefaultsView, type GenDefaults, type GenModels } from "./gen";
import { voiceLabel } from "./voice-names";

/** 读类工具看到的作品(多语言只在作品加了别的语言时有;画布板、生成默认和模型清单第三期起有) */
export interface WorkView {
  project: Project;
  l10n?: L10nState;
  boards?: Readonly<Record<string, ShotBoard>>;
  genDefaults?: GenDefaults;
  models?: GenModels;
  sourceLang?: string;
  music?: readonly MusicFile[];
}

const json = (value: unknown) => JSON.stringify(value);
const Detail = z.enum(["brief", "full"]).default("brief").describe("brief 精简(默认);full 带上镜头、运镜、过渡、光影、音效、时长、配乐等全部字段");

// ---------- 名字解析:id、名称、标题都认 ----------

export function findShot(project: Project, ref: string): Shot | undefined {
  const key = ref.trim();
  return project.shots.find((s) => s.id === key) ?? project.shots.find((s) => (s.title ?? "").trim() === key);
}

export function findEntity(project: Project, ref: string): EntityCard | undefined {
  const key = ref.trim().replace(/^@/, "");
  return project.codex.find((c) => c.id === key)
    ?? project.codex.find((c) => c.name === key)
    ?? project.codex.find((c) => (c.player?.aliases ?? []).includes(key));
}

export function findStoryline(project: Project, ref: string): Storyline | undefined {
  const key = ref.trim();
  return project.storylines.find((l) => l.id === key) ?? project.storylines.find((l) => (l.title ?? "").trim() === key);
}

export { candidates } from "./format";

// ---------- work_overview ----------

export const WorkOverviewInput = z.object({}).strict();

export const workOverviewSpec: ToolSpec<z.infer<typeof WorkOverviewInput>> = {
  name: "work_overview",
  label: "看作品概况",
  tier: "read",
  description:
    "作品概况:标题、简介、章节、剧情线(各自的分镜数和结局)、人物场景道具表、变量、语言,以及校验摘要。" +
    "对话开始时或不清楚作品结构时先调它;要看具体分镜、设定或剧情图时用 shot_get、codex_get、story_get。",
  input: WorkOverviewInput,
};

function endingsOf(graph: Graph): string[] {
  return graph.nodes.flatMap((n) => (n.kind === "ending" ? [n.shot] : []));
}

export function workOverview(_input: z.infer<typeof WorkOverviewInput>, { project }: WorkView): ToolOutput {
  const names = namesOf(project);
  const byType = (type: EntityCard["type"]) => project.codex.filter((c) => c.type === type).map((c) => ({ id: c.id, name: c.name }));
  const issues = validateProject(project);
  const warnings = projectWarnings(project);
  const lines = project.shots.reduce((n, s) => n + s.beats.reduce((m, b) => m + b.dialogue.length, 0), 0);
  const out = {
    title: project.meta.title,
    synopsis: project.meta.synopsis ?? "",
    premise: clip(project.premise, 600),
    storylines: project.storylines.map((l) => ({
      id: l.id,
      title: l.title ?? l.id,
      shots: l.graph.nodes.filter((n) => n.kind !== "start").length,
      endings: endingsOf(l.graph).map((id) => ({ shot: id, title: names.shot(id) })),
    })),
    ...(project.selection ? { selection: project.selection.candidates.map((c) => ({ character: names.entity(c.character), storyline: c.storyline })) } : {}),
    chapters: (project.chapters ?? []).map((c) => ({ id: c.id, title: c.title, shots: project.shots.filter((s) => s.chapter === c.id).length, ...(c.recap ? { recap: true } : {}) })),
    counts: { shots: project.shots.length, beats: project.shots.reduce((n, s) => n + s.beats.length, 0), lines },
    characters: byType("character"),
    scenes: byType("scene"),
    items: byType("item"),
    custom: byType("custom"),
    variables: project.variables.map((v) => ({
      name: v.entity ? `${names.entity(v.entity)}.${v.key}` : v.key, type: v.type, initial: v.initial,
      ...(v.description ? { description: v.description } : {}),
    })),
    validation: {
      errors: issues.length,
      warnings: warnings.length,
      first: [...issues, ...warnings].slice(0, 3).map((i) => `${i.at}:${i.message}`),
    },
  };
  const endings = out.storylines.reduce((n, l) => n + l.endings.length, 0);
  return {
    text: json(out),
    summary: `看了作品概况:${out.counts.shots} 个分镜,${out.storylines.length} 条剧情线,${endings} 个结局`,
    details: { shots: out.counts.shots, storylines: out.storylines.length, endings },
  };
}

// ---------- work_search ----------

export const WorkSearchInput = z.object({
  query: z.string().max(200).default("").describe("要找的词;按说话人列出全部台词时可留空"),
  kinds: z.array(z.enum(SEARCH_KINDS)).max(SEARCH_KINDS.length).optional()
    .describe("只在这些地方找:dialogue 台词、narration 旁白、description 拍的情节描述、choice 选择卡与选项、shot 分镜标题意图简介、codex 设定;不填 = 全部"),
  speaker: z.string().max(100).optional().describe("只看这个人物说的台词(名字或 id)"),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).default(0).describe("翻页:跳过前面多少条"),
}).strict();

export const workSearchSpec: ToolSpec<z.infer<typeof WorkSearchInput>> = {
  name: "work_search",
  label: "查找",
  tier: "read",
  description:
    "在作品里按关键词或说话人查找:台词、旁白、拍的情节描述、选择卡、分镜的标题与意图、设定条目。" +
    "返回每处命中所在的分镜(id 和标题)、第几拍、台词 id、说话人和一段原文。改某个词或某个人物的台词之前,先用它找全位置。",
  input: WorkSearchInput,
};

export function workSearch(input: z.infer<typeof WorkSearchInput>, { project }: WorkView): ToolOutput {
  let speaker: string | undefined;
  if (input.speaker) {
    const entity = findEntity(project, input.speaker);
    speaker = entity?.name ?? input.speaker.trim();
  }
  if (!input.query.trim() && !speaker) throw new ToolInputError("query 和 speaker 至少填一个。");
  const { hits, total } = searchWork(project, { query: input.query, kinds: input.kinds, speaker, limit: input.limit, offset: input.offset });
  const more = total > input.offset + hits.length;
  const out = {
    total,
    hits,
    ...(more ? { next: `还有 ${total - input.offset - hits.length} 处,用 offset=${input.offset + hits.length} 取下一页` } : {}),
  };
  const what = input.query.trim() ? `「${clip(input.query.trim(), 20)}」` : `${speaker} 的台词`;
  return { text: json(out), summary: `查找${what}:${total} 处`, details: { total } };
}

// ---------- story_get ----------

export const StoryGetInput = z.object({
  storyline: z.string().max(100).optional().describe("剧情线的 id 或标题;只有一条线时可不填"),
}).strict();

export const storyGetSpec: ToolSpec<z.infer<typeof StoryGetInput>> = {
  name: "story_get",
  label: "看剧情图",
  tier: "read",
  description:
    "一条剧情线的分支图:节点(引用哪个分镜)、连线及其条件、结局,每个结局从开始怎么走到(一条最短路线,带途经的条件和选项),以及从开始到不了的分镜。" +
    "chapterRoute 有内容时,这条线打开了章节路线:走完一章由玩家自己挑下一章,各章接在哪几章后面、开启条件是什么都在里面(现在只能看,要改请创作者去「剧情 › 章节路线」)。" +
    "问结局、分支、走向时用它。条件写成「变量 运算 值」,实体变量写成「人物.变量」。",
  input: StoryGetInput,
};

interface Step { to: string; via: string }

/** 节点之间的走法:图上的连线(带条件和标签),以及分镜里选择卡选项的跳转 */
function transitions(project: Project, { graph, route }: Storyline, names: Names): Map<string, Step[]> {
  const nodeOfShot = new Map<string, string>();
  for (const n of graph.nodes) if (n.kind !== "start") nodeOfShot.set(n.shot, n.id);
  const shotById = new Map(project.shots.map((s) => [s.id, s]));
  const out = new Map<string, Step[]>();
  const add = (from: string, step: Step) => out.set(from, [...(out.get(from) ?? []), step]);
  for (const e of graph.edges) {
    const via = [e.label ? `「${e.label}」` : "", e.guard ? `条件 ${conditionText(e.guard, names)}` : ""].filter(Boolean).join(" ");
    add(e.from, { to: e.to, via: via || "直接" });
  }
  for (const n of graph.nodes) {
    if (n.kind === "start") continue;
    const shot = shotById.get(n.shot);
    for (const card of shot?.choices ?? []) {
      for (const o of card.options) {
        const target = o.goto ? nodeOfShot.get(o.goto) : undefined;
        if (target) add(n.id, { to: target, via: `选项「${o.label}」${o.condition ? `(出现条件 ${conditionText(o.condition, names)})` : ""}` });
      }
    }
  }
  // 章节路线(ADR-097):本章结束的幕之后,玩家自己挑下一章
  for (const [from, to] of routeHops(graph, activeRoute(route), (id) => shotById.get(id))) {
    for (const shot of to) {
      const id = nodeOfShot.get(shot);
      const chapter = project.chapters?.find((c) => c.id === shotById.get(shot)?.chapter);
      if (id) add(nodeOfShot.get(from)!, { to: id, via: `选路页去「${chapter?.title ?? names.shot(shot)}」` });
    }
  }
  return out;
}

/** 打开着的章节路线:每一章走完能去哪几章、怎样才开;没打开为 undefined */
function routeView(project: Project, line: Storyline, names: Names) {
  const route = activeRoute(line.route);
  if (!route) return undefined;
  const titleOf = (id: string) => project.chapters?.find((c) => c.id === id)?.title ?? id;
  const { before, after } = routeNeighbors(route);
  return route.stops.map((s) => {
    const prev = before.get(s.chapter)!;
    return {
      chapter: titleOf(s.chapter),
      next: after.get(s.chapter)!.map(titleOf),
      ...(prev.length > 1 ? { opensAfter: s.open === "all" ? "前面几章全走完" : `前面任意 ${s.open ?? 1} 章走完` } : {}),
      ...(s.condition ? { condition: conditionText(s.condition, names), whenLocked: s.lockedDisplay === "hide" ? "完全不显示" : s.lockedHint ? `锁着,提示「${s.lockedHint}」` : "锁着" } : {}),
    };
  });
}

/** 从开始到每个结局的一条最短路线(广度优先) */
function routes(graph: Graph, next: Map<string, Step[]>, label: (nodeId: string) => string): Array<{ ending: string; path: string[] }> {
  const start = graph.nodes.find((n) => n.kind === "start");
  if (!start) return [];
  const prev = new Map<string, { from: string; via: string } | null>([[start.id, null]]);
  const queue = [start.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const s of next.get(id) ?? []) {
      if (prev.has(s.to)) continue;
      prev.set(s.to, { from: id, via: s.via });
      queue.push(s.to);
    }
  }
  return graph.nodes.filter((n) => n.kind === "ending").map((n) => {
    if (!prev.has(n.id)) return { ending: label(n.id), path: ["(从开始到不了)"] };
    const path: string[] = [];
    let at: string | undefined = n.id;
    while (at) {
      const p = prev.get(at);
      path.unshift(p ? `→ ${label(at)}(${p.via})` : label(at));
      at = p?.from;
    }
    return { ending: label(n.id), path };
  });
}

export function storyGet(input: z.infer<typeof StoryGetInput>, { project }: WorkView): ToolOutput {
  if (!project.storylines.length) throw new ToolInputError("这部作品还没有剧情线。");
  let line: Storyline | undefined;
  if (input.storyline) {
    line = findStoryline(project, input.storyline);
    if (!line) throw new ToolInputError(`没有找到剧情线「${input.storyline}」。现有剧情线:${candidates(project.storylines.map((l) => `${l.title ?? l.id}(${l.id})`))}。`);
  } else if (project.storylines.length === 1) {
    line = project.storylines[0];
  } else {
    const list = project.storylines.map((l) => ({ id: l.id, title: l.title ?? l.id, endings: endingsOf(l.graph).length }));
    return {
      text: json({ storylines: list, hint: "这部作品有多条剧情线,请用 storyline 参数指定一条(id 或标题)。" }),
      summary: `列出了 ${list.length} 条剧情线`,
    };
  }
  const names = namesOf(project);
  const graph = line!.graph;
  const label = (nodeId: string) => {
    const n = graph.nodes.find((x) => x.id === nodeId);
    if (!n) return nodeId;
    if (n.kind === "start") return "开始";
    return `${names.shot(n.shot)}[${n.shot}]`;
  };
  const next = transitions(project, line!, names);
  const reachable = reachableShots(graph, lineGotos(line!, new Map(project.shots.map((s) => [s.id, s]))));
  const route = routeView(project, line!, names);
  const inGraph = graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [n.shot]));
  const out = {
    storyline: { id: line!.id, title: line!.title ?? line!.id },
    nodes: graph.nodes.map((n) => (n.kind === "start" ? { node: n.id, kind: "start" } : { node: n.id, kind: n.kind, shot: n.shot, title: names.shot(n.shot) })),
    edges: graph.edges.map((e) => ({ from: label(e.from), to: label(e.to), ...(e.guard ? { condition: conditionText(e.guard, names) } : {}), ...(e.label ? { label: e.label } : {}) })),
    ...(route ? { chapterRoute: route } : {}),
    endings: routes(graph, next, label),
    unreachable: inGraph.filter((id) => !reachable.has(id)).map((id) => ({ shot: id, title: names.shot(id) })),
  };
  return {
    text: json(out),
    summary: `看了剧情线「${out.storyline.title}」:${out.nodes.length} 个节点,${out.endings.length} 个结局`,
    details: { storyline: out.storyline.id, endings: out.endings.length },
  };
}

// ---------- shot_get ----------

export const ShotGetInput = z.object({
  shots: z.array(z.string().min(1).max(100)).min(1).max(10).describe("分镜的 id 或标题,一次最多 10 个"),
  detail: Detail,
  board: z.boolean().optional().describe("true = 带上画布板:每拍首帧、尾帧、参考图接了什么,用哪个视频模型和分辨率;画布上的图片节点;作品的生成默认和能选的视频模型。改画布板、生成之前看它"),
}).strict();

export const shotGetSpec: ToolSpec<z.infer<typeof ShotGetInput>> = {
  name: "shot_get",
  label: "看分镜",
  tier: "read",
  description:
    "读一个或多个分镜的内容:导演意图、简介、各拍(第几拍、拍 id、情节描述、台词:台词 id、说话人、原文)、选择卡(锚定第几拍、叙述、选项文案、变量效果、跳转、出现条件)、" +
    "进入时的变量效果、结局信息。改台词或分析某一场之前先读它。detail=full 时再带上景别、运镜、过渡、光影、音效、时长和这一镜的配乐;" +
    "board=true 时带上画布板(首尾帧和参考图的连线、每拍的模型和分辨率、AI 图节点的画面提示词)。",
  input: ShotGetInput,
};

function shotView(shot: Shot, view: WorkView, names: Names, full: boolean) {
  const { project } = view;
  const bgm = full ? bgmText(view, shot.bgm) : null;
  const beatIndex = new Map(shot.beats.map((b, i) => [b.id, i + 1]));
  const chapter = shot.chapter ? project.chapters?.find((c) => c.id === shot.chapter) : undefined;
  return {
    id: shot.id,
    title: shot.title ?? "",
    ...(chapter ? { chapter: chapter.title } : {}),
    intent: shot.intent,
    ...(shot.summary ? { summary: shot.summary } : {}),
    ...(shot.ending ? { ending: shot.ending } : {}),
    ...(bgm ? { bgm } : {}),
    beats: shot.beats.map((b, i) => ({
      beat: i + 1,
      id: b.id,
      description: full ? b.description : clip(b.description, 160),
      lines: b.dialogue.map((l) => ({ id: l.id, speaker: l.speaker, text: l.text })),
      ...(full ? { shotSize: b.shotSize, cameraMove: b.cameraMove, ...(b.cameraMoveNote ? { cameraMoveNote: b.cameraMoveNote } : {}),
        transition: b.transition ?? "fade", lighting: b.lighting, sfx: b.sfx, durationSec: b.durationMs / 1000, ...(b.card ? { card: names.entity(b.card.entity) } : {}) } : {}),
    })),
    choices: shot.choices.map((c) => ({
      id: c.id,
      afterBeat: beatIndex.get(c.anchorBeat) ?? c.anchorBeat,
      narration: c.narration,
      options: c.options.map((o) => ({
        id: o.id,
        label: o.label,
        ...(o.effects.length ? { effects: o.effects.map((e) => effectText(e, names)) } : {}),
        ...(o.goto ? { goto: `${names.shot(o.goto)}[${o.goto}]` } : {}),
        ...(o.condition ? { condition: conditionText(o.condition, names) } : {}),
        ...(o.revisit ? { revisit: true } : {}),
      })),
    })),
    ...(shot.effects.length ? { effects: shot.effects.map((e) => effectText(e, names)) } : {}),
    ...(shot.echoes?.length ? { echoes: shot.echoes.map((e) => ({ speaker: names.entity(e.speaker), text: e.text })) } : {}),
  };
}

export function shotGet(input: z.infer<typeof ShotGetInput>, view: WorkView): ToolOutput {
  const { project } = view;
  const names = namesOf(project);
  const found: Shot[] = [];
  const missing: string[] = [];
  for (const ref of input.shots) {
    const shot = findShot(project, ref);
    if (shot) { if (!found.includes(shot)) found.push(shot); } else missing.push(ref);
  }
  if (!found.length) {
    throw new ToolInputError(`没有找到分镜 ${missing.map((m) => `「${m}」`).join("")}。现有分镜:${candidates(project.shots.map((s) => `${s.title ?? s.id}(${s.id})`))}。`);
  }
  const withBoard = input.board === true;
  const out = {
    shots: found.map((s) => ({
      ...shotView(s, view, names, input.detail === "full"),
      ...(withBoard ? { board: boardView({ project, boards: view.boards ?? {}, ...(view.genDefaults ? { genDefaults: view.genDefaults } : {}), ...(view.models ? { models: view.models } : {}) }, s) } : {}),
    })),
    ...(missing.length ? { notFound: missing } : {}),
    ...(withBoard ? {
      genDefaults: genDefaultsView(view),
      ...(view.models ? {
        videoModels: videoModelsView(view.models),
        imageModels: view.models.image.filter((m) => !m.offline).map((m) => m.label),
        promptModels: view.models.text.filter((m) => !m.offline).map((m) => m.label),
      } : {}),
    } : {}),
  };
  const beats = found.reduce((n, s) => n + s.beats.length, 0);
  return {
    text: json(out),
    summary: found.length === 1 ? `读了分镜「${names.shot(found[0]!.id)}」(${beats} 拍)` : `读了 ${found.length} 个分镜(${beats} 拍)`,
    details: { shots: found.map((s) => s.id) },
  };
}

// ---------- codex_get ----------

export const CodexGetInput = z.object({
  entities: z.array(z.string().min(1).max(100)).min(1).max(10).describe("人物、场景、道具或自定义条目的名称、别称或 id,一次最多 10 个"),
}).strict();

export const codexGetSpec: ToolSpec<z.infer<typeof CodexGetInput>> = {
  name: "codex_get",
  label: "看设定",
  tier: "read",
  description:
    "读人物、场景、道具等设定条目的详情:类型、人设与口吻(profile)、文本设定、图鉴资料(头衔或类别 title、一句介绍 intro、小传 bio)、别称、关联条目、配音音色、属于它的变量,以及它在哪些分镜里说话。" +
    "要按人物口吻改台词、或核对设定时先读它。",
  input: CodexGetInput,
};

export function codexGet(input: z.infer<typeof CodexGetInput>, { project }: WorkView): ToolOutput {
  const names = namesOf(project);
  const found: EntityCard[] = [];
  const missing: string[] = [];
  for (const ref of input.entities) {
    const card = findEntity(project, ref);
    if (card) { if (!found.includes(card)) found.push(card); } else missing.push(ref);
  }
  if (!found.length) {
    throw new ToolInputError(`没有找到设定 ${missing.map((m) => `「${m}」`).join("")}。现有条目:${candidates(project.codex.map((c) => `${c.name}(${c.id})`))}。`);
  }
  const cards = found.map((c) => {
    const speaksIn = project.shots.filter((s) => s.beats.some((b) => b.dialogue.some((l) => l.speaker === c.name || l.speaker === c.id)));
    return {
      id: c.id,
      name: c.name,
      type: c.type,
      profile: clip(c.profile, 4000),
      ...(c.text && Object.keys(c.text).length ? { text: c.text } : {}),
      ...(c.player?.aliases?.length ? { aliases: c.player.aliases } : {}),
      ...(c.player?.title ? { title: c.player.title } : {}),
      ...(c.player?.intro ? { intro: c.player.intro } : {}),
      ...(c.player?.bio ? { bio: clip(c.player.bio, 600) } : {}),
      ...(c.player?.related?.length ? { related: c.player.related.map((id) => names.entity(id)) } : {}),
      ...(c.audio?.voice ? { voice: voiceLabel(c.audio.voice) } : {}),
      visualPrompt: clip(c.visual.prompt, 400),
      variables: project.variables.filter((v) => v.entity === c.id).map((v) => ({ key: v.key, type: v.type, initial: v.initial, ...(v.description ? { description: v.description } : {}) })),
      speaksIn: speaksIn.slice(0, 20).map((s) => ({ shot: s.id, title: names.shot(s.id) })),
      ...(speaksIn.length > 20 ? { speaksInMore: speaksIn.length - 20 } : {}),
    };
  });
  return {
    text: json({ entities: cards, ...(missing.length ? { notFound: missing } : {}) }),
    summary: found.length === 1 ? `看了设定「${found[0]!.name}」` : `看了 ${found.length} 条设定`,
    details: { entities: found.map((c) => c.id) },
  };
}

// ---------- work_validate ----------

export const WorkValidateInput = z.object({}).strict();

export const workValidateSpec: ToolSpec<z.infer<typeof WorkValidateInput>> = {
  name: "work_validate",
  label: "校验",
  tier: "read",
  description:
    "对作品跑一遍校验,返回错误(会挡住发布和试玩)和提醒(不挡,但值得处理),每条带位置和原因。改完结构或想确认作品是否完好时调用。",
  input: WorkValidateInput,
};

export function workValidate(_input: z.infer<typeof WorkValidateInput>, { project }: WorkView): ToolOutput {
  const errors = validateProject(project);
  const warnings = projectWarnings(project);
  const list = (items: Array<{ at: string; message: string }>) => items.slice(0, 50).map((i) => ({ at: i.at, message: i.message }));
  const out = {
    ok: errors.length === 0,
    errors: list(errors),
    warnings: list(warnings),
    ...(errors.length > 50 || warnings.length > 50 ? { truncated: `只列出各前 50 条(共 ${errors.length} 个错误、${warnings.length} 条提醒)` } : {}),
  };
  return {
    text: json(out),
    summary: errors.length ? `校验:${errors.length} 个错误,${warnings.length} 条提醒` : warnings.length ? `校验通过,${warnings.length} 条提醒` : "校验通过",
    details: { errors: errors.length, warnings: warnings.length },
  };
}

// ---------- 注册 ----------

export interface ReadTool<I = any> { spec: ToolSpec<I>; run(input: I, view: WorkView): ToolOutput }

/** P0 的读类工具,顺序固定(工具定义的顺序影响提示缓存) */
export const READ_TOOLS: ReadTool[] = [
  { spec: workOverviewSpec, run: workOverview },
  { spec: workSearchSpec, run: workSearch },
  { spec: storyGetSpec, run: storyGet },
  { spec: shotGetSpec, run: shotGet },
  { spec: codexGetSpec, run: codexGet },
  { spec: workValidateSpec, run: workValidate },
];
