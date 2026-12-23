/**
 * 提示词(修订 ADR-026):跟随剧本的现拼、AI 写提示词读的内容、判断「剧本已改」的指纹,都在这一个文件里。
 * - 现拼:拍的剧本字段 + 作品画风 + @ 设定的外貌摘要 → 分段文本。前端算预览、服务端算请求,用的是这同一份代码。
 *   分段命名对齐 LibTV 契约(镜头规格/画面内容/光影氛围/运镜/声音/视觉风格)。
 * - 吃哪些信息由字段登记的 feeds 决定(fields.ts):现拼只用 both,AI 写和指纹 both、ai 都用。
 * - 指纹(sourceHash)只由服务端在写入 AI 写的提示词时记下;页面用同一份算法算现在的,比较后标「剧本已改」,自己不写指纹。
 * 纯函数零 IO。
 */
import { entityFactsLine, extractMentions, type Beat, type BoardNode, type EntityCard, type GenPrompt, type PromptSourceHash } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { FIELDS, type PromptFeed, type TargetKind } from "./fields";

/** 运镜枚举 → 导演短语(受控词表是单字动词,视频模型需要动词化描述;代码单源) */
const CAMERA_MOVE_PHRASES: Record<string, string> = {
  固定: "镜头固定不动",
  推: "镜头缓缓推近",
  拉: "镜头缓缓拉远",
  摇: "镜头左右摇摄",
  移: "镜头平稳横移",
  跟: "镜头跟随主体运动",
  升降: "镜头垂直升降",
  环绕: "镜头环绕主体运动",
  手持: "手持镜头,带自然晃动",
};

/** 单字段视觉摘要:结构化字段里进画面的几项 + profile 截 150 + visual.prompt 截 200(模板纪律:截断不吞首尾信息) */
function visualSummaryOf(card: PromptEntity): string {
  const parts = [
    entityFactsLine(card, { visualOnly: true }),
    card.profile.trim().slice(0, 150),
    card.visual.prompt.trim().slice(0, 200),
  ].filter(Boolean);
  return parts.join(";");
}

/** 现拼要读的设定字段(服务端是整张设定卡,网页从设定列表映射过来) */
export type PromptEntity = Pick<EntityCard, "id" | "name" | "type" | "profile" | "text"> & { visual: Pick<EntityCard["visual"], "prompt"> };

export interface BeatVideoPromptInput {
  stylePrompt: string;
  beat: Beat;
  /** 本作品的设定(@ 解析用;名字或标识精确匹配,与编辑器 extractMentions 同源) */
  entities: readonly PromptEntity[];
}

export interface BeatVideoPromptResult {
  /** 分段(跟随剧本时 join 成文) */
  segments: {
    spec: string;
    scene: string;
    lighting: string;
    camera: string;
    audio: string;
    style: string;
  };
  /** join 后的完整文本(跟随剧本时生成用的就是它) */
  text: string;
  /** 提示但不阻塞:悬空 @ / 时长偏长 */
  warnings: string[];
}

/**
 * @名 → 名(视觉摘要):模型不认识 @ 语法。现拼和写过的提示词(发送时)都这样换;
 * 悬空引用(设定不存在)保留原词,警告追加进 warnings(同一条只记一次)。
 */
export function expandPromptMentions(text: string, entities: readonly PromptEntity[], warnings: string[] = []): { text: string; warnings: string[] } {
  const byToken = new Map<string, PromptEntity>();
  for (const e of entities) {
    byToken.set(e.name, e);
    byToken.set(e.id, e);
  }
  const out = text.replace(/@([^\s@,,。;:!?()【】""''\n\r]+)/g, (raw, token: string) => {
    const hit = byToken.get(token);
    if (!hit) {
      const w = `@${token} 未匹配到实体卡,原样保留`;
      if (!warnings.includes(w)) warnings.push(w);
      return raw;
    }
    const summary = visualSummaryOf(hit);
    return summary ? `${hit.name}(${summary})` : hit.name;
  });
  return { text: out, warnings };
}

/**
 * @名 → 名(不带外貌摘要):给 AI 写提示词读的画面内容和上一拍用。设定的外貌另有一份名单(rosterOf),
 * 这里再带一遍只会把同一段话重复几次;没匹配到的照原样留着。
 */
function nameMentions(text: string, entities: readonly PromptEntity[]): string {
  const byToken = new Map<string, PromptEntity>();
  for (const e of entities) {
    byToken.set(e.name, e);
    byToken.set(e.id, e);
  }
  return text.replace(/@([^\s@,,。;:!?()【】""''\n\r]+)/g, (raw, token: string) => byToken.get(token)?.name ?? raw);
}

/**
 * AI 写提示词读的设定名单:一张设定一条,外观(进画面的结构化字段 + 外观描述)和设定(简介)分开两行。
 * 简介里常是身份、经历这类画不出来的话,混在一段里模型会把它们当外形抄进提示词;分开标明后只拿来理解人物。
 */
function rosterOf(cards: readonly PromptEntity[]): string {
  return cards
    .map((e) => {
      const look = [entityFactsLine(e, { visualOnly: true }), e.visual.prompt.trim().slice(0, 200)].filter(Boolean).join(";");
      const profile = e.profile.trim().slice(0, 150);
      return [
        `- ${e.name}(${TYPE_LABEL[e.type]})`,
        `  外观:${look || "(没填外观描述,从设定里取看得见的部分)"}`,
        ...(profile ? [`  设定(只用来理解,画不出来的不写进提示词):${profile}`] : []),
      ].join("\n");
    })
    .join("\n");
}

/** 台词加「」;创作者自己已经用「」括起来的不再套一层(否则成了「「…」」) */
function quoteLine(text: string): string {
  const t = text.trim();
  return t.startsWith("「") && t.endsWith("」") ? t : `「${t}」`;
}

export function assembleBeatVideoPrompt(input: BeatVideoPromptInput): BeatVideoPromptResult {
  const { stylePrompt, beat, entities } = input;
  const warnings: string[] = [];
  const replaceMentions = (text: string): string => expandPromptMentions(text, entities, warnings).text;

  const seconds = Math.round(beat.durationMs / 100) / 10;
  const spec = `镜头规格:${beat.shotSize},${seconds}秒。`;
  const scene = beat.description.trim() ? `画面内容:${replaceMentions(beat.description.trim())}` : "";
  const lighting = beat.lighting.trim() ? `光影氛围:${beat.lighting.trim()}` : "";
  const moveNote = beat.cameraMoveNote?.trim();
  const camera = `运镜:${CAMERA_MOVE_PHRASES[beat.cameraMove] ?? beat.cameraMove}${moveNote ? `,${moveNote}` : ""}。`;
  const soundParts: string[] = [];
  for (const line of beat.dialogue) {
    soundParts.push(`${line.speaker}:${quoteLine(line.text)}`);
  }
  if (beat.sfx.trim()) soundParts.push(beat.sfx.trim());
  const audio = soundParts.length > 0 ? `声音:${soundParts.join(";")}` : "";
  const style = stylePrompt.trim() ? `视觉风格:${stylePrompt.trim()}` : "";

  if (beat.durationMs > 15_000) {
    warnings.push(`时长 ${seconds} 秒偏长,常见视频模型单段上限 5~10 秒,建议拆拍`);
  }

  const segments = { spec, scene, lighting, camera, audio, style };
  const text = [spec, scene, lighting, camera, audio, style].filter(Boolean).join("\n\n");
  return { segments, text, warnings };
}

/** 前一拍摘要(AI 模式跨拍连续性上下文):同镜取上一拍;本镜首拍返回空串(skill 变量兜底) */
export function prevBeatSummaryOf(beats: Beat[], index: number): string {
  if (index <= 0) return "";
  const prev = beats[index - 1];
  if (!prev) return "";
  const desc = prev.description.trim().slice(0, 300);
  return desc ? `第 ${index} 拍:${desc}` : "";
}

/** 现拼时作品这边的输入 */
export interface PromptContext {
  stylePrompt: string;
  entities: readonly PromptEntity[];
}

/** 一段要发出去的提示词:写过的用写过的,没写过的跟随剧本现拼 */
export interface ResolvedPrompt {
  text: string;
  /** true = 跟随剧本现拼的 */
  follows: boolean;
  warnings: string[];
}

/** 拍的视频提示词:AI 写的或自己写的照文字用(@ 换成名字加外貌摘要);没写过(跟随剧本)现拼 */
export function beatVideoPromptOf(beat: Beat, ctx: PromptContext): ResolvedPrompt {
  const written = beat.videoprompt?.text.trim();
  if (written) return { ...expandPromptMentions(written, ctx.entities), follows: false };
  const assembled = assembleBeatVideoPrompt({ stylePrompt: ctx.stylePrompt, beat, entities: ctx.entities });
  return { text: assembled.text, follows: true, warnings: assembled.warnings };
}

/** 画「这一拍结束时」的 AI 图片节点,现拼时在最前面说明画面时刻 */
export const FRAME_END_MOMENT = "画面时刻:这一拍结束时的画面。";

/**
 * 拍的画面提示词(AI 图片节点跟随剧本时用):一张定格画面画不出声音和镜头运动,只取看得见的几段:
 * 镜头规格(不带秒数)、画面内容、光影氛围、视觉风格;不带台词、音效和运镜。
 * 台词原文和这类说明会被擅长写字的出图模型(MiniMax-H3-Image)当成字幕画进画面(P-90);AI 写的画面提示词也不写对白。
 */
export function assembleBeatImagePrompt(input: BeatVideoPromptInput): { text: string; warnings: string[] } {
  const { stylePrompt, beat, entities } = input;
  const warnings: string[] = [];
  const description = beat.description.trim();
  const scene = description ? `画面内容:${expandPromptMentions(description, entities, warnings).text}` : "";
  const lighting = beat.lighting.trim() ? `光影氛围:${beat.lighting.trim()}` : "";
  const style = stylePrompt.trim() ? `视觉风格:${stylePrompt.trim()}` : "";
  const text = [`镜头规格:${beat.shotSize}。`, scene, lighting, style].filter(Boolean).join("\n\n");
  return { text, warnings };
}

/**
 * AI 图片节点的画面提示词:写过的照文字用(@ 同样展开);没写过时跟随归属的那一拍现拼(只取看得见的几段,
 * 见 assembleBeatImagePrompt;画结束时的画面时前面多一句画面时刻)。没写过又没有归属的节点没有剧本可跟随,返回 undefined。
 */
export function nodeImagePromptOf(doc: ShotDoc, node: BoardNode, ctx: PromptContext): ResolvedPrompt | undefined {
  if (node.kind !== "imageAi") return undefined;
  const written = node.prompt?.text.trim();
  if (written) return { ...expandPromptMentions(written, ctx.entities), follows: false };
  const owner = node.owner;
  const beat = owner ? doc.beats.find((b) => b.id === owner.beatId) : undefined;
  if (!owner || !beat) return undefined;
  const assembled = assembleBeatImagePrompt({ stylePrompt: ctx.stylePrompt, beat, entities: ctx.entities });
  const text = owner.when === "end" ? `${FRAME_END_MOMENT}\n\n${assembled.text}` : assembled.text;
  return { text, follows: true, warnings: assembled.warnings };
}

// ---------- AI 写提示词读的内容与指纹 ----------

/** 「剧本已改」按这几类比,标黄时说出是哪一类变了 */
export const PROMPT_SOURCE_LABELS = { beat: "本拍", shot: "导演意图", prev: "上一拍", style: "画风", entities: "人物设定" } as const;
export type PromptSourceKind = keyof typeof PROMPT_SOURCE_LABELS;
const SOURCE_KINDS = Object.keys(PROMPT_SOURCE_LABELS) as PromptSourceKind[];

const fed = (target: TargetKind, feeds: readonly PromptFeed[]) => FIELDS[target].filter((f) => f.feeds && feeds.includes(f.feeds)).map((f) => f.field);

/** 按字段名取值,结局信息这种小对象用一层点分(ending.tone) */
function valueAt(obj: unknown, field: string): unknown {
  let cur: unknown = obj;
  for (const key of field.split(".")) cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[key] : undefined;
  return cur === undefined ? null : cur;
}

/** 这一拍 @ 到的设定(情节、说话人、台词里的 @;名字或标识精确匹配),按名字排,和顺序无关 */
function mentionedEntities(beat: Beat, entities: readonly PromptEntity[]): PromptEntity[] {
  const tokens = new Set([
    ...extractMentions(beat.description),
    ...beat.dialogue.flatMap((d) => [...extractMentions(d.speaker), ...extractMentions(d.text)]),
  ]);
  return entities.filter((e) => tokens.has(e.name) || tokens.has(e.id)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * AI 写提示词时读到的内容,按来源分组成文本(指纹就是对它们求的)。
 * beat = 本拍所有喂给提示词的字段和台词;shot = 只给 AI 的分镜字段(导演意图、结局基调);
 * prev = 上一拍的情节(本镜第一拍没有);style = 作品画风;entities = @ 到的设定的外貌摘要。
 */
export function promptSourcesOf(doc: ShotDoc, beatId: string, ctx: PromptContext): Record<PromptSourceKind, string | undefined> | undefined {
  const index = doc.beats.findIndex((b) => b.id === beatId);
  const beat = doc.beats[index];
  if (!beat) return undefined;
  const all: PromptFeed[] = ["both", "ai"];
  const beatPart = {
    beat: fed("beat", all).map((f) => valueAt(beat, f)),
    lines: beat.dialogue.map((l) => fed("line", all).map((f) => valueAt(l, f))),
  };
  const prev = index > 0 ? doc.beats[index - 1] : undefined;
  return {
    beat: JSON.stringify(beatPart),
    shot: JSON.stringify(fed("shot", ["ai"]).map((f) => valueAt(doc, f))),
    prev: prev ? JSON.stringify(prev.description) : undefined,
    style: JSON.stringify(ctx.stylePrompt),
    entities: JSON.stringify(mentionedEntities(beat, ctx.entities).map((e) => [e.name, visualSummaryOf(e)])),
  };
}

/** 文本指纹(cyrb53,53 位,十六进制):只用来判断变没变,不涉及安全 */
export function textFingerprint(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** 这一拍现在的指纹(服务端写入 AI 写的提示词时记下它;页面用它比较) */
export function promptSourceHashOf(doc: ShotDoc, beatId: string, ctx: PromptContext): PromptSourceHash | undefined {
  const sources = promptSourcesOf(doc, beatId, ctx);
  if (!sources) return undefined;
  const out: Record<string, string> = {};
  for (const kind of SOURCE_KINDS) {
    const text = sources[kind];
    if (text !== undefined) out[kind] = textFingerprint(text);
  }
  return out as PromptSourceHash;
}

/**
 * AI 写的提示词之后剧本改了哪几类(「AI 写 · 剧本已改」)。自己写的、跟随剧本的、没有指纹的(迁移来的、导入和改编清空了的)
 * 都不标;归属的拍不在了也不标。beatId = 视频提示词所在的拍,或 AI 图片节点的归属。
 */
export function promptStaleSources(prompt: GenPrompt | undefined, doc: ShotDoc, beatId: string | undefined, ctx: PromptContext): PromptSourceKind[] {
  if (prompt?.src !== "ai" || !prompt.sourceHash || !beatId) return [];
  const now = promptSourceHashOf(doc, beatId, ctx);
  if (!now) return [];
  const then = prompt.sourceHash as Record<string, string | undefined>;
  const current = now as Record<string, string | undefined>;
  return SOURCE_KINDS.filter((k) => then[k] !== current[k]);
}

/** AI 写提示词的 skill 读的变量(shot.beat.videoprompt 和 shot.beat.imageprompt 共用这一组,各自再加自己的) */
export interface PromptWriteVars {
  intent: string;
  tone: string;
  scene: string;
  lighting: string;
  camera: string;
  audio: string;
  style: string;
  duration: string;
  entities: string;
  prevBeat: string;
}

const TYPE_LABEL: Record<PromptEntity["type"], string> = { character: "角色", scene: "场景", item: "道具", custom: "设定" };
const TONE_LABEL: Record<string, string> = { good: "好结局", neutral: "中性结局", bad: "坏结局" };

/**
 * AI 写这一拍的提示词时读什么,以及读到的内容的指纹。指纹和变量出自同一份内容,
 * 所以「剧本已改」说的就是 AI 写的时候读到的那些字段。拍不在了返回 undefined。
 */
export function promptWriteInputOf(
  doc: ShotDoc,
  beatId: string,
  ctx: PromptContext,
): { vars: PromptWriteVars; sourceHash: PromptSourceHash; warnings: string[] } | undefined {
  const index = doc.beats.findIndex((b) => b.id === beatId);
  const beat = doc.beats[index];
  const sourceHash = promptSourceHashOf(doc, beatId, ctx);
  if (!beat || !sourceHash) return undefined;
  const assembled = assembleBeatVideoPrompt({ stylePrompt: ctx.stylePrompt, beat, entities: ctx.entities });
  const seconds = Math.round(beat.durationMs / 100) / 10;
  const roster = rosterOf(mentionedEntities(beat, ctx.entities));
  return {
    vars: {
      intent: doc.intent,
      tone: doc.ending?.tone ? TONE_LABEL[doc.ending.tone] ?? doc.ending.tone : "",
      // 画面内容和上一拍里的 @ 只换成名字:外貌在名单里给过一次,不在正文里再重复
      scene: nameMentions(beat.description.trim(), ctx.entities),
      lighting: assembled.segments.lighting.replace(/^光影氛围:/, ""),
      camera: `${beat.shotSize},${seconds}秒,${assembled.segments.camera.replace(/^运镜:|。$/g, "")}`,
      audio: assembled.segments.audio.replace(/^声音:/, ""),
      style: ctx.stylePrompt.trim(),
      duration: String(seconds),
      entities: roster,
      prevBeat: nameMentions(prevBeatSummaryOf(doc.beats, index), ctx.entities),
    },
    sourceHash,
    warnings: assembled.warnings,
  };
}
