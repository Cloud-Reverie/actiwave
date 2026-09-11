import { z } from "zod";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 新建项目 AI 引导向导契约(ADR-038):/api/creator/projects/wizard*。
 * 三段式:润色(同步)→ 生成(SSE 阶段事件+心跳)→ 落库(同步事务)。
 * AI 能力全部走 skill 体系(wizard.polish / wizard.design / wizard.story,
 * skills.ts 注册,admin /admin/llm 可覆盖可配路由)。
 * 产物 schema 字段与 skill jsonFields 单源对齐(videoprompt 范式);
 * server 在 assemble 阶段把语义产物修正为合法 DSL(补 id/受控词表映射/guard 合成)。
 */

// ---------- AI 产物 schema(generateStructured 的 zod 形状) ----------

/** wizard.polish:润色叙事根/画风 + 作品名建议 */
export const WizardPolishResultSchema = z.object({
  narrativeRoot: z.string().min(1).max(2000),
  stylePrompt: z.string().min(1).max(1000),
  titleSuggestions: z.array(z.string().min(1).max(100)).min(1).max(5),
});
export type WizardPolishResult = z.infer<typeof WizardPolishResultSchema>;

/** wizard.design:世界观定稿(叙事根/画风/简介 + 设定集 + 1 个变量) */
export const WizardDesignSchema = z.object({
  premise: z.string().min(1).max(2000),
  stylePrompt: z.string().min(1).max(1000),
  synopsis: z.string().min(1).max(500),
  entities: z
    .array(
      z.object({
        type: z.enum(["character", "scene", "item"]),
        name: z.string().min(1).max(40),
        profile: z.string().min(1).max(2000),
        visualPrompt: z.string().min(1).max(2000),
      }),
    )
    .min(4)
    .max(6),
  variable: z.object({
    /** 英文 camelCase(VariableDecl.key) */
    key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, "变量 key 须为英文 camelCase"),
    /** 中文显示名/语义(进 description) */
    name: z.string().min(1).max(20),
    initial: z.number(),
    min: z.number(),
    max: z.number(),
  }),
});
export type WizardDesign = z.infer<typeof WizardDesignSchema>;

/** 拍的语义结构(shots/endings 共用;DSL 化在 server assemble) */
const WizardBeatInputSchema = z.object({
  description: z.string().min(1).max(1000),
  shotSize: z.string().max(20).optional(),
  cameraMove: z.string().max(20).optional(),
  lighting: z.string().max(500).optional(),
  dialogue: z
    .array(z.object({ speaker: z.string().min(1).max(40), text: z.string().min(1).max(500) }))
    .max(6)
    .default([]),
  sfx: z.string().max(200).optional(),
});

/** wizard.story.shots:5 剧情分镜 + 1 选择卡(拆段控单次生成规模,防推理模型思考段挤爆正文) */
export const WizardStoryShotsSchema = z.object({
  shots: z
    .array(
      z.object({
        title: z.string().min(1).max(40),
        intent: z.string().max(500).optional(),
        beats: z.array(WizardBeatInputSchema).min(1).max(3),
      }),
    )
    .length(5),
  choice: z.object({
    /** 选择卡挂在第几个剧情分镜(0~3,之后仍有后续分镜推进) */
    atShotIndex: z.number().int().min(0).max(3),
    narration: z.string().min(1).max(300),
    options: z
      .array(z.object({ label: z.string().min(1).max(60), effect: z.number().int() }))
      .min(2)
      .max(3),
  }),
});
export type WizardStoryShots = z.infer<typeof WizardStoryShotsSchema>;

/** wizard.story.endings:双结局(good=变量正向累积的收束 / bad=负向的落点) */
export const WizardStoryEndingsSchema = z.object({
  endings: z
    .array(
      z.object({
        tone: z.enum(["good", "bad"]),
        title: z.string().min(1).max(40),
        beats: z.array(WizardBeatInputSchema).min(1).max(2),
      }),
    )
    .length(2),
});
export type WizardStoryEndings = z.infer<typeof WizardStoryEndingsSchema>;

/** 故事线合并视图(shots+choice 与 endings 两段合成;template 的字段形状) */
export const WizardStorySchema = WizardStoryShotsSchema.extend({ endings: WizardStoryEndingsSchema.shape.endings });
export type WizardStory = z.infer<typeof WizardStorySchema>;

/** 向导完整模板(design+story 合成 + server 修正落定):预览与创建共用 */
export const WizardTemplateSchema = z.object({
  design: WizardDesignSchema,
  story: WizardStorySchema,
});
export type WizardTemplate = z.infer<typeof WizardTemplateSchema>;

// ---------- 端点输入 ----------

export const WizardPolishInputSchema = z.object({
  narrativeRoot: z.string().trim().min(10, "叙事根至少 10 字").max(2000),
  stylePrompt: z.string().trim().max(1000).optional(),
});
export type WizardPolishInput = z.infer<typeof WizardPolishInputSchema>;

export const WizardGenerateInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  narrativeRoot: z.string().trim().min(10).max(2000),
  stylePrompt: z.string().trim().max(1000).optional(),
  /** 风格模板(第 2 步选择;可缺省=未选) */
  styleTemplate: z.string().trim().max(40).optional(),
});
export type WizardGenerateInput = z.infer<typeof WizardGenerateInputSchema>;

export const WizardCreateInputSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(100),
  template: WizardTemplateSchema,
});
export type WizardCreateInput = z.infer<typeof WizardCreateInputSchema>;

// ---------- 端点 ----------

export const wizardPolishEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/wizard/polish",
  summary: "向导·润色叙事根/画风(+作品名建议)",
  tag: "创作端",
  auth: true,
  body: WizardPolishInputSchema,
  response: WizardPolishResultSchema,
  successStatus: 200,
});

/** SSE 事件流:stage(阶段)/ping(心跳)/done(完整模板)/error(失败,不自动重试,用户手动重试) */
export const wizardGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/wizard/generate",
  summary: "向导·生成完整故事模板(SSE:两段 skill 顺序执行)",
  tag: "创作端",
  auth: true,
  body: WizardGenerateInputSchema,
  response: z.custom<ReadableStream>(),
  successStatus: 200,
});

export const wizardCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/wizard",
  summary: "向导·从模板创建作品(事务:实体卡+分镜+分支图+变量)",
  tag: "创作端",
  auth: true,
  body: WizardCreateInputSchema,
  response: z.object({ id: z.uuid() }),
  successStatus: 201,
});

export const wizardEndpoints: EndpointDef[] = [wizardPolishEndpoint, wizardGenerateEndpoint, wizardCreateEndpoint];
