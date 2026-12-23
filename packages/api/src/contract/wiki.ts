import { z } from "zod";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 凌波 Wiki(ADR-093):文章在 packages/wiki 里跟着代码走,接口只给会变的数字。
 * 没登录也能看文章,这时 plan / left / 价格都是空的。形状和 @actiwave/wiki 的 WikiFacts 一致。
 */
export const WikiFactsSchema = z.object({
  signedIn: z.boolean(),
  /** 套餐每期发多少 */
  plan: z
    .object({
      name: z.string(),
      pools: z.array(
        z.object({
          name: z.string(),
          pointsMpt: z.number().int(),
          period: z.enum(["daily", "weekly", "monthly"]),
          /** 自己动手出图、做视频能不能用 */
          generate: z.boolean(),
          /** 小秘书能不能用 */
          assistant: z.boolean(),
        }),
      ),
    })
    .nullable(),
  /** 现在还能用多少 */
  left: z.object({ generateMpt: z.number().int(), assistantMpt: z.number().int(), nextAt: z.string().nullable() }).nullable(),
  /** 一拍的首帧(默认出图模型,一轮的张数) */
  frame: z.object({ model: z.string(), images: z.number().int(), mpt: z.number().int() }).nullable(),
  /** 一拍视频在每个能选的模型上多少点,默认的排最前 */
  videos: z.array(z.object({ model: z.string(), resolution: z.string().nullable(), seconds: z.number(), mpt: z.number().int() })),
  join: z.enum(["open", "code", "closed"]),
});
export type WikiFactsDto = z.infer<typeof WikiFactsSchema>;

export const wikiFactsEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/wiki/facts",
  summary: "Wiki 里会变的数字(套餐、价格、开通方式);不登录也能读,只是少了和账号有关的部分",
  tag: "Wiki",
  response: WikiFactsSchema,
  successStatus: 200,
});

/** 小秘书翻了 Wiki 没找到答案的问题(管理端):补好内容或者不用补的,标成处理过 */
export const WikiQuestionSchema = z.object({
  id: z.uuid(),
  question: z.string(),
  /** 问的人;删号后为空 */
  user: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: z.string(),
  handledAt: z.string().nullable(),
});
export type WikiQuestion = z.infer<typeof WikiQuestionSchema>;
export const WikiQuestionQuerySchema = z.object({
  /** open 没处理的;handled 处理过的 */
  status: z.enum(["open", "handled"]).default("open"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type WikiQuestionQuery = z.input<typeof WikiQuestionQuerySchema>;
export const WikiQuestionPageSchema = z.object({ items: z.array(WikiQuestionSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });
export type WikiQuestionPage = z.infer<typeof WikiQuestionPageSchema>;
export const WikiQuestionPatchSchema = z.object({ handled: z.boolean() });

export const wikiEndpoints: EndpointDef[] = [
  wikiFactsEndpoint,
  defineEndpoint({
    method: "GET", path: "/api/admin/wiki/questions", summary: "在 Wiki 里没找到答案的问题,新的在前", tag: "管理端", auth: true,
    query: WikiQuestionQuerySchema, response: WikiQuestionPageSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "PATCH", path: "/api/admin/wiki/questions/{id}", summary: "把一个问题标成处理过,或改回没处理", tag: "管理端", auth: true,
    params: { id: z.uuid() }, body: WikiQuestionPatchSchema, response: WikiQuestionSchema, successStatus: 200, extraErrors: { 404: "这个问题不存在" },
  }),
];
