/**
 * 提示词现拼(ADR-026,第 2A 期起在共享包里):拍的剧本字段 + 作品画风 + @ 设定的外貌摘要 → 分段文本。
 * 前端算预览、服务端算请求,用的是这同一份代码(方案「数据放在哪里 · 存取规则」)。
 * 分段命名对齐 LibTV 契约(镜头规格/画面内容/光影氛围/运镜/声音/视觉风格)。
 * 纯函数零 IO:AI 写的模式以 segments 为输入(见 server 的 shot.beat.videoprompt skill)。
 */
import { entityFactsLine, type Beat, type BoardNode, type EntityCard } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";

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
  /** 分段(模板模式 join 成文;AI 模式作 skill 变量) */
  segments: {
    spec: string;
    scene: string;
    lighting: string;
    camera: string;
    audio: string;
    style: string;
  };
  /** join 后的完整模板文本(shotPrompt 与 motionPrompt 同文) */
  text: string;
  /** 提示但不阻塞:悬空 @ / 时长偏长 */
  warnings: string[];
}

export function assembleBeatVideoPrompt(input: BeatVideoPromptInput): BeatVideoPromptResult {
  const { stylePrompt, beat, entities } = input;
  const warnings: string[] = [];
  const byToken = new Map<string, PromptEntity>();
  for (const e of entities) {
    byToken.set(e.name, e);
    byToken.set(e.id, e);
  }

  // @名 → 名(视觉摘要);视频模型不认识 @ 语法,悬空引用(实体不存在)保留原词并警告
  const replaceMentions = (text: string): string =>
    text.replace(/@([^\s@,,。;:!?()【】""''\n\r]+)/g, (raw, token: string) => {
      const hit = byToken.get(token);
      if (!hit) {
        const w = `@${token} 未匹配到实体卡,原样保留`;
        if (!warnings.includes(w)) warnings.push(w);
        return raw;
      }
      const summary = visualSummaryOf(hit);
      return summary ? `${hit.name}(${summary})` : hit.name;
    });

  const seconds = Math.round(beat.durationMs / 100) / 10;
  const spec = `镜头规格:${beat.shotSize},${seconds}秒。`;
  const scene = beat.description.trim() ? `画面内容:${replaceMentions(beat.description.trim())}` : "";
  const lighting = beat.lighting.trim() ? `光影氛围:${beat.lighting.trim()}` : "";
  const moveNote = beat.cameraMoveNote?.trim();
  const camera = `运镜:${CAMERA_MOVE_PHRASES[beat.cameraMove] ?? beat.cameraMove}${moveNote ? `,${moveNote}` : ""}。`;
  const soundParts: string[] = [];
  for (const line of beat.dialogue) {
    soundParts.push(`${line.speaker}:「${line.text}」`);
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

/**
 * 拍的视频提示词。写过的(第 2B 期换成新形状之前是旧形状的 motionPrompt)原样用;
 * 没写过或写的是空的,跟随剧本现拼。
 */
export function beatVideoPromptOf(beat: Beat, ctx: PromptContext): ResolvedPrompt {
  const written = beat.videoprompt?.motionPrompt?.trim();
  if (written) return { text: written, follows: false, warnings: [] };
  const assembled = assembleBeatVideoPrompt({ stylePrompt: ctx.stylePrompt, beat, entities: ctx.entities });
  return { text: assembled.text, follows: true, warnings: assembled.warnings };
}

/** 画「这一拍结束时」的 AI 图片节点,现拼时在最前面说明画面时刻 */
export const FRAME_END_MOMENT = "画面时刻:这一拍结束时的画面。";

/**
 * AI 图片节点的画面提示词:写过的原样用;没写过时跟随归属的那一拍现拼(内容和拍的视频提示词同一份清单,
 * 画结束时的画面时前面多一句画面时刻)。没写过又没有归属的节点没有剧本可跟随,返回 undefined。
 */
export function nodeImagePromptOf(doc: ShotDoc, node: BoardNode, ctx: PromptContext): ResolvedPrompt | undefined {
  if (node.kind !== "imageAi") return undefined;
  const written = node.prompt?.text.trim();
  if (written) return { text: written, follows: false, warnings: [] };
  const owner = node.owner;
  const beat = owner ? doc.beats.find((b) => b.id === owner.beatId) : undefined;
  if (!owner || !beat) return undefined;
  const assembled = assembleBeatVideoPrompt({ stylePrompt: ctx.stylePrompt, beat, entities: ctx.entities });
  const text = owner.when === "end" ? `${FRAME_END_MOMENT}\n\n${assembled.text}` : assembled.text;
  return { text, follows: true, warnings: assembled.warnings };
}
