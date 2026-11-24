import { z } from "zod";
import { ThemeSpecSchema } from "@actiwave/theme";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 作品主题 AI 生成与我的预设(ADR-053 T7)。
 * - 生成:同步返回至多 3 套候选与检查结果;走预算预占;渠道不支持图片时只用文字(imagesUsed=false)。
 * - 封面基线色板由浏览器 canvas 取色后传入,服务端不新增图像依赖。
 */

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const ThemeGenerateSchema = z.object({
  /** 作者想要的感觉(可空) */
  feeling: z.string().trim().max(200).optional(),
  /** 封面基线色板(浏览器取色,主到次) */
  basePalette: z.array(Hex).max(6).optional(),
  /** 是否附上封面与场景图(渠道支持图片时生效) */
  useImages: z.boolean().default(true),
});
export type ThemeGenerateInput = z.input<typeof ThemeGenerateSchema>;

export const ThemeCorrectionSchema = z.object({
  token: z.string(),
  from: z.string(),
  to: z.string(),
  reason: z.enum(["contrast", "danger-hue"]),
});

export const ThemeSuggestionSchema = z.object({
  theme: ThemeSpecSchema,
  reason: z.string(),
  keywords: z.array(z.string()),
  /** 自动修正(对比度不足提亮、避让错误红) */
  corrections: z.array(ThemeCorrectionSchema),
  /** 模型给了非法取值、已回落默认的字段 */
  dropped: z.array(z.string()),
});
export type ThemeSuggestion = z.infer<typeof ThemeSuggestionSchema>;

export const ThemeGenerateResultSchema = z.object({
  suggestions: z.array(ThemeSuggestionSchema),
  /** 是否实际附图给模型 */
  imagesUsed: z.boolean(),
});
export type ThemeGenerateResult = z.infer<typeof ThemeGenerateResultSchema>;

export const ThemePresetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  theme: ThemeSpecSchema,
  createdAt: z.string(),
});
export type ThemePresetItem = z.infer<typeof ThemePresetSchema>;

export const ThemePresetCreateSchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** 服务端经 normalizeTheme 归一后存储 */
  theme: z.record(z.string(), z.unknown()),
});
export type ThemePresetCreateInput = z.infer<typeof ThemePresetCreateSchema>;

/** 每人预设上限 */
export const THEME_PRESET_LIMIT = 30;

export const themeGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/ai/theme",
  summary: "AI 为作品生成 3 套主题候选",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ThemeGenerateSchema,
  response: ThemeGenerateResultSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你),或 work.theme 未配置模型路由", 429: "预算或并发已达上限" },
});

export const themePresetListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/theme-presets",
  summary: "我的主题预设",
  tag: "创作端",
  auth: true,
  response: z.object({ items: z.array(ThemePresetSchema) }),
});

export const themePresetCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/theme-presets",
  summary: "存为我的预设",
  tag: "创作端",
  auth: true,
  body: ThemePresetCreateSchema,
  response: ThemePresetSchema,
  successStatus: 201,
  extraErrors: { 409: `预设已达上限(${THEME_PRESET_LIMIT})` },
});

export const themePresetDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/theme-presets/{presetId}",
  summary: "删除我的预设",
  tag: "创作端",
  auth: true,
  params: { presetId: z.uuid() },
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 404: "预设不存在" },
});

export const themeEndpoints: EndpointDef[] = [
  themeGenerateEndpoint,
  themePresetListEndpoint,
  themePresetCreateEndpoint,
  themePresetDeleteEndpoint,
];
