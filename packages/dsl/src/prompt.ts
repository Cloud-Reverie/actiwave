/**
 * 提示词(分镜改版第 2B 期,修订 ADR-026):视频提示词(剧本 Beat.videoprompt)和 AI 图片节点的画面提示词
 * (画布板 imageAi.prompt)共用一个类型。AI 写的或自己写的才存;跟随剧本时不存,生成时现拼。
 */
import { z } from "zod";

/** 提示词字数上限的最大值(各模型自己的上限在能力表里,这里只防超大内容) */
export const PROMPT_TEXT_MAX = 7000;

/**
 * 提示词的指纹(只由服务端计算):AI 写的时候读到的「喂给提示词」的字段,按来源分组记,
 * 标「剧本已改」时能说出是哪一类变了;没有指纹的不标。
 */
export const PromptSourceHash = z
  .object({
    beat: z.string().max(200),
    shot: z.string().max(200).optional(),
    prev: z.string().max(200).optional(),
    style: z.string().max(200),
    entities: z.string().max(200),
  })
  .strict();
export type PromptSourceHash = z.infer<typeof PromptSourceHash>;

/**
 * 提示词(视频提示词和 AI 图片节点的画面提示词共用):AI 写的或自己写的;跟随剧本时不存,生成时现拼。
 * 文字清空 = 回到跟随剧本,不存空的提示词。
 */
export const GenPrompt = z.discriminatedUnion("src", [
  z
    .object({
      src: z.literal("ai"),
      text: z.string().min(1).max(PROMPT_TEXT_MAX),
      sourceHash: PromptSourceHash.optional(),
      writtenAt: z.string().min(1).max(40),
    })
    .strict(),
  z
    .object({
      src: z.literal("mine"),
      text: z.string().min(1).max(PROMPT_TEXT_MAX),
      writtenAt: z.string().min(1).max(40),
    })
    .strict(),
]);
export type GenPrompt = z.infer<typeof GenPrompt>;
