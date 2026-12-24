/**
 * 音色的名字和说话人的台词数(ADR-095):选音色的工具(dubbing.ts)和改动卡片(describe.ts)共用。
 */
import { DEFAULT_SOURCE_LANG, MINIMAX_VOICES, parseVoiceRef, type EntityCard, type Project, type VoiceOption } from "@actiwave/dsl";
import { langName } from "./l10n";
import { NARRATOR } from "./search";

export const refOf = (v: VoiceOption) => `minimax:${v.id}`;
export const speakerName = (s: string) => s.replace(/^@/, "").trim();

/** 音色 id → 卡片上写的名字「男声 · 温润男声」,和设定页的音色选单一样;认不出的(描述文字、自定义音色)原样返回 */
export function voiceLabel(raw: string): string {
  const ref = parseVoiceRef(raw);
  if (!ref) return raw;
  const hit = MINIMAX_VOICES.find((v) => v.id === ref.voiceId);
  return hit ? `${hit.lang === DEFAULT_SOURCE_LANG ? "" : `${langName(hit.lang)} · `}${hit.group} · ${hit.label}` : ref.voiceId;
}

/** 每个说话人有几句台词、几句已经配好(按说话人写的名字或 id) */
export function lineCounts(project: Project): Map<string, { lines: number; dubbed: number }> {
  const out = new Map<string, { lines: number; dubbed: number }>();
  for (const shot of project.shots) {
    for (const beat of shot.beats) {
      for (const l of beat.dialogue) {
        const key = speakerName(l.speaker);
        const n = out.get(key) ?? { lines: 0, dubbed: 0 };
        out.set(key, { lines: n.lines + 1, dubbed: n.dubbed + (l.voice && l.voice.text === l.text ? 1 : 0) });
      }
    }
  }
  return out;
}

/** 没有台词的说话人 */
export const NO_LINES = { lines: 0, dubbed: 0 };

/** 一个人物的台词数:说话人写名字的和写 id 的都算 */
export function countsOf(counts: ReturnType<typeof lineCounts>, card: Pick<EntityCard, "id" | "name">) {
  const a = counts.get(card.name) ?? NO_LINES;
  const b = card.id === card.name ? NO_LINES : counts.get(card.id) ?? NO_LINES;
  return { lines: a.lines + b.lines, dubbed: a.dubbed + b.dubbed };
}

/** 换音色的那一项在卡片上的说明:已经配好的几句不会跟着换。who 不给 = 旁白 */
export function dubbedNote(project: Project, card?: Pick<EntityCard, "id" | "name">): string | undefined {
  const counts = lineCounts(project);
  const n = (card ? countsOf(counts, card) : counts.get(NARRATOR) ?? NO_LINES).dubbed;
  return n ? `已经配好的 ${n} 句还是原来的声音,重新配音后才换` : undefined;
}
