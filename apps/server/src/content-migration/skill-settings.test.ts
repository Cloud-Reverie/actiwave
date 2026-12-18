/**
 * 计费改造第二期的迁移步骤(ADR-083):旧路由、提示词覆盖 → 技能设置。整库的搬迁在 billing-migration 集成测试里。
 */
import { describe, expect, it } from "vitest";
import { skillOf } from "@actiwave/db/skills";
import type { MovedModel } from "./ai-models";
import { planSkillSettings, replayStartupRoutes } from "./skill-settings";
import { SKILLS } from "../modules/llm/skills";

const moved = (key: string, modality: string, protocol: string, upstream: string, scope = "creator", channelEnabled = true): MovedModel =>
  ({ key, modality, protocol, upstream, scope, channelEnabled });
const models = [
  moved("m3", "chat", "minimax", "MiniMax-M3"),
  moved("deepseek", "chat", "aicloud", "deepseek-v4.1-flash"),
  moved("m3-inner", "chat", "aicloud", "MiniMax-M3", "internal"),
  moved("seedance", "video", "aicloud", "doubao-seedance-2-5-260628"),
  moved("hailuo", "video", "minimax", "MiniMax-Hailuo-2.3"),
  moved("odd-video", "video", "aicloud", "unknown-video"),
  moved("h3-old", "video", "aicloud", "MiniMax-H3", "creator", false),
];
const route = (modelKey: string | null, maxTokens: number | null = null, temperature: number | null = null) => ({ modelKey, maxTokens, temperature });
const entry = (key: string) => skillOf(key)!;

describe("路由 → 模型顺序", () => {
  it("路由的模型排第一做默认;有选择器的技能把开放给创作者、能力表认识的同模态模型接在后面", () => {
    const notes: string[] = [];
    const plan = planSkillSettings(entry("video.beat"), route("hailuo"), null, models, notes)!;
    expect(plan.models).toEqual(["hailuo", "seedance", "h3-old"]);
    expect(plan.defaultModel).toBe("hailuo");
    expect(plan.maxTokens).toBeNull(); // 视频没有文本参数
  });

  it("默认模型的渠道停了:默认改成顺序里第一个没下线的,并记一笔", () => {
    const notes: string[] = [];
    const plan = planSkillSettings(entry("video.beat"), route("h3-old"), null, models, notes)!;
    expect(plan.models[0]).toBe("h3-old");
    expect(plan.defaultModel).toBe("seedance");
    expect(notes.join("\n")).toContain("已下线,默认改成 seedance");
  });

  it("没有选择器的技能只放路由的模型;路由指向没搬的模型从空开始;什么都没改过的不写", () => {
    const notes: string[] = [];
    expect(planSkillSettings(entry("work.translate"), route("m3-inner"), null, models, notes)).toMatchObject({ models: ["m3-inner"], defaultModel: "m3-inner" });
    expect(planSkillSettings(entry("work.translate"), route("gone"), null, models, notes)).toBeNull();
    expect(notes.join("\n")).toContain("原来的默认模型 gone 没搬");
    expect(planSkillSettings(entry("codex.bio"), null, null, models, [])).toBeNull();
  });

  it("模态不对的路由不搬", () => {
    const notes: string[] = [];
    expect(planSkillSettings(entry("tts.dialogue"), route("m3"), null, models, notes)).toBeNull();
    expect(notes.join("\n")).toContain("不是这个技能能用的模型");
  });
});

describe("参数与提示词", () => {
  it("参数:技能覆盖 > 路由;等于代码默认的存空", () => {
    const def = SKILLS["work.translate"]!;
    const plan = planSkillSettings(entry("work.translate"), route("m3", 3000, 90), { skill: "work.translate", max_tokens: def.maxTokens, temperature: null }, models, [])!;
    expect(plan.maxTokens).toBeNull();
    expect(plan.temperature).toBe(90);
  });

  it("提示词:和代码默认一样的存空,改过的保留;只留代码声明过的 JSON 字段描述", () => {
    const def = SKILLS["shot.beat.videoprompt"]!;
    const plan = planSkillSettings(entry("shot.beat.videoprompt"), null, {
      skill: "shot.beat.videoprompt", system_background: def.systemBackground, system_output: "只写镜头运动", user_template: def.userTemplate,
      json_field_descs: { gone: "删掉的字段" }, format: def.format,
    }, models, [])!;
    expect(plan.prompt).toMatchObject({ system_background: null, system_output: "只写镜头运动", user_template: null, json_field_descs: null, format: null });
  });

  it("拆分前的整段提示词:三段都没改过时转成「背景设定」,产物描述和正反例清空", () => {
    const notes: string[] = [];
    const plan = planSkillSettings(entry("codex.bio"), null, { skill: "codex.bio", system_prompt: "老的整段提示词" }, models, notes)!;
    expect(plan.prompt).toMatchObject({ system_background: "老的整段提示词", system_output: "", example_pos: "", example_neg: "" });
    expect(notes.join("\n")).toContain("拆分前的整段提示词");
  });
});

describe("旧服务启动时补的路由", () => {
  it("按旧代码的顺序补:人物卡扩写 → 写视频提示词 → 写画面提示词(带参数);翻译、向导只带模型;向导参数清空;已有的不动", () => {
    const notes: string[] = [];
    const rows = replayStartupRoutes([
      { skill: "codex.entity.character.profile.expand", model_key: "m3", max_tokens: 4000, temperature: 80 },
      { skill: "work.translate", model_key: "deepseek", max_tokens: null, temperature: null },
      { skill: "wizard.polish", model_key: "m3", max_tokens: 4000, temperature: null },
      { skill: "shot.beat.frame", model_key: "h3-image", max_tokens: null, temperature: null },
    ], notes);
    const of = (skill: string) => rows.find((r) => r.skill === skill);
    expect(of("shot.beat.videoprompt")).toMatchObject({ model_key: "m3", max_tokens: 4000, temperature: 80 });
    expect(of("shot.beat.imageprompt")).toMatchObject({ model_key: "m3", max_tokens: 4000 });
    expect(of("work.translate")).toMatchObject({ model_key: "deepseek" });
    expect(of("wizard.polish")).toMatchObject({ model_key: "m3", max_tokens: null });
    expect(of("wizard.design")).toMatchObject({ model_key: "m3", max_tokens: null, temperature: null });
    expect(of("chapter.recap")).toMatchObject({ model_key: "m3" }); // 经回响起草补过来
    expect(of("storyline.backdrop")).toMatchObject({ model_key: "h3-image" });
    expect(of("codex.entity.scene.imageset.generate")).toBeUndefined(); // 没有 image.entity
    expect(notes.join("\n")).toContain("技能 shot.beat.imageprompt:没有自己的路由,照旧服务启动时的规则用 shot.beat.videoprompt 的模型和参数");
  });
});
