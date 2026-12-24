/**
 * 选配音音色(ADR-095):voice_list 看谁在说话、现在用什么音色、能选哪些;voice_set 一次给很多个人物和旁白选好,暂存进改动集。
 * - 人物的音色在设定条目上(audio.voice),旁白的在作品信息上(meta.narratorVoice),两样都是带供应商前缀的音色 id(ADR-058);
 *   给模型看和卡片上写的都是音色的中文名,模型用中文名点,这里换成 id。
 * - 音色表按作品的原文语言给(ADR-074:中文音色念英文效果差);译文的配音音色在翻译页选,不归这里。
 * - 早期作品的 audio.voice 是一句描述(如「低沉沙哑,语速慢」),当作没选,描述给模型参考。
 * - 选音色只是设置,不花点数;已经配好的台词还是原来的声音,要重新配音才换,卡片上写明有几句。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { DEFAULT_SOURCE_LANG, ENTITY_FACT_FIELDS, MINIMAX_VOICES, parseVoiceRef, voicesForLang, type VoiceOption } from "@actiwave/dsl";
import { VOICE_FIELD } from "./codex-ops";
import type { WorkCopy } from "./changeset";
import { characterOrThrow, type EditContext } from "./edit-refs";
import { codexSet, projectSet, type EditPlan, type EditTool } from "./edit-tools";
import { candidates, clip } from "./format";
import { langName } from "./l10n";
import type { ReadTool, WorkView } from "./read-tools";
import { NARRATOR } from "./search";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";
import { countsOf, lineCounts, NO_LINES, refOf, speakerName, voiceLabel } from "./voice-names";

// ---------- voice_list ----------

export const VoiceListInput = z.object({}).strict();

export const voiceListSpec: ToolSpec<z.infer<typeof VoiceListInput>> = {
  name: "voice_list",
  label: "看配音音色",
  tier: "read",
  description:
    "列出旁白和每个人物现在的配音音色(null = 还没选)、有几句台词(lines)、其中几句已经配好音(dubbed)、人设摘要,以及这部作品能选的全部音色。选音色之前先用它,一次就够,不用再逐个读设定。" +
    "noCard 是台词里出现、但设定里没有人物条目的说话人:没有条目就没法选音色,先告诉用户,要的话用 codex_edit 新建人物。",
  input: VoiceListInput,
};

function currentVoice(raw: string | undefined): { voice: string | null; oldNote?: string } {
  if (!raw) return { voice: null };
  return parseVoiceRef(raw) ? { voice: voiceLabel(raw) } : { voice: null, oldNote: raw };
}

export function voiceList(_input: z.infer<typeof VoiceListInput>, view: WorkView & Pick<WorkCopy, "sourceLang">): ToolOutput {
  const { project } = view;
  const lang = view.sourceLang ?? DEFAULT_SOURCE_LANG;
  const counts = lineCounts(project);
  const characters = project.codex.filter((c) => c.type === "character");
  const known = new Set([NARRATOR, ...characters.flatMap((c) => [c.name, c.id])]);
  const noCard = [...counts].filter(([who]) => !known.has(who)).map(([who, n]) => ({ who, lines: n.lines }));
  const groups = new Map<string, string[]>();
  for (const v of voicesForLang(lang)) groups.set(v.group, [...(groups.get(v.group) ?? []), v.label]);
  const unset = characters.filter((c) => !parseVoiceRef(c.audio?.voice)).length;
  const out = {
    language: langName(lang),
    narrator: { who: NARRATOR, ...(counts.get(NARRATOR) ?? NO_LINES), ...currentVoice(project.meta.narratorVoice) },
    characters: characters.map((c) => {
      const facts = ENTITY_FACT_FIELDS.character.flatMap((f) => (c.text?.[f.key] ? [`${f.label}:${clip(c.text[f.key]!, 60)}`] : []));
      return { who: c.name, ...countsOf(counts, c), ...currentVoice(c.audio?.voice), profile: clip(c.profile, 240), ...(facts.length ? { facts: facts.join(";") } : {}) };
    }),
    ...(noCard.length ? { noCard } : {}),
    voices: Object.fromEntries(groups),
  };
  return {
    text: JSON.stringify(out),
    summary: `看了配音音色:${characters.length} 个人物${unset ? `,${unset} 个还没选` : ",都选过了"}`,
    details: { characters: characters.length, unset },
  };
}

// ---------- voice_set ----------

export const VoiceSetInput = z.object({
  voices: z.array(z.object({
    who: z.string().min(1).max(100).describe("人物的名字或 id;旁白写「旁白」"),
    voice: z.string().min(1).max(100).nullable().describe("音色的名字,照 voice_list 的 voices 写(如「温润男声」);null = 清掉不用"),
  }).strict()).min(1).max(100).describe("一次把要选的全部列上"),
}).strict();

export const voiceSetSpec: ToolSpec<z.infer<typeof VoiceSetInput>> = {
  name: "voice_set",
  label: "选配音音色",
  tier: "stage",
  description:
    "给人物和旁白选配音音色,一次可以给很多个。先用 voice_list 看谁还没选、能选哪些,再按年龄、性别、性格和口吻挑;戏份多的人物之间不要撞音色,已经选过的除非用户要换就不动。" +
    "选音色不花点数;修改只进暂存区,这一轮结束后用户在改动卡片上可以逐个试听,确认后才写进作品。要给台词生成配音,等用户应用之后再用 media_generate。",
  input: VoiceSetInput,
};

function voiceOrThrow(name: string, lang: string): string {
  const key = name.trim();
  const own = voicesForLang(lang);
  // 别的语言的音色念原文效果差:只认写明 id 的,不按名字认
  const byId = (v: VoiceOption) => v.id === key || refOf(v) === key;
  const hit = own.find((v) => v.label === key || v.name === key || voiceLabel(refOf(v)) === key) ?? MINIMAX_VOICES.find(byId);
  if (!hit) throw new ToolInputError(`没有音色「${name}」。能选的有:${candidates(own.map((v) => v.label), 60)}。`);
  return refOf(hit);
}

function voiceSetPlan(input: z.infer<typeof VoiceSetInput>, ctx: EditContext): EditPlan {
  const { project } = ctx.work;
  const lang = ctx.work.sourceLang ?? DEFAULT_SOURCE_LANG;
  const seen = new Set<string>();
  const drafts: EditPlan["drafts"] = [];
  /** 改完之后每个音色被谁用着:撞了就提醒模型 */
  const using = new Map(project.codex.flatMap((c) => (parseVoiceRef(c.audio?.voice) ? [[c.name, c.audio!.voice!] as const] : [])));
  for (const item of input.voices) {
    const ref = item.voice === null ? undefined : voiceOrThrow(item.voice, lang);
    const narrator = speakerName(item.who) === NARRATOR;
    const card = narrator ? undefined : characterOrThrow(project, speakerName(item.who));
    const key = card?.id ?? NARRATOR;
    if (seen.has(key)) throw new ToolInputError(`「${item.who}」写了两次,每个人只写一次。`);
    seen.add(key);
    if (!card) {
      const op = projectSet(project, { kind: "project" }, "narratorVoice", ref);
      if (op) drafts.push({ res: "project", ops: [op] });
      continue;
    }
    const op = codexSet(card, VOICE_FIELD, ref);
    if (op) drafts.push({ res: "codex", ops: [op] });
    if (ref) using.set(card.name, ref);
    else using.delete(card.name);
  }
  const sharers = new Map<string, string[]>();
  for (const [name, ref] of using) sharers.set(ref, [...(sharers.get(ref) ?? []), name]);
  const clash = [...sharers].filter(([, names]) => names.length > 1).map(([ref, names]) => `${names.join("、")}都用「${voiceLabel(ref)}」`);
  return { drafts, ...(clash.length ? { note: `有人物用了同一个音色:${clash.join(";")}。戏份多的人物最好错开,龙套可以共用。` } : {}) };
}

export const VOICE_READ_TOOLS: ReadTool[] = [{ spec: voiceListSpec, run: voiceList }];
export const VOICE_EDIT_TOOLS: EditTool[] = [{ spec: voiceSetSpec, plan: voiceSetPlan } as EditTool];
