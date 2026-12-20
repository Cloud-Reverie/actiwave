/**
 * work_search 的检索(纯函数):按关键词或说话人在作品里找,返回位置和一段原文。
 * 旁白是说话人为「旁白」的台词;不区分大小写,按字面子串匹配。
 */
import type { Project } from "@actiwave/dsl";

export const SEARCH_KINDS = ["dialogue", "narration", "description", "choice", "shot", "codex"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const NARRATOR = "旁白";

export interface SearchHit {
  kind: SearchKind;
  /** 分镜命中:分镜 id 和标题;设定命中:条目 id 和名称 */
  shot?: { id: string; title: string };
  /** 第几拍(从 1 起)和拍 id */
  beat?: number;
  beatId?: string;
  /** 台词 id */
  lineId?: string;
  speaker?: string;
  /** 命中的字段(设定、分镜信息里是哪一项) */
  field?: string;
  entity?: { id: string; name: string };
  snippet: string;
}

export interface SearchOptions {
  query: string;
  kinds?: readonly SearchKind[];
  /** 说话人的名字(已解析好);给了只看这个人说的台词 */
  speaker?: string;
  limit: number;
  offset: number;
}

const SNIPPET_RADIUS = 30;

/** 截一段命中附近的原文;没给关键词时截开头 */
function snippet(text: string, needle: string): string {
  const chars = [...text];
  if (!needle) return chars.length > SNIPPET_RADIUS * 2 ? `${chars.slice(0, SNIPPET_RADIUS * 2).join("")}…` : text;
  const at = text.toLowerCase().indexOf(needle);
  const start = Math.max(0, [...text.slice(0, at)].length - SNIPPET_RADIUS);
  const end = Math.min(chars.length, start + [...needle].length + SNIPPET_RADIUS * 2);
  return `${start > 0 ? "…" : ""}${chars.slice(start, end).join("")}${end < chars.length ? "…" : ""}`;
}

export function searchWork(project: Project, opts: SearchOptions): { hits: SearchHit[]; total: number } {
  const needle = opts.query.trim().toLowerCase();
  const kinds = new Set<SearchKind>(opts.kinds?.length ? opts.kinds : SEARCH_KINDS);
  const matches = (text: string | undefined) => !!text && (!needle || text.toLowerCase().includes(needle));
  const all: SearchHit[] = [];
  const speakerOnly = opts.speaker !== undefined;

  for (const shot of project.shots) {
    const where = { id: shot.id, title: shot.title ?? "" };
    if (!speakerOnly && kinds.has("shot")) {
      for (const [field, text] of [["title", shot.title], ["intent", shot.intent], ["summary", shot.summary]] as const) {
        if (needle && matches(text)) all.push({ kind: "shot", shot: where, field, snippet: snippet(text!, needle) });
      }
    }
    shot.beats.forEach((beat, i) => {
      const at = { shot: where, beat: i + 1, beatId: beat.id };
      if (!speakerOnly && kinds.has("description") && needle && matches(beat.description)) {
        all.push({ kind: "description", ...at, snippet: snippet(beat.description, needle) });
      }
      for (const line of beat.dialogue) {
        const narration = line.speaker === NARRATOR;
        const kind: SearchKind = narration ? "narration" : "dialogue";
        if (!kinds.has(kind)) continue;
        if (speakerOnly && line.speaker !== opts.speaker) continue;
        if (!matches(line.text)) continue;
        all.push({ kind, ...at, lineId: line.id, speaker: line.speaker, snippet: snippet(line.text, needle) });
      }
    });
    if (!speakerOnly && kinds.has("choice") && needle) {
      const beatNo = new Map(shot.beats.map((b, i) => [b.id, i + 1]));
      for (const card of shot.choices) {
        const at = { shot: where, beat: beatNo.get(card.anchorBeat), beatId: card.anchorBeat };
        if (matches(card.narration)) all.push({ kind: "choice", ...at, field: `choice:${card.id}`, snippet: snippet(card.narration, needle) });
        for (const o of card.options) {
          if (matches(o.label)) all.push({ kind: "choice", ...at, field: `option:${o.id}`, snippet: snippet(o.label, needle) });
        }
      }
    }
  }

  if (!speakerOnly && kinds.has("codex") && needle) {
    for (const card of project.codex) {
      const entity = { id: card.id, name: card.name };
      const fields: Array<[string, string | undefined]> = [
        ["name", card.name],
        ["profile", card.profile],
        ...Object.entries(card.text ?? {}).map(([k, v]) => [`text.${k}`, v] as [string, string]),
        ["aliases", (card.player?.aliases ?? []).join("、")],
        ["bio", card.player?.bio],
      ];
      for (const [field, text] of fields) {
        if (matches(text)) all.push({ kind: "codex", entity, field, snippet: snippet(text!, needle) });
      }
    }
  }

  return { hits: all.slice(opts.offset, opts.offset + opts.limit), total: all.length };
}
