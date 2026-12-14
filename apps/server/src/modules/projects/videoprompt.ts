/**
 * 拍级视频 prompt 聚合(ADR-026):Beat 8 列 + 项目画风 + @ 实体视觉摘要 → 双提示词文本。
 * 产物分段命名对齐 LibTV 契约(镜头规格/画面内容/光影氛围/运镜/声音/视觉风格);
 * 模板模式 shotPrompt=motionPrompt 同文(照 LibTV 自动拼接行为,快照自包含)。
 * 纯函数零 IO:AI 模式以 segments 为输入(见 llm/skills.ts 的 shot.beat.videoprompt)。
 */
import { entityFactsLine, extractMentions, type Beat, type EntityCard } from "@actiwave/dsl";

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
function visualSummaryOf(card: EntityCard): string {
  const parts = [
    entityFactsLine(card, { visualOnly: true }),
    card.profile.trim().slice(0, 150),
    card.visual.prompt.trim().slice(0, 200),
  ].filter(Boolean);
  return parts.join(";");
}

export interface BeatVideoPromptInput {
  stylePrompt: string;
  beat: Beat;
  /** 本镜实体卡(@ 解析用;name/slug 精确匹配,与编辑器 extractMentions 同源) */
  entities: EntityCard[];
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
  const byToken = new Map<string, EntityCard>();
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
