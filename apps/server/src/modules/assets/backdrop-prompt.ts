/**
 * 画卷背景的提示词(剧情线 ADR-063 C9,章节 ADR-064 E7):作品画风 + 本线或本章概要 + 主要地点 + 作者补充,
 * 构图要求沿用纹样包全景(B2c):远景长卷、中间一条开阔留白给剧情节点、低对比偏暗、不出文字与人物。
 * 不调模型改写:同一条线拼出的提示词稳定,作者可以用「补充描述」微调。
 */
import { BACKDROP_SIZE, type BackdropOrientation, type EntityCard, type Graph, type Shot } from "@actiwave/dsl";

/** 渠道上限 2000 字;护栏固定放在最后 */
export const BACKDROP_PROMPT_LIMIT = 2000;
export const BACKDROP_PROMPT_GUARD = "这是一幅单一完整的背景画,不是设定稿或拼图。画面里不能出现任何文字、字母、数字、水印,不画人物特写。";

export interface BackdropPromptInput {
  orientation: BackdropOrientation;
  title: string;
  synopsis?: string | null;
  stylePrompt?: string | null;
  /** 画给哪条剧情线,或哪一章(index 从 0 起) */
  subject: { kind: "line"; title: string } | { kind: "chapter"; index: number; title: string; epigraph?: string | null };
  /** 本线或本章各分镜的简介(按从开始往后的顺序) */
  summaries: string[];
  /** 本线或本章出现的地点:名称与外观描述 */
  scenes: Array<{ name: string; visual?: string | null }>;
  /** 作者补充(如「雪夜」「黄昏的港口」) */
  note?: string | null;
}

/** 本线的分镜按从开始顺着连线往后的顺序排(走不到的放最后),去重 */
export function lineShotOrder(graph: Graph): string[] {
  const start = graph.nodes.find((n) => n.kind === "start");
  const order = start ? [start.id] : [];
  const seen = new Set(order);
  for (let i = 0; i < order.length; i++)
    for (const e of graph.edges)
      if (e.from === order[i] && !seen.has(e.to)) {
        seen.add(e.to);
        order.push(e.to);
      }
  for (const n of graph.nodes) if (!seen.has(n.id)) order.push(n.id);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const shots: string[] = [];
  for (const id of order) {
    const n = byId.get(id);
    if (n && n.kind !== "start" && !shots.includes(n.shot)) shots.push(n.shot);
  }
  return shots;
}

/** 本线的经过与地点:分镜简介(没有就用意图、标题),拍描述里提到的地点按第一次出现排 */
export function lineContext(graph: Graph, shots: Shot[], codex: EntityCard[]): Pick<BackdropPromptInput, "summaries" | "scenes"> {
  const byId = new Map(shots.map((s) => [s.id, s]));
  return contextOf(lineShotOrder(graph).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), codex);
}

/**
 * 本章的经过与地点(ADR-064 E7):归这一章的分镜,按各条线从开始往后的顺序排(线按传入顺序,
 * 不在任何线上的放最后),取法同 lineContext。
 */
export function chapterContext(graphs: Graph[], shots: Shot[], codex: EntityCard[], chapterId: string): Pick<BackdropPromptInput, "summaries" | "scenes"> {
  const mine = shots.filter((s) => s.chapter === chapterId);
  const byId = new Map(mine.map((s) => [s.id, s]));
  const order = [...new Set([...graphs.flatMap(lineShotOrder), ...mine.map((s) => s.id)])];
  return contextOf(order.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), codex);
}

function contextOf(ordered: Shot[], codex: EntityCard[]): Pick<BackdropPromptInput, "summaries" | "scenes"> {
  const summaries = ordered.map((s) => s.summary || s.intent || s.title || "").filter(Boolean).slice(0, 8);
  const text = ordered.flatMap((s) => s.beats.map((b) => b.description)).join("\n");
  const scenes = codex
    .filter((c) => c.type === "scene" && text.includes(c.name))
    .sort((a, b) => text.indexOf(a.name) - text.indexOf(b.name))
    .map((c) => ({ name: c.name, visual: c.visual.prompt }));
  return { summaries, scenes };
}

const clip = (text: string | null | undefined, max: number) => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

const SHAPE: Record<BackdropOrientation, string> = {
  landscape: `超宽横幅全景长卷(${BACKDROP_SIZE.landscape.width}×${BACKDROP_SIZE.landscape.height}),远景,地平线在下三分之一;画面中间一条横向区域开阔、平静、留白(薄雾、平原或水面),方便在上面摆放剧情节点。`,
  portrait: `竖幅长卷(${BACKDROP_SIZE.portrait.width}×${BACKDROP_SIZE.portrait.height}),远景,主要景物在下三分之一;中间一条竖向区域开阔、平静、留白(天空或薄雾),方便在上面摆放剧情节点。`,
};

export function backdropPrompt(input: BackdropPromptInput): string {
  const scenes = input.scenes
    .slice(0, 4)
    .map((s) => (clip(s.visual, 80) ? `${s.name}(${clip(s.visual, 80)})` : s.name))
    .join(";");
  const { subject } = input;
  const chapter = subject.kind === "chapter";
  const parts = [
    chapter
      ? `为互动影游《${clip(input.title, 60)}》的第 ${subject.index + 1} 章「${clip(subject.title, 40)}」画一幅剧情回廊的背景。`
      : `为互动影游《${clip(input.title, 60)}》的剧情线「${clip(subject.title, 40)}」画一幅剧情回廊的背景。`,
    SHAPE[input.orientation],
    clip(input.stylePrompt, 300) && `画风:${clip(input.stylePrompt, 300)}`,
    clip(input.synopsis, 200) && `故事:${clip(input.synopsis, 200)}`,
    chapter && clip(subject.epigraph, 120) && `本章题记:${clip(subject.epigraph, 120)}`,
    input.summaries.length > 0 && `${chapter ? "这一章的经过" : "这条线的经过"}:${clip(input.summaries.map((s) => clip(s, 80)).filter(Boolean).join(";"), 400)}`,
    scenes && `主要地点:${clip(scenes, 400)}`,
    clip(input.note, 200) && `作者补充:${clip(input.note, 200)}`,
    "整体低对比、偏暗、色调统一,像一幅安静的远景背景画,不抢前景内容。",
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  const tail = `\n${BACKDROP_PROMPT_GUARD}`;
  return `${parts.join("\n").slice(0, BACKDROP_PROMPT_LIMIT - tail.length).trimEnd()}${tail}`;
}
