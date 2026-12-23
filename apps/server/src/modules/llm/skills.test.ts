import { describe, expect, it } from "vitest";
import { messageText } from "@actiwave/llm";
import { SKILL_CATALOG } from "@actiwave/db/skills";
import { SKILLS, buildMessages, tidyPrompt } from "./skills";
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

describe("写提示词的两个 skill(视频提示词、画面提示词)", () => {
  const video = SKILLS["shot.beat.videoprompt"]!;
  const image = SKILLS["shot.beat.imageprompt"]!;

  it("variables 空输入兜底:首拍、无实体、无画风、不是结局镜、没有草稿都有占位文案", () => {
    const vars = video.variables({});
    expect(vars.prevBeat).toContain("首拍");
    expect(vars.entities).toContain("无 @ 引用");
    expect(vars.style).toContain("未配置项目画风");
    expect(vars.tone).toContain("不是结局镜");
    expect(vars.draft).toContain("没有");
    expect(vars.note).toBe("(没有)");
    expect(image.variables({}).moment).toBe("这一拍开始时的画面");
  });

  it("视频提示词按这一拍会带的图来写:参考图使用规则只在带参考图时写,首帧尾帧不算参考图;不知道时按三类都可能带", () => {
    const sys = messageText(buildMessages(video, null, {})[0]!.content);
    expect(sys).toContain("首帧图和尾帧图不是参考图");
    expect(sys).toContain("一张图都不带时");
    expect(sys).toContain("画面中不出现字幕、文字和水印");
    expect(video.variables({}).sentImages).toContain("不知道");
    const user = messageText(buildMessages(video, null, { sentImages: "首帧图(视频从这张图开始)" })[1]!.content);
    expect(user).toContain("随提示词发送的图:首帧图(视频从这张图开始)");
    // 变量不能叫 images:那是给模型看的附图,不带视觉的模型会被清空(buildMessages 之前就换成了空数组)
    expect(video.vars).not.toContain("images");
    // 出图不分首帧尾帧:画面提示词不读这一项
    expect(image.variables({ sentImages: "首帧图" })).not.toHaveProperty("sentImages");
    expect(messageText(buildMessages(image, null, {})[1]!.content)).not.toContain("随提示词发送的图");
  });

  it("写法要求单独一栏(小秘书带来的),不混进草稿;设定摘要里的设定不进画面,@ 记号不写进提示词", () => {
    for (const def of [video, image]) {
      const user = messageText(buildMessages(def, null, { draft: "", note: "节奏再慢一点" })[1]!.content);
      expect(user).toContain("创作者的草稿:(没有,按上面的分镜信息写)");
      expect(user).toContain("创作者对写法的要求:节奏再慢一点");
      expect(def.systemForbidden).toContain("不写 @ 记号");
      expect(def.systemForbidden).toContain("画不出来的话不写进提示词");
    }
  });

  it("输出就是提示词原文(text 格式);视频的是时间轴文档,画面的是定格描述", () => {
    expect(video.format).toBe("text");
    expect(image.format).toBe("text");
    const sys = messageText(buildMessages(video, null, {})[0]!.content);
    expect(sys).toContain("参考图使用规则");
    expect(sys).toContain("禁止事项:");
    expect(sys).not.toContain("JSON");
    expect(messageText(buildMessages(image, null, {})[0]!.content)).toContain("定格描述");
  });

  it("用户消息带上字数上限、草稿和画面时刻", () => {
    const m = buildMessages(image, null, { limit: "1800", draft: "我写的草稿", moment: "这一拍结束时的画面" });
    const user = messageText(m[1]!.content);
    expect(user).toContain("字数上限:1800 字");
    expect(user).toContain("创作者的草稿:我写的草稿");
    expect(user).toContain("画面时刻:这一拍结束时的画面");
  });

  it("admin 覆盖三段:字段级 coalesce,空段跳过不拼,正反例拼入尾部", () => {
    const m = buildMessages(
      video,
      { systemBackground: "自定义背景。", systemForbidden: "", examplePos: "正例文本", exampleNeg: "反例文本" },
      {},
    );
    const sys = messageText(m[0]!.content);
    expect(sys.startsWith("自定义背景。")).toBe(true);
    expect(sys).not.toContain("禁止事项:");
    expect(sys).toContain("【正例】\n正例文本");
    expect(sys).toContain("【反例·不要这样输出】\n反例文本");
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

  it("design:外观描述只写固定的长相与穿着(参考图是纯色背景上的单个主体),不写姿势、地点、光线和画风", () => {
    const design = SKILLS["wizard.design"]!;
    const entities = design.jsonFields!.find((f) => f.name === "entities")!.desc;
    expect(entities).toContain("不写姿势、动作、所在的地点和光线");
    expect(design.systemForbidden).toContain("visualPrompt 不写画风用语");
  });

  it("story:选项要有正有负(两个结局都走得到),按钮文字不加引号;结局接在第 5 镜之后,不重演前段", () => {
    const choice = SKILLS["wizard.story.shots"]!.jsonFields!.find((f) => f.name === "choice")!.desc;
    expect(choice).toContain("至少一个选项的 effect 为正、至少一个为负");
    expect(choice).toContain("不加引号");
    const endings = SKILLS["wizard.story.endings"]!;
    expect(endings.jsonFields![0]!.desc).toContain("从第 5 镜结束的那一刻接着往下写");
    expect(endings.systemForbidden).toContain("不重演前段已经演过的情节");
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
    expect(def.systemForbidden).toContain("〔后段〕〔结局〕");
    expect(def.userTemplate).toContain("〔前段〕〔中段〕〔后段〕〔结局〕");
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

  it("走模型的文本技能输出上限都不低于 8000:推理模型的思考段也计 token,正文短的技能一样会被思考段挤掉(P-60)", () => {
    const short = Object.values(SKILLS).filter((d) => d.maxTokens > 0 && d.maxTokens < 8000).map((d) => d.key);
    expect(short).toEqual([]);
  });

  it("输出 JSON 的技能都交代了字符串里不写直双引号:模型在说明文字里引用词语时顺手写的直引号会让整段解析失败", () => {
    const json = Object.values(SKILLS).filter((d) => d.format === "json");
    expect(json.length).toBeGreaterThan(8);
    for (const d of json) expect(d.systemForbidden, d.key).toMatch(/直双引号|英文双引号/);
  });

  it("同步请求的技能输出上限不超过 12000:M3 每秒出 75~150 token,再大会超过 Cloudflare 的 100 秒上限,截断变成超时(P-93)", () => {
    // 新建向导的三段走 SSE(有心跳),不受这个限制
    const sync = ["shot.beat.videoprompt", "shot.beat.imageprompt", "codex.bio", "work.codexLabels", "ending.hint", "ending.echoes", "chapter.recap", "wizard.polish", "work.theme", "work.translate"];
    for (const key of sync) expect(SKILLS[key]!.maxTokens, key).toBeLessThanOrEqual(12000);
  });
});

describe("技能清单与提示词默认值对齐(ADR-083)", () => {
  it("可改提示词的技能都有代码默认,有代码默认的都在清单里且标了可改提示词", () => {
    const promptKeys = SKILL_CATALOG.filter((s) => s.prompt).map((s) => s.key).sort();
    expect(Object.keys(SKILLS).sort()).toEqual(promptKeys);
  });
  it("文本技能都在 SKILLS 里(执行要用它的默认参数);小秘书的技能除外,参数在小秘书设置里(ADR-086)", () => {
    const chat = SKILL_CATALOG.filter((s) => s.modality === "chat" && s.category !== "assistant").map((s) => s.key);
    for (const key of chat) expect(SKILLS[key], key).toBeDefined();
  });
});
