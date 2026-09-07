/**
 * Skill registry(ADR-019):prompt 模板 + 输入输出约定,核心资产进 git。
 * admin /admin/llm 只配"skill → 模型"路由,不碰这里。
 * 每个 skill:key(= c_llm_routes.skill 的路由键)、说明、消息组装器。
 */
import type { ChatMessage } from "@actiwave/llm";

export interface SkillDef {
  key: string;
  summary: string;
  /** 输入 → 消息序列(prompt 组装模型无关:上下文来自 DSL 内容,不掺厂商特定格式) */
  build(input: Record<string, unknown>): ChatMessage[];
  maxTokens: number;
  temperature: number;
}

export const SKILLS: Record<string, SkillDef> = {
  "codex.profile.expand": {
    key: "codex.profile.expand",
    summary: "设定集实体卡:扩写人物/场景/物品简介",
    maxTokens: 4000, // M3 是推理模型:think 段也计 token,预算给足(实测 800 会在思考段截断)
    temperature: 0.8,
    build(input) {
      const name = String(input.name ?? "未命名");
      const type = String(input.type ?? "character");
      const profile = String(input.profile ?? "");
      const typeLabel = { character: "人物", scene: "场景", item: "物品", custom: "设定" }[type] ?? "设定";
      return [
        {
          role: "system",
          content:
            "你是互动影游的编剧助手。帮作者扩写设定卡的简介:保持中文,80~150 字,给出人物性格/外观要点或场景氛围要点,不写剧情,不使用 markdown。",
        },
        {
          role: "user",
          content: `扩写这个${typeLabel}设定:名称「${name}」。现有简介:${profile || "(空白,请根据名称合理发挥,民国悬疑基调可选)"}`,
        },
      ];
    },
  },
};
