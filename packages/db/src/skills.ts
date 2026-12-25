/**
 * 技能清单(ADR-083):平台每项 AI 功能对应一个技能,清单在代码里,后台只配模型顺序、默认模型、创作者能否自选、参数和提示词。
 * server、agent、网页端共用(网页端经 @actiwave/api 再导出)。文本技能的提示词默认值和变量逻辑在 server 的 skills.ts,
 * 两边的文本技能键由单元测试对齐。
 */

export const SKILL_CATEGORIES = ["text", "image", "video", "voice", "assistant"] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const SKILL_CATEGORY_LABEL: Record<SkillCategory, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  voice: "配音",
  assistant: "小秘书",
};

/** 技能调用的模型模态(和 c_ai_models.modality 一致) */
export type SkillModality = "chat" | "image" | "video" | "audio";

export interface SkillCatalogEntry {
  key: string;
  /** 后台和任务里显示的名字 */
  label: string;
  category: SkillCategory;
  modality: SkillModality;
  /** 一句话:什么时候调用 */
  summary: string;
  /** 创作端有这个技能的模型选择器(拍的生成设置、AI 图片节点、设定图、写提示词) */
  creatorPick?: boolean;
  /**
   * 创作者的选择来自另一个技能的选择器:写画面提示词、写设定图提示词和写视频提示词共用作品里同一个「写提示词的模型」。
   * 点名的模型在这两个技能任一个的模型顺序里都算合规。
   */
  pickWith?: string;
  /** 后台可改提示词(文本技能和设定图) */
  prompt?: boolean;
  /** 还没有调用入口(小秘书上线前) */
  pending?: string;
}

export const SKILL_CATALOG: readonly SkillCatalogEntry[] = [
  // ---------- 文本 ----------
  { key: "shot.beat.videoprompt", label: "写视频提示词", category: "text", modality: "chat", prompt: true, creatorPick: true,
    summary: "在分镜的拍上点「写提示词」时调用：按分镜信息、画风和 @ 到的设定写发给视频模型的提示词" },
  { key: "shot.beat.imageprompt", label: "写画面提示词", category: "text", modality: "chat", prompt: true, creatorPick: true, pickWith: "shot.beat.videoprompt",
    summary: "在 AI 图片节点上点「写提示词」时调用：写一张定格画面的描述（首帧、尾帧）" },
  { key: "codex.entity.imageprompt", label: "写设定图提示词", category: "text", modality: "chat", prompt: true, creatorPick: true, pickWith: "shot.beat.videoprompt",
    summary: "在「人物与场景」的图片弹框里点「AI 写」时调用：按档案和画风写一张设定图的画面描述（定妆照、其他角度、定场图、本体图）" },
  { key: "codex.entity.character.profile.expand", label: "扩写人物简介", category: "text", modality: "chat", prompt: true,
    summary: "设定集人物卡：扩写简介（性格、口吻、外观要点）" },
  { key: "codex.entity.scene.profile.expand", label: "扩写场景简介", category: "text", modality: "chat", prompt: true,
    summary: "设定集场景卡：扩写简介（纯环境氛围，不出现人物）" },
  { key: "codex.entity.item.profile.expand", label: "扩写物品简介", category: "text", modality: "chat", prompt: true,
    summary: "设定集物品卡：扩写简介（本体形态与用途）" },
  { key: "codex.bio", label: "图鉴条目", category: "text", modality: "chat", prompt: true,
    summary: "按设定与出场片段起草图鉴的头衔、一句介绍与小传" },
  { key: "work.codexLabels", label: "图鉴名称", category: "text", modality: "chat", prompt: true,
    summary: "按作品题材起三套图鉴标题与分类名" },
  { key: "ending.hint", label: "结局提示", category: "text", modality: "chat", prompt: true,
    summary: "按路径分析写结局页的提示" },
  { key: "ending.echoes", label: "结局回响", category: "text", modality: "chat", prompt: true,
    summary: "为结局写一到三句人物自白" },
  { key: "chapter.recap", label: "章节结算", category: "text", modality: "chat", prompt: true,
    summary: "为一章写完成事件与带条件的人物评语" },
  { key: "wizard.polish", label: "向导：润色", category: "text", modality: "chat", prompt: true,
    summary: "新建向导：润色叙事根与画风，附作品名建议" },
  { key: "wizard.design", label: "向导：世界观", category: "text", modality: "chat", prompt: true,
    summary: "新建向导：世界观定稿与设定集" },
  { key: "wizard.story.shots", label: "向导：故事前段", category: "text", modality: "chat", prompt: true,
    summary: "新建向导：故事线前段的分镜与选择" },
  { key: "wizard.story.endings", label: "向导：双结局", category: "text", modality: "chat", prompt: true,
    summary: "新建向导：故事线的两个结局" },
  { key: "work.theme", label: "作品主题", category: "text", modality: "chat", prompt: true,
    summary: "读简介、画风与图片，给长卷与播放器主题候选" },
  { key: "work.translate", label: "作品翻译", category: "text", modality: "chat", prompt: true,
    summary: "把玩家看得到的文字译成另一种语言" },
  // ---------- 图片 ----------
  { key: "shot.beat.frame", label: "AI 图片节点", category: "image", modality: "image", creatorPick: true,
    summary: "分镜里的 AI 图片节点出图（首帧、尾帧）" },
  { key: "codex.entity.character.imageset.generate", label: "人物图", category: "image", modality: "image", prompt: true, creatorPick: true,
    summary: "人物的定妆照、头像和四个朝向" },
  { key: "codex.entity.scene.imageset.generate", label: "场景图", category: "image", modality: "image", prompt: true, creatorPick: true,
    summary: "场景的定场图" },
  { key: "codex.entity.item.imageset.generate", label: "物品图", category: "image", modality: "image", prompt: true, creatorPick: true,
    summary: "物品和自定义条目的本体图" },
  { key: "storyline.backdrop", label: "剧情线背景", category: "image", modality: "image",
    summary: "剧情线长卷的背景图" },
  // ---------- 视频 ----------
  { key: "video.beat", label: "生成视频", category: "video", modality: "video", creatorPick: true,
    summary: "分镜里一拍的视频生成" },
  // ---------- 配音 ----------
  { key: "tts.dialogue", label: "配音", category: "voice", modality: "audio",
    summary: "对白、回响、章节评语和音色试听的配音" },
  // ---------- 小秘书 ----------
  { key: "assistant.chat", label: "小秘书对话", category: "assistant", modality: "chat",
    summary: "小秘书的对话轮(输出上限、思考深度在「小秘书设置」里)" },
  { key: "assistant.util", label: "小秘书整理对话", category: "assistant", modality: "chat",
    summary: "对话太长时把较早的部分压成摘要(没配模型时用对话的模型)" },
];

const BY_KEY = new Map(SKILL_CATALOG.map((s) => [s.key, s]));

/** 清单里的技能;不在清单里返回 undefined */
export function skillOf(key: string): SkillCatalogEntry | undefined {
  return BY_KEY.get(key);
}

/** 技能的显示名;不在清单里的原样返回键 */
export function skillLabel(key: string): string {
  return BY_KEY.get(key)?.label ?? key;
}
