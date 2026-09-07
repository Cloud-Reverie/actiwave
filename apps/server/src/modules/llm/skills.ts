/**
 * Skill registry(ADR-020):每个 skill = 代码默认配置(消息模板/输出格式/参数)+ 变量计算逻辑。
 * 代码是默认值单源(进 git);admin /admin/llm/skills 可按字段覆盖 systemPrompt/userTemplate/format(c_llm_skills,NULL=用默认)。
 * 分工:模板「能引用什么变量」「有哪些 skill」是代码活;文案怎么写、输出格式选什么 admin 可改。
 */
import type { ChatMessage } from "@actiwave/llm";

export interface SkillDef {
  key: string;
  summary: string;
  /** 模板可用变量(admin 编辑页展示;vars() 未提供的按空串渲染) */
  vars: readonly string[];
  systemPrompt: string;
  /** user 消息模板,{{var}} 占位 */
  userTemplate: string;
  /** 输出格式:json 时运行时在 system 后追加「只输出合法 JSON」约束 */
  format: "text" | "json";
  maxTokens: number;
  temperature: number;
  /** 输入 → 模板变量(代码逻辑:兜底文案/类型标签等,不进 admin) */
  variables(input: Record<string, unknown>): Record<string, string>;
}

/** admin 覆盖层(来自 c_llm_skills,字段 null=用默认) */
export interface SkillOverride {
  systemPrompt: string | null;
  userTemplate: string | null;
  format: string | null;
}

/** {{var}} 渲染;未知占位原样保留(便于暴露模板笔误) */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? vars[k]! : m));
}

/** 组装消息:覆盖层字段级 coalesce 代码默认;format=json 追加输出约束 */
export function buildMessages(def: SkillDef, override: Partial<SkillOverride> | null, input: Record<string, unknown>): ChatMessage[] {
  const system = override?.systemPrompt ?? def.systemPrompt;
  const user = renderTemplate(override?.userTemplate ?? def.userTemplate, def.variables(input));
  const format = override?.format ?? def.format;
  const systemText = format === "json" ? `${system}\n\n只输出合法 JSON,不要解释,不要 markdown 围栏。` : system;
  return [
    { role: "system", content: systemText },
    { role: "user", content: user },
  ];
}

export const SKILLS: Record<string, SkillDef> = {
  "codex.profile.expand": {
    key: "codex.profile.expand",
    summary: "设定集实体卡:扩写人物/场景/物品简介",
    vars: ["name", "typeLabel", "profileHint"],
    systemPrompt:
      "你是互动影游的编剧助手。帮作者扩写设定卡的简介:保持中文,80~150 字,给出人物性格/外观要点或场景氛围要点,不写剧情,不使用 markdown。",
    userTemplate: "扩写这个{{typeLabel}}设定:名称「{{name}}」。现有简介:{{profileHint}}",
    format: "text",
    maxTokens: 4000, // M3 是推理模型:think 段也计 token,预算给足(实测 800 会在思考段截断)
    temperature: 0.8,
    variables(input) {
      const type = String(input.type ?? "character");
      return {
        name: String(input.name ?? "未命名"),
        typeLabel: { character: "人物", scene: "场景", item: "物品", custom: "设定" }[type] ?? "设定",
        profileHint: String(input.profile ?? "") || "(空白,请根据名称合理发挥,民国悬疑基调可选)",
      };
    },
  },
};
