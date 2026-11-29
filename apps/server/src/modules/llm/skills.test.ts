import { describe, expect, it } from "vitest";
import { messageText } from "@actiwave/llm";
import { SKILLS, buildMessages, legacySystemOverride, tidyPrompt } from "./skills";
import { AiCodexEntrySchema, AiCodexLabelsSchema, AiEchoesSchema, AiEndingHintSchema, AiRecapSchema } from "../drafts/drafts.service";

/** skill registry(ADR-032 结构化):system 三段拼装 / json 字段级产物 / legacy 兜底 / 正反例。
 *  真模型调用(30~90s)不入单测;JSON 抽取/校验由 @actiwave/llm generateStructured 自测覆盖。 */

describe("codex.entity.*.profile.expand skills", () => {
  const scene = SKILLS["codex.entity.scene.profile.expand"]!;

  it("三个类型 skill 注册齐全", () => {
    expect(SKILLS["codex.entity.character.profile.expand"]).toBeDefined();
    expect(SKILLS["codex.entity.scene.profile.expand"]).toBeDefined();
    expect(SKILLS["codex.entity.item.profile.expand"]).toBeDefined();
  });

  it("场景纪律拆进禁止段:简介模板不出现人物要求,类型纪律所见即所得", () => {
    expect(scene.systemForbidden).toContain("不要出现人物");
    expect(scene.systemOutput).toContain("只写环境与氛围");
    expect(scene.systemBackground).toContain("编剧助手");
  });

  it("buildMessages:背景/产物/禁止三块依序拼入,变量渲染不变", () => {
    const m = buildMessages(scene, null, { name: "雁门关", profile: "边关" });
    const sys = messageText(m[0]!.content);
    expect(sys.indexOf("编剧助手")).toBeGreaterThanOrEqual(0);
    expect(sys.indexOf("只写环境与氛围")).toBeGreaterThan(sys.indexOf("编剧助手"));
    expect(sys.indexOf("禁止事项:")).toBeGreaterThan(sys.indexOf("只写环境与氛围"));
    expect(sys).toContain("不要出现人物");
    expect(messageText(m[1]!.content)).toContain("名称「雁门关」");
  });

  it("场景卡预置反例(人物污染的反面示范)默认拼入,admin 清空可去掉", () => {
    expect(scene.exampleNeg).toContain("违反纯环境纪律");
    const sys = messageText(buildMessages(scene, null, {})[0]!.content);
    expect(sys).toContain("【反例·不要这样输出】");
    expect(sys).toContain("违反纯环境纪律");
    const cleared = messageText(buildMessages(scene, { exampleNeg: "" }, {})[0]!.content);
    expect(cleared).not.toContain("【反例");
  });
});

describe("shot.beat.videoprompt skill(json 字段级产物)", () => {
  const def = SKILLS["shot.beat.videoprompt"]!;

  it("variables 空输入兜底:首拍/无实体/无画风都有占位文案", () => {
    const vars = def.variables({});
    expect(vars.prevBeat).toContain("首拍");
    expect(vars.entities).toContain("无 @ 引用");
    expect(vars.style).toContain("未配置项目画风");
  });

  it("jsonFields 字段名与消费端 schema 一致(shotPrompt/motionPrompt),拼装带字段清单约束", () => {
    expect(def.jsonFields?.map((f) => f.name)).toEqual(["shotPrompt", "motionPrompt"]);
    const m = buildMessages(def, null, {});
    const sys = messageText(m[0]!.content);
    expect(sys).toContain("只输出 JSON 对象,仅含字段 {shotPrompt, motionPrompt}");
    expect(sys).toContain("不要 markdown 围栏");
    expect(sys).toContain("shotPrompt:");
    expect(sys).toContain("motionPrompt:");
    expect(sys).toContain("参考图使用规则");
    expect(sys).toContain("禁止事项:");
  });

  it("admin 覆盖 jsonFieldDescs 单字段:其余字段仍用代码默认", () => {
    const m = buildMessages(def, { jsonFieldDescs: { shotPrompt: "自定义的分镜描述要求" } }, {});
    expect(messageText(m[0]!.content)).toContain("shotPrompt:自定义的分镜描述要求");
    expect(messageText(m[0]!.content)).toContain("motionPrompt:"); // 未覆盖字段回落默认 desc
  });

  it("admin 覆盖三段:字段级 coalesce,空段跳过不拼,正反例拼入尾部", () => {
    const m = buildMessages(
      def,
      { systemBackground: "自定义背景。", systemForbidden: "", examplePos: "正例文本", exampleNeg: "反例文本" },
      {},
    );
    const sys = messageText(m[0]!.content);
    expect(sys.startsWith("自定义背景。")).toBe(true);
    expect(sys).not.toContain("禁止事项:");
    expect(sys).toContain("【正例】\n正例文本");
    expect(sys).toContain("【反例·不要这样输出】\n反例文本");
    expect(sys.indexOf("【正例】")).toBeGreaterThan(sys.indexOf("只输出 JSON 对象"));
  });
});

describe("legacy 整段覆盖兜底(ADR-032 拆分迁移期)", () => {
  const def = SKILLS["codex.entity.scene.profile.expand"]!;

  it("三段/字段描述全空且老列非空 → 整段替代背景+产物", () => {
    const o = { systemPrompt: "拆分前的整段老配置" };
    expect(legacySystemOverride(o)).toBe(true);
    const sys = messageText(buildMessages(def, o, {})[0]!.content);
    expect(sys.startsWith("拆分前的整段老配置")).toBe(true);
    expect(sys).not.toContain("只写环境与氛围"); // 默认产物段被整段取代
  });

  it("任一新段有覆盖 → legacy 不生效,走三段拼装", () => {
    const o = { systemPrompt: "老配置", systemForbidden: "新的禁止段" };
    expect(legacySystemOverride(o)).toBe(false);
    const sys = messageText(buildMessages(def, o, {})[0]!.content);
    expect(sys).toContain("新的禁止段");
    expect(sys).not.toContain("老配置");
  });

  it("无覆盖/老列为空 → 非legacy", () => {
    expect(legacySystemOverride(null)).toBe(false);
    expect(legacySystemOverride({ systemPrompt: null })).toBe(false);
  });
});

describe("tidyPrompt", () => {
  it("连续句读与空白归一", () => {
    expect(tidyPrompt("甲。乙。。 丙。,丁  戊")).toBe("甲。乙。丙,丁 戊");
  });
});

describe("wizard.* skills(ADR-038 新建向导)", () => {
  it("四键注册齐全:polish/design/story.shots/story.endings,均 json 格式", () => {
    for (const key of ["wizard.polish", "wizard.design", "wizard.story.shots", "wizard.story.endings"]) {
      const def = SKILLS[key]!;
      expect(def).toBeDefined();
      expect(def.format).toBe("json");
      expect(def.jsonFields!.length).toBeGreaterThan(0);
    }
  });

  it("design:实体数量纪律进禁止段;story 两段:@引用与引号纪律进禁止段", () => {
    expect(SKILLS["wizard.design"]!.systemForbidden).toContain("4~6");
    expect(SKILLS["wizard.story.shots"]!.systemForbidden).toContain("@引用只能使用设定集实体名单");
    expect(SKILLS["wizard.story.shots"]!.systemForbidden).toContain("英文双引号");
    expect(SKILLS["wizard.story.endings"]!.systemForbidden).toContain("英文双引号");
  });
});

describe("起草 skill(ADR-063 C4)", () => {
  const schemas = { "codex.bio": AiCodexEntrySchema, "work.codexLabels": AiCodexLabelsSchema, "ending.hint": AiEndingHintSchema, "ending.echoes": AiEchoesSchema, "chapter.recap": AiRecapSchema } as const;

  it("五键注册齐全(含 C7 回响、ADR-064 章节结算),均 json 格式;字段名与服务端解析的 schema 一致", () => {
    for (const [key, schema] of Object.entries(schemas)) {
      const def = SKILLS[key]!;
      expect(def.format).toBe("json");
      expect(def.jsonFields!.map((f) => f.name).sort()).toEqual(Object.keys(schema.shape).sort());
    }
  });

  it("codex.bio:按类型给写法,空输入有占位;剧透与引号纪律进禁止段", () => {
    const def = SKILLS["codex.bio"]!;
    expect(def.variables({ type: "item" }).typeGuide).toContain("物品说明");
    expect(def.variables({ type: "未知" }).typeLabel).toBe("词条");
    expect(def.variables({}).snippets).toContain("还没有出场");
    expect(def.systemForbidden).toContain("不剧透结局");
    expect(def.systemForbidden).toContain("英文双引号");
  });

  it("ending.hint:候选为空时提示写空串;只能取候选进禁止段", () => {
    const def = SKILLS["ending.hint"]!;
    expect(def.variables({}).candidates).toContain("hintShot 写空串");
    expect(def.systemForbidden).toContain("只能取候选清单里的 id");
    const user = messageText(buildMessages(def, null, { ending: "标题:同行", candidates: "deck|甲板夜谈|走到本结局时选「留下」" })[1]!.content);
    expect(user).toContain("deck|甲板夜谈");
  });

  it("ending.echoes(C7):说话人清单进提示词;只能取清单里的 id、不写括号动作进禁止段", () => {
    const def = SKILLS["ending.echoes"]!;
    expect(def.variables({}).choices).toContain("没有选择");
    expect(def.systemForbidden).toContain("speaker 只能取说话人清单里的 id");
    expect(def.systemForbidden).toContain("括号动作");
    const user = messageText(buildMessages(def, null, { ending: "标题:同行", speakers: "ent_nemo|尼摩|设定:船长|片段:无" })[1]!.content);
    expect(user).toContain("ent_nemo|尼摩|设定:船长");
  });

  it("chapter.recap(ADR-064 E3):各幕、变量与说话人进提示词;没有变量时提示评语不带条件;条件只能引用清单里的变量", () => {
    const def = SKILLS["chapter.recap"]!;
    expect(def.variables({}).variables).toContain("评语都不带条件");
    expect(def.systemForbidden).toContain("condition 只能引用变量清单里的变量");
    expect(def.jsonFields!.find((f) => f.name === "quotes")!.desc).toContain("至少要有一条不带条件的评语兜底");
    const user = messageText(
      buildMessages(def, null, { chapter: "第 1 章「登船」", scenes: "甲板夜谈|选项:「留下」(trust+1)", variables: "trust|-|number|0|-|-|本章改过", speakers: "ent_nemo|尼摩|设定:船长|片段:无" })[1]!.content,
    );
    expect(user).toContain("本章:第 1 章「登船」");
    expect(user).toContain("trust|-|number|0|-|-|本章改过");
    expect(user).toContain("「留下」(trust+1)");
  });

  it("chapter.recap 预算给足:路由到 M3 推理模型时思考段也计 token,4000 会截断(线上 finish=length)", () => {
    expect(SKILLS["chapter.recap"]!.maxTokens).toBeGreaterThanOrEqual(12000);
  });
});
