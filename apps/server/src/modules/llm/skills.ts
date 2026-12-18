/**
 * Skill registry(ADR-020):每个 skill = 代码默认配置(消息模板/输出格式/参数)+ 变量计算逻辑。
 * 代码是默认值单源(进 git);admin /admin/llm/skills 可按字段覆盖(ADR-032 结构化:
 * system 三段/json 字段描述/正反例/参数,c_llm_skills,NULL=用默认)。
 * 分工:模板「能引用什么变量」「有哪些 skill」是代码活;文案怎么写、输出格式选什么 admin 可改。
 */
import type { ChatMessage, Effort, ImageSource } from "@actiwave/llm";
import { PROFILE_EXPAND_SKILL_OF_TYPE, assembleSystemPrompt, type SystemPromptParts } from "@actiwave/api";

// 再导出:server 内部/测试统一从本模块取(单源在 @actiwave/api,前端选 skill 同用)
export { PROFILE_EXPAND_SKILL_OF_TYPE };

export interface SkillDef {
  key: string;
  summary: string;
  /** 模板可用变量(admin 编辑页展示;vars() 未提供的按空串渲染) */
  vars: readonly string[];
  /** System Prompt 三段(ADR-032):背景设定=你是谁/现在做什么;产物描述=期望产出什么;禁止事项=拼装尾部突出 */
  systemBackground: string;
  /** text 格式的产物描述(json 格式用 jsonFields 字段级描述) */
  systemOutput: string;
  /** json 格式的字段级产物描述;字段名写死与消费端 schema 一致(generateStructured 的 zod 形状) */
  jsonFields?: readonly { name: string; desc: string }[];
  systemForbidden: string;
  /** 正例/反例默认(可选;admin 可覆盖。反例对硬纪律 skill 有示范作用,如场景禁人物) */
  examplePos?: string;
  exampleNeg?: string;
  /** user 消息模板,{{var}} 占位 */
  userTemplate: string;
  /** 输出格式:json 时运行时拼装字段清单+输出约束 */
  format: "text" | "json";
  maxTokens: number;
  temperature: number;
  /** 推理力度(只传给支持的渠道;缺省由渠道决定) */
  effort?: Effort;
  /** 附图(ADR-053 T7):从输入取已备好的图片,拼进 user 消息;渠道不支持图片时由调用方去掉并告知 */
  images?(input: Record<string, unknown>): ImageSource[];
  /** 输入 → 模板变量(代码逻辑:兜底文案/类型标签等,不进 admin) */
  variables(input: Record<string, unknown>): Record<string, string>;
}

/** admin 覆盖层(来自 c_llm_skills,字段 null=用默认);systemPrompt 为拆分前的 legacy 整段 */
export interface SkillOverride {
  systemPrompt: string | null;
  systemBackground: string | null;
  systemOutput: string | null;
  systemForbidden: string | null;
  jsonFieldDescs: Record<string, string> | null;
  examplePos: string | null;
  exampleNeg: string | null;
  userTemplate: string | null;
  format: string | null;
  maxTokens: number | null;
  temperature: number | null;
}

/** {{var}} 渲染;未知占位原样保留(便于暴露模板笔误) */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? vars[k]! : m));
}

/** 渲染后清理:空变量在拼装模板里留下的连续句读/空白合一(imageset 的 prompt 终稿必过) */
export function tidyPrompt(s: string): string {
  return s
    .replace(/(?:。\s*){2,}/g, "。")
    .replace(/。\s*,/g, ",")
    .replace(/(?:,\s*){2,}/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** legacy 判定:拆分前的整段 system 覆盖仍在生效(三段/字段描述全空且老列非空) */
export function legacySystemOverride(override: Partial<SkillOverride> | null): boolean {
  if (!override?.systemPrompt) return false;
  const structured =
    override.systemBackground ??
    override.systemOutput ??
    override.systemForbidden ??
    (override.jsonFieldDescs && Object.keys(override.jsonFieldDescs).length > 0 ? override.jsonFieldDescs : null);
  return structured == null;
}

/** 组装消息:覆盖层字段级 coalesce 代码默认;system 三段+json 约束+正反例拼装(拼装规则单源 @actiwave/api) */
export function buildMessages(def: SkillDef, override: Partial<SkillOverride> | null, input: Record<string, unknown>): ChatMessage[] {
  const format = ((override?.format as "text" | "json" | null) ?? def.format) === "json" ? "json" : "text";
  const parts: SystemPromptParts = {
    background: override?.systemBackground ?? def.systemBackground,
    output: override?.systemOutput ?? def.systemOutput,
    jsonFields: def.jsonFields?.map((f) => ({ name: f.name, desc: override?.jsonFieldDescs?.[f.name] ?? f.desc })),
    forbidden: override?.systemForbidden ?? def.systemForbidden,
    examplePos: override?.examplePos ?? def.examplePos ?? "",
    exampleNeg: override?.exampleNeg ?? def.exampleNeg ?? "",
    format,
  };
  // legacy 兜底(ADR-032 拆分迁移期):老整段覆盖替代背景+产物,admin 在新编辑器保存一次即迁移为分段
  if (legacySystemOverride(override)) {
    parts.background = override!.systemPrompt!;
    parts.output = "";
    parts.jsonFields = [];
    parts.examplePos = "";
    parts.exampleNeg = "";
  }
  const user = renderTemplate(override?.userTemplate ?? def.userTemplate, def.variables(input));
  const images = def.images?.(input) ?? [];
  return [
    { role: "system", content: assembleSystemPrompt(parts) },
    {
      role: "user",
      content: images.length
        ? [...images.map((source) => ({ type: "image" as const, source })), { type: "text" as const, text: user }]
        : user,
    },
  ];
}

/** 生成三种类型的卡简介扩写 skill(类型纪律直接写进各自模板:admin 页所见即所得,可分别调整) */
function makeProfileExpandSkills(): Record<string, SkillDef> {
  const TYPE_LABELS = { character: "人物", scene: "场景", item: "物品" } as const;
  // 产物要求与禁止事项分开:场景的「禁人物」是硬约束,单独成段更醒目
  const TYPE_OUTPUT = {
    character: "在现有简介的基础上重写为更完整的版本:保持中文,80~150 字,聚焦人物的性格、口吻与外观要点。",
    scene: "在现有简介的基础上重写为更完整的版本:保持中文,80~150 字,只写环境与氛围(空间、光线、天气、时代与生活痕迹)。",
    item: "在现有简介的基础上重写为更完整的版本:保持中文,80~150 字,聚焦物品本体(形态、材质、用途与来历暗示)。",
  } as const;
  const TYPE_FORBIDDEN = {
    character: ["不写剧情,不虚构设定集之外的设定", "不使用 markdown(不用标题、列表、加粗)", "直接输出简介正文,不要“扩写:”“简介:”之类前缀"],
    scene: [
      "不要出现人物或人物动作——人物属于角色卡,且本场景的定场图生成要求画面无人物",
      "不写剧情,不使用 markdown(不用标题、列表、加粗)",
      "直接输出简介正文,不要“扩写:”“简介:”之类前缀",
    ],
    item: ["不要展开人物", "不写剧情,不使用 markdown(不用标题、列表、加粗)", "直接输出简介正文,不要“扩写:”“简介:”之类前缀"],
  } as const;
  // 场景卡预置反例(取材线上事故):人物词进简介会顺带污染定场图生成,用反面示范钉死纪律
  const SCENE_EXAMPLE_NEG = [
    "「雪后初晴,她披玄狐大氅立于城头,目光沉若压城之云。」——出现了人物(“她”“立于城头”),违反纯环境纪律;",
    "应为:「雪后初晴,城头覆一层薄霜,箭楼飞檐被残阳勾出暗金,垛口焦痕犹在。」——只有环境、光线与时代痕迹。",
  ].join("\n");
  const TYPE_SUMMARIES = {
    character: "设定集人物卡:扩写简介(性格/口吻/外观要点)",
    scene: "设定集场景卡:扩写简介(纯环境氛围,不出现人物)",
    item: "设定集物品卡:扩写简介(本体形态与用途;custom 类型共用)",
  } as const;
  const def = (type: keyof typeof TYPE_LABELS): SkillDef => ({
    key: PROFILE_EXPAND_SKILL_OF_TYPE[type],
    summary: TYPE_SUMMARIES[type],
    vars: ["name", "profileHint", "synopsisHint", "styleHint"],
    systemBackground: `你是互动影游的编剧助手。帮作者扩写${TYPE_LABELS[type]}卡的简介,贴合作品的世界观与画风。`,
    systemOutput: TYPE_OUTPUT[type],
    systemForbidden: TYPE_FORBIDDEN[type].join(";\n"),
    ...(type === "scene" ? { exampleNeg: SCENE_EXAMPLE_NEG } : {}),
    userTemplate:
      "作品简介:{{synopsisHint}}\n画风:{{styleHint}}\n扩写这个" +
      TYPE_LABELS[type] +
      "设定:名称「{{name}}」。现有简介:{{profileHint}}",
    format: "text",
    maxTokens: 4000, // M3 是推理模型:think 段也计 token,预算给足(实测 800 会在思考段截断)
    temperature: 0.8,
    variables(input) {
      return {
        name: String(input.name ?? "未命名"),
        profileHint: String(input.profile ?? "") || "(空白,请结合上方作品设定合理发挥)",
        // 作品上下文(controller 注入;缺省回退「未填」,不阻塞扩写)
        synopsisHint: String(input.synopsis ?? "") || "(未填)",
        styleHint: String(input.stylePrompt ?? "") || "(未填)",
      };
    },
  });
  return {
    [PROFILE_EXPAND_SKILL_OF_TYPE.character]: def("character"),
    [PROFILE_EXPAND_SKILL_OF_TYPE.scene]: def("scene"),
    [PROFILE_EXPAND_SKILL_OF_TYPE.item]: def("item"),
  };
}

/** 写提示词两个 skill 共用的变量兜底(首拍、没有 @、没配画风、不是结局镜、没有草稿都有占位文案) */
function promptWriteVariables(input: Record<string, unknown>): Record<string, string> {
  return {
    intent: String(input.intent ?? "") || "(未填写,按画面内容理解本镜意图)",
    tone: String(input.tone ?? "") || "(不是结局镜)",
    scene: String(input.scene ?? ""),
    lighting: String(input.lighting ?? "") || "(未填写,按画面内容与画风自行定夺)",
    camera: String(input.camera ?? ""),
    audio: String(input.audio ?? "") || "(无对白与音效)",
    duration: String(input.duration ?? ""),
    style: String(input.style ?? "") || "(未配置项目画风,按题材选择统一的影视化画风)",
    entities: String(input.entities ?? "") || "(本拍无 @ 引用实体)",
    prevBeat: String(input.prevBeat ?? "") || "本镜首拍,无前一拍上下文",
    limit: String(input.limit ?? "") || "2000",
    draft: String(input.draft ?? "").trim() || "(没有,按上面的分镜信息写)",
  };
}

/**
 * 图鉴与结局文字的起草 skill(ADR-063 C4)。上下文由 DraftsService 组装,产物经 zod 校验、服务端截断;
 * 只返回草稿,作者预览采纳后才写入。并入 SKILLS(拆出来只为好读)。
 */
const DRAFT_SKILLS: Record<string, SkillDef> = {
  "codex.bio": {
    key: "codex.bio",
    summary: "图鉴条目:按设定与出场片段起草头衔、一句介绍与小传(物品说明、词条释义)",
    vars: ["title", "synopsis", "name", "typeLabel", "aliases", "profile", "visual", "snippets", "current", "typeGuide"],
    systemBackground:
      "你是互动影游的编剧,为作品写玩家在图鉴里看到的条目文字。读者是正在玩这部作品的玩家:文字要贴合作品的世界观与语气,读起来像作品的一部分。",
    systemOutput: "",
    jsonFields: [
      { name: "title", desc: "2~10 字:人物写头衔(身份或称号,如「灯楼守夜人」);物品、地点、词条写类别(如「信物」「皇城」「官制」)" },
      { name: "intro", desc: "一句介绍,12~30 字(最多 40 字),出场卡与图鉴小卡显示,点出这个条目最抓人的一点" },
      { name: "bio", desc: "图鉴正文,120~300 字(最多 600 字),按「写法」的要求写;可分两三段,段间用换行" },
    ],
    systemForbidden: [
      "不剧透结局与关键反转:只写玩家在剧情前中段就能知道的事",
      "不虚构与设定、剧情片段矛盾的事实;拿不准的细节宁可不写",
      "不使用 markdown(不用标题、列表、加粗)",
      "JSON 字符串值内不要出现英文双引号,引用一律用「」",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n\n条目:{{name}}({{typeLabel}})\n别称:{{aliases}}\n设定:{{profile}}\n外观:{{visual}}\n\n" +
      "剧情片段(节选,按分镜顺序):\n{{snippets}}\n\n作者已写的(在此基础上改写;空项从头写):\n{{current}}\n\n写法:{{typeGuide}}",
    format: "json",
    maxTokens: 6000,
    temperature: 0.8,
    variables(input) {
      const TYPE = {
        character: { label: "人物", guide: "人物小传:身份与来历、性格与口吻、和其他人物的关系,以及玩家在剧情里能看到的处境" },
        item: { label: "物品", guide: "物品说明:形态与材质、用途、来历,以及它在故事里为什么重要(不说破它最终的作用)" },
        scene: { label: "地点", guide: "地点介绍:地方的样子与氛围、在这个世界里的位置与用途,以及发生过什么(不写人物动作)" },
        custom: { label: "词条", guide: "词条释义:先用一两句说清它是什么,再讲它在这个世界里的来历与讲究" },
      } as const;
      const type = (String(input.type ?? "") in TYPE ? input.type : "custom") as keyof typeof TYPE;
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        name: String(input.name ?? "未命名"),
        typeLabel: TYPE[type].label,
        aliases: String(input.aliases ?? "") || "(无)",
        profile: String(input.profile ?? "") || "(未填写)",
        visual: String(input.visual ?? "") || "(未填写)",
        snippets: String(input.snippets ?? "") || "(剧情里还没有出场,只按设定写)",
        current: String(input.current ?? "") || "(都是空的)",
        typeGuide: TYPE[type].guide,
      };
    },
  },

  "work.codexLabels": {
    key: "work.codexLabels",
    summary: "图鉴名称:按作品题材一次起三套图鉴标题与分类名",
    vars: ["title", "synopsis", "stylePrompt", "categories", "feeling"],
    systemBackground:
      "你是互动影游的文案,为作品的图鉴起名。图鉴是玩家收集人物、物品、地点和词条的册子,名字要贴合作品的题材、年代与气质。",
    systemOutput: "",
    jsonFields: [
      {
        name: "sets",
        desc:
          "恰好 3 套,风格各不相同(一套直白好懂、一套贴合题材的雅称、一套更有个性);" +
          "每套含 title(图鉴页标题与主菜单入口)、character(人物)、item(物品)、scene(地点)、custom(词条)五个键," +
          "每项 2~6 字,最多 8 字;作品里暂时没有的分类也要写",
      },
    ],
    systemForbidden: [
      "不要原样用默认名「图鉴」「人物」「物品」「地点」「词条」",
      "不要照抄现有游戏或作品的专有名称",
      "名字里不要标点、空格和 emoji",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n画风:{{stylePrompt}}\n各分类收录的条目:\n{{categories}}\n作者想要的感觉:{{feeling}}",
    format: "json",
    maxTokens: 4000,
    temperature: 0.9,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        stylePrompt: String(input.stylePrompt ?? "") || "(未配置画风)",
        categories: String(input.categories ?? "") || "(设定集还是空的)",
        feeling: String(input.feeling ?? "") || "(未指定,由你判断)",
      };
    },
  },

  "ending.hint": {
    key: "ending.hint",
    summary: "结局提示:按路径分析写结局页的提示,推荐关键选择所在分镜与结局基调",
    vars: ["title", "synopsis", "ending", "otherEndings", "candidates"],
    systemBackground:
      "你是互动影游的编剧,为一个结局写结局提示。玩家打出这个结局、但还有别的结局没达成时,结局页会显示这句提示,引导玩家回头换个选法。",
    systemOutput: "",
    jsonFields: [
      {
        name: "hint",
        desc: "提示,15~40 字(最多 60 字):含蓄地指向另一种选法会带来的不同(如「若当时留在灯楼上,或许会看到不一样的灯火」),不照抄选项原文,不说出其他结局的名字",
      },
      {
        name: "hintShot",
        desc: "关键选择所在分镜 id:从候选清单里挑最能改变结局走向的一个(优先走到本结局与其他结局时选法不同的分镜),原样抄写 id;没有候选或都不合适时写空串",
      },
      { name: "tone", desc: "结局基调,按本结局的内容三选一:good(圆满、释然)、neutral(平常、留白)、bad(遗憾、失去)" },
    ],
    systemForbidden: [
      "hintShot 只能取候选清单里的 id",
      "不剧透其他结局的具体内容",
      "不使用 markdown",
      "JSON 字符串值内不要出现英文双引号,引用一律用「」",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n\n本结局:\n{{ending}}\n\n其他结局:\n{{otherEndings}}\n\n" +
      "关键选择候选(每行:分镜 id|分镜标题|选法):\n{{candidates}}",
    format: "json",
    maxTokens: 4000,
    temperature: 0.7,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        ending: String(input.ending ?? ""),
        otherEndings: String(input.otherEndings ?? "") || "(没有其他结局)",
        candidates: String(input.candidates ?? "") || "(没有候选:只写提示,hintShot 写空串)",
      };
    },
  },

  "ending.echoes": {
    key: "ending.echoes",
    summary: "回响:为结局写一到三句人物自白(结局页「聆听回响」,会配音朗读)",
    vars: ["title", "synopsis", "ending", "choices", "speakers"],
    systemBackground:
      "你是互动影游的编剧,为一个结局写「回响」。玩家打出结局后可以在结局页「聆听回响」:几位关键人物各说一句心里话,配上语音朗读,像故事落幕后他们留给玩家的余音。",
    systemOutput: "",
    jsonFields: [
      {
        name: "echoes",
        desc:
          "1~3 条,数组,每条含 speaker 与 text。speaker 原样抄写说话人清单里的 id;每位说话人最多一条,优先选和这个结局关系最深的人物,本线主角尽量不说。" +
          "text 是这个人物在这个结局之后说的一句话,15~50 字(最多 120 字):用他自己的口吻和称呼,对主角说或自言自语,带出这个结局对他意味着什么;能呼应玩家做过的选择更好",
      },
    ],
    systemForbidden: [
      "speaker 只能取说话人清单里的 id",
      "不复述剧情经过,不剧透其他结局",
      "台词里不写括号动作、舞台说明和 @ 记号",
      "不使用 markdown",
      "JSON 字符串值内不要出现英文双引号,引用一律用「」",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n\n本结局:\n{{ending}}\n\n走到这个结局时玩家的选择:\n{{choices}}\n\n" +
      "说话人清单(每行:id|名字|设定|剧情片段):\n{{speakers}}",
    format: "json",
    maxTokens: 4000,
    temperature: 0.8,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        ending: String(input.ending ?? ""),
        choices: String(input.choices ?? "") || "(没有选择,或还没有走到这里的选法)",
        speakers: String(input.speakers ?? ""),
      };
    },
  },

  "chapter.recap": {
    key: "chapter.recap",
    summary: "章节结算:为一章写完成事件与几条带条件的人物评语(章节结算页「他人眼中的你」,会配音朗读)",
    vars: ["title", "synopsis", "chapter", "scenes", "variables", "speakers"],
    systemBackground:
      "你是互动影游的编剧,为一章写「章节结算」。玩家走完一章时看到结算页:一句完成事件概括这一章他做成了什么,再由几位人物各说一句对玩家的看法(「他人眼中的你」),配上语音朗读。" +
      "评语可以带条件:按玩家在这一章做过的选择(变量)说不同的话;每位人物只会显示一条,带条件且条件成立的优先,其次是不带条件的那条,最多显示三位。",
    systemOutput: "",
    jsonFields: [
      {
        name: "event",
        desc: "完成事件,一句话,8~30 字(最多 60 字):这一章玩家做成了什么,像成就的名字或章末旁白,不剧透后面的章节",
      },
      {
        name: "quotes",
        desc:
          "3~6 条评语,数组,每条含 speaker、text,可选 condition。speaker 原样抄写说话人清单里的 id。" +
          "text 是这个人物在本章结束时对玩家的看法,15~50 字(最多 120 字),用他自己的口吻和称呼。" +
          "condition 只在这句话依赖玩家的选择时写,格式 {\"var\":变量名,\"entity\":实体(变量清单里 entity 列不是 - 时才写),\"op\":\"eq|ne|gt|gte|lt|lte\",\"value\":值},多个条件用 {\"all\":[…]} 或 {\"any\":[…]} 组合;var、entity 原样抄变量清单,value 的类型与变量类型一致(布尔写 true/false,数字不加引号)。" +
          "每位说话人至少要有一条不带条件的评语兜底;同一位说话人的几条带条件评语说的是不同选择下的看法",
      },
    ],
    systemForbidden: [
      "speaker 只能取说话人清单里的 id;condition 只能引用变量清单里的变量",
      "不复述剧情经过,不剧透后面的章节",
      "台词里不写括号动作、舞台说明和 @ 记号",
      "不使用 markdown",
      "JSON 字符串值内不要出现英文双引号,引用一律用「」",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n\n本章:{{chapter}}\n\n本章各幕(每行:标题|简介|内容|进入时改的变量|选项与它改的变量):\n{{scenes}}\n\n" +
      "变量清单(每行:var|entity|类型|初值|范围|说明|本章有没有改它):\n{{variables}}\n\n" +
      "说话人清单(每行:id|名字|设定|本章片段):\n{{speakers}}",
    format: "json",
    maxTokens: 12000, // 路由到 M3 推理模型:think 段也计 token,4000 在线上被思考段吃光(finish=length,P-60)
    temperature: 0.8,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        chapter: String(input.chapter ?? ""),
        scenes: String(input.scenes ?? ""),
        variables: String(input.variables ?? "") || "(没有变量,评语都不带条件)",
        speakers: String(input.speakers ?? ""),
      };
    },
  },
};

export const SKILLS: Record<string, SkillDef> = {
  // ---------- 设定集卡简介扩写:按类型拆三个 skill(prompt 模板所见即所得,admin 可分别调整;
  // custom 类型共用 item 的。类型纪律写死在各自模板里——场景简介出现人物会污染定场图,
  // imageset 模板要求纯画面无人物,两头打架) ----------
  ...makeProfileExpandSkills(),

  // ---------- 写提示词(修订 ADR-026,分镜改版第 2B 期) ----------
  // 视频提示词和 AI 图片节点的画面提示词各一个 skill(以前一个 skill 同时出两段)。
  // 输入由 @actiwave/canvas-model 的 promptWriteInputOf 组装(和「剧本已改」的指纹出自同一份内容),
  // 调用方再补上字数上限、草稿(AI 润色时是创作者自己写的那段)和画面时刻(只有出图的有)。
  // 输出就是要存下的提示词原文(text 格式)。作品选的写提示词的模型优先于这里的路由。

  "shot.beat.videoprompt": {
    key: "shot.beat.videoprompt",
    summary: "拍的视频提示词:分镜信息 + 画风 + @ 到的设定 → 发给视频模型的原文(AI 写、重写、润色)",
    vars: ["intent", "tone", "scene", "lighting", "camera", "audio", "duration", "style", "entities", "prevBeat", "limit", "draft"],
    systemBackground: "你是互动影游的视频生成 prompt 工程师,把结构化分镜信息写成发给视频模型的提示词。",
    systemOutput: [
      "视频提示词——结构化时间轴文档,依次包含以下小节:",
      "出场角色:每个角色的外形要点(来自实体摘要;禁止编造摘要之外的外形数值或设定)。",
      "背景场景:场景与关键道具的空间关系。",
      "参考图使用规则(固定样板,逐字保留):",
      "角色参考图:只参考此图中的角色形象;不参考角度、构图、姿势、表情;若此参考图是角色多视图,则必须确保角色不能重复出现(除非明确要求角色分身)。",
      "场景参考图:只参考此图中的场景位置、大小、形状、结构关系;不参考角度、构图、多角色站位;氛围、色调、光影、元素风格等根据剧情内容来酌情参考。",
      "道具参考图:只参考此图中的道具大小、形状、结构;不参考角度、构图、位置;具有正反面或多角度差异的道具需符合正反面逻辑。",
      "前一拍:上一拍画面摘要(保持动作、站位、光线的连续性;首拍则概述本镜开场状态)。",
      "分段描述:按总时长拆 1~3 个时间段(如「0-2 秒:」),每段含:画面 / 禁止(面部畸变、无关人物、色调漂移、物理不合理等) / 约束(必须保持的连贯性,肯定式) / 站位与朝向 / 运镜 / 音效。",
      "输出约束:编号列出跨段一致性要求(角色面部发型服装连贯、道具物理尺寸一致、光线方向随时间合理推进、运镜速度符合情绪等)。",
      "结尾附「[视觉风格:…]」。",
      "创作者给了草稿时,在草稿的基础上润色:保留它的意图、镜头和措辞重点,补齐缺的小节,改正和分镜信息冲突的地方。",
      "只输出提示词正文,不加标题、解释或 markdown 围栏;总字数不超过给定的上限。",
    ].join("\n"),
    systemForbidden: [
      "以肯定式描述为主(「禁止」小节除外)",
      "不添加分镜信息之外的新事实;实体摘要里没有的外形细节不要臆造",
      "对白原样保留,不改写",
      "导演意图和结局基调只用来把握情绪和节奏,不要把这类抽象的话原样写进提示词",
    ].join(";\n"),
    userTemplate: [
      "镜头意图:{{intent}}",
      "结局基调:{{tone}}",
      "画面内容:{{scene}}",
      "景别与运镜:{{camera}}",
      "光影氛围:{{lighting}}",
      "声音:{{audio}}",
      "总时长:{{duration}} 秒",
      "视觉风格:{{style}}",
      "出场角色实体摘要(参考图对应这些实体):",
      "{{entities}}",
      "前一拍:{{prevBeat}}",
      "字数上限:{{limit}} 字",
      "创作者的草稿:{{draft}}",
    ].join("\n"),
    format: "text",
    maxTokens: 12000, // M3 推理段计入 token + 长文档(实测 800 会在思考段截断,给足)
    temperature: 0.7,
    variables(input) {
      return promptWriteVariables(input);
    },
  },

  "shot.beat.imageprompt": {
    key: "shot.beat.imageprompt",
    summary: "AI 图片节点的画面提示词:分镜信息 + 画风 + @ 到的设定 → 一张定格画面的描述(首帧、尾帧;AI 写、重写、润色)",
    vars: ["moment", "intent", "tone", "scene", "lighting", "camera", "audio", "duration", "style", "entities", "prevBeat", "limit", "draft"],
    systemBackground: "你是互动影游的分镜画面 prompt 工程师,把结构化分镜信息写成出图模型用的画面提示词,画的是这一拍某一时刻的定格画面。",
    systemOutput: [
      "画面提示词——一段连贯的中文画面定格描述:出场主体的外形/服装/状态、场景与关键道具、构图与视角、氛围光影;以「[视觉风格:…]」一段收尾,带出画风;不用列表,不分段标签。",
      "只描述一个单一完整的镜头画面,画的是给定的画面时刻(这一拍开始时或结束时);不写对白原文,不用书名号和引号。",
      "创作者给了草稿时,在草稿的基础上润色:保留它的意图和构图,补齐缺的要素,改正和分镜信息冲突的地方。",
      "只输出提示词正文,不加标题、解释或 markdown 围栏;总字数不超过给定的上限。",
    ].join("\n"),
    systemForbidden: [
      "不添加分镜信息之外的新事实;实体摘要里没有的外形细节不要臆造",
      "不用「分层」「上下两部分」「立绘」「设定图」「示意图」「分镜板」这类词,它们会把画面引向带文字的图解版式(P-90)",
      "导演意图和结局基调只用来把握情绪,不要把这类抽象的话原样写进提示词",
    ].join(";\n"),
    userTemplate: [
      "画面时刻:{{moment}}",
      "镜头意图:{{intent}}",
      "结局基调:{{tone}}",
      "画面内容:{{scene}}",
      "景别与运镜:{{camera}}",
      "光影氛围:{{lighting}}",
      "声音(只用来理解画面,不写进提示词):{{audio}}",
      "这一拍时长:{{duration}} 秒",
      "视觉风格:{{style}}",
      "出场角色实体摘要(参考图对应这些实体):",
      "{{entities}}",
      "前一拍:{{prevBeat}}",
      "字数上限:{{limit}} 字",
      "创作者的草稿:{{draft}}",
    ].join("\n"),
    format: "text",
    maxTokens: 8000,
    temperature: 0.7,
    variables(input) {
      return {
        ...promptWriteVariables(input),
        moment: String(input.moment ?? "") || "这一拍开始时的画面",
      };
    },
  },

  // ---------- 设定集图组 skill(imageset):userTemplate 渲染结果 = 每槽位一张图的 prompt ----------
  // system 三段全空:图片模型只收 prompt 不发消息组,system 配置不参与生图(admin 编辑器会注明)。
  // 措辞纪律(实测 image-01):背景必须肯定式「纯白色背景」,「纯色」会被画成彩色底;
  // 主体唯一用正面强调(只画人物本身/环境本身/物品本体)+ 关键负面强化(场景「不出现任何人物」,
  // 人物多视图加「单人画面」防镜像双人);「设定图/设定卡」「立绘」类词会引导模型渲染带标注的卡片或线稿三视图,禁用(P-90);
  // 文字禁令放句尾强调。
  // 画风不写死:{{stylePrompt}} 从项目 stylePrompt 继承(空则代码兜底「水彩手绘风」),admin 可调整其在模板中的位置。

  "codex.entity.character.imageset.generate": {
    key: "codex.entity.character.imageset.generate",
    summary: "设定集人物图组:头像特写 + 全身四朝向(每槽位一张,共 5 张)",
    vars: ["name", "profile", "visualPrompt", "compositionHint", "stylePrompt"],
    systemBackground: "",
    systemOutput: "",
    systemForbidden: "",
    userTemplate:
      "游戏角色形象图:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。背景必须是纯白色,不得出现任何街景、室内、自然环境、天气或环境光影;画面中只有这一个人物(随身配饰与持物可保留)。{{stylePrompt}} 仅约束人物造型与画风的色调质感,不得据此渲染任何背景环境。这是一张单一完整的画面,不是三视图、多视图拼版或带标注的设定稿。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
    format: "text",
    maxTokens: 0, // 生图参数不走 LLM 路由的 token/温度,占位 0
    temperature: 0,
    variables(input) {
      return {
        name: String(input.name ?? "未命名"),
        profile: String(input.profile ?? ""),
        visualPrompt: String(input.visualPrompt ?? ""),
        compositionHint: String(input.compositionHint ?? "画面中只有主体本身,居中"),
        stylePrompt: String(input.stylePrompt ?? "") || "水彩手绘风",
      };
    },
  },
  "codex.entity.scene.imageset.generate": {
    key: "codex.entity.scene.imageset.generate",
    summary: "设定集场景图组:全景定场(1 张;场景本体即内容,不留白底)",
    vars: ["name", "profile", "visualPrompt", "compositionHint", "stylePrompt"],
    systemBackground: "",
    systemOutput: "",
    systemForbidden: "",
    userTemplate:
      "游戏场景概念图:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯环境空景,只画环境本身,不出现任何人物。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
    format: "text",
    maxTokens: 0,
    temperature: 0,
    variables(input) {
      return {
        name: String(input.name ?? "未命名"),
        profile: String(input.profile ?? ""),
        visualPrompt: String(input.visualPrompt ?? ""),
        compositionHint: String(input.compositionHint ?? "场景全景,广角定场构图"),
        stylePrompt: String(input.stylePrompt ?? "") || "水彩手绘风",
      };
    },
  },
  "codex.entity.item.imageset.generate": {
    key: "codex.entity.item.imageset.generate",
    summary: "设定集物品图组:本体正面图(1 张;item/custom 共用)",
    vars: ["name", "profile", "visualPrompt", "compositionHint", "stylePrompt"],
    systemBackground: "",
    systemOutput: "",
    systemForbidden: "",
    userTemplate:
      "游戏道具素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,轻微投影,只画物品本体。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
    format: "text",
    maxTokens: 0,
    temperature: 0,
    variables(input) {
      return {
        name: String(input.name ?? "未命名"),
        profile: String(input.profile ?? ""),
        visualPrompt: String(input.visualPrompt ?? ""),
        compositionHint: String(input.compositionHint ?? "画面中只有该物品本体,居中"),
        stylePrompt: String(input.stylePrompt ?? "") || "水彩手绘风",
      };
    },
  },

  // ---------- 新建向导 skill(ADR-038):三段式 AI 能力,与既有 skill 同权管理 ----------
  // 产物字段与 @actiwave/api contract/wizard.ts 的 zod schema 单源对齐(videoprompt 范式);
  // 语义产物(中文实体名/自由景别文本)由 server assemble 阶段修正为合法 DSL,纪律不依赖模型自觉。

  "wizard.polish": {
    key: "wizard.polish",
    summary: "新建向导:润色叙事根与画风,附作品名建议",
    vars: ["narrativeRoot", "stylePrompt"],
    systemBackground: "你是互动影游的创意策划,帮作者把粗略的故事灵感打磨成可执行的创作基底。",
    systemOutput: "",
    jsonFields: [
      {
        name: "narrativeRoot",
        desc: "润色后的叙事根——一段 150~400 字中文:故事的核心冲突、主角与处境、悬念走向;保留作者原意,只做补全与提炼,不改设定。",
      },
      {
        name: "stylePrompt",
        desc: "画风描述——30~120 字中文:画面风格、色调、光影质感、时代与地域质感(可作美术生成的统一风格锚)。",
      },
      {
        name: "titleSuggestions",
        desc: "3~5 个作品名建议(字符串数组):贴合故事气质,长短皆可,避免与常见游戏名重复;纯名字本身,不要带书名号《》或任何引号。",
      },
    ],
    systemForbidden: [
      "不改变作者的核心设定与故事走向",
      "不使用 markdown;所有字段用中文(作品名可含少量英文)",
      "JSON 字符串值内不要出现英文双引号——引用对白/词语一律用中文引号「」",
    ].join("\n"),
    userTemplate: "我的叙事根:{{narrativeRoot}}\n我想要的画风:{{stylePrompt}}",
    format: "json",
    maxTokens: 8000, // M3 推理模型 think 段计 token,预算给足
    temperature: 0.8,
    variables(input) {
      return {
        narrativeRoot: String(input.narrativeRoot ?? ""),
        stylePrompt: String(input.stylePrompt ?? "") || "(未填,请依据叙事根给出匹配的画风)",
      };
    },
  },

  "wizard.design": {
    key: "wizard.design",
    summary: "新建向导:世界观定稿(叙事根/画风/简介+设定集 4~6 实体+1 变量)",
    vars: ["narrativeRoot", "stylePrompt", "styleTemplate"],
    systemBackground: "你是互动影游的世界观设计师,为新作品搭建最小而完整的设定集。",
    systemOutput: "",
    jsonFields: [
      { name: "premise", desc: "定稿叙事根——150~400 字中文:核心冲突、主角与处境、悬念走向。" },
      { name: "stylePrompt", desc: "定稿画风——30~120 字中文,兼容作者给的画风与所选风格模板的气质。" },
      { name: "synopsis", desc: "作品简介——50~120 字中文(作品卡片展示用),吊起好奇心,不剧透结局。" },
      {
        name: "entities",
        desc: "设定集实体数组,恰好 4~6 张:2~4 张 character(第一张 character 必须是本作主角,其余为关键配角)、1~2 张 scene(故事发生的关键场景)、0~1 张 item(关键道具)。每张:{type, name(中文,2~6 字), profile(80~200 字中文设定), visualPrompt(30~100 字中文画面描述;scene 只写环境氛围,严禁出现人物)}。",
      },
      {
        name: "variable",
        desc: "一个数值变量:{key(英文 camelCase,如 trust/courage/clue), name(中文名,2~6 字), initial(初始值,通常 0), min, max}(整数;min<max,initial 在两者之间)。语义=玩家的关键抉择会增减它,并在结局处分流。",
      },
    ],
    systemForbidden: [
      "实体数量必须 4~6 张;variable.key 只能是英文与数字(camelCase)",
      "scene 的 profile 与 visualPrompt 不得出现人物或人物动作",
      "不使用 markdown;除 variable.key 外全部中文",
      "JSON 字符串值内不要出现英文双引号——引用词语一律用中文引号「」",
    ].join("\n"),
    userTemplate: "叙事根:{{narrativeRoot}}\n画风:{{stylePrompt}}\n风格模板:{{styleTemplate}}",
    format: "json",
    maxTokens: 28000,
    temperature: 0.8,
    variables(input) {
      return {
        narrativeRoot: String(input.narrativeRoot ?? ""),
        stylePrompt: String(input.stylePrompt ?? "") || "(未填,请依据叙事根给出匹配的画风)",
        styleTemplate: String(input.styleTemplate ?? "") || "(未选择,自由发挥)",
      };
    },
  },

  "wizard.story.shots": {
    key: "wizard.story.shots",
    summary: "新建向导:故事线前段(5 剧情分镜+1 选择卡),拍描述用 @实体名 引用",
    vars: ["title", "premise", "stylePrompt", "entities", "variableDesc"],
    systemBackground: "你是互动影游的编剧,写一条 5 分镜单线故事的前段(不含结局)。",
    systemOutput: "",
    jsonFields: [
      {
        name: "shots",
        desc: "恰好 5 个剧情分镜,按播放顺序。每个:{title(2~6 字中文), intent(一句话导演意图,可省), beats(1~3 拍;每拍:{description(40~150 字中文画面与动作描述,出场实体用「@实体名」引用), shotSize(从 全景/大远景/远景/中远景/中景/中近景/近景/特写/大特写/全身景/半身景/头肩景 中选), cameraMove(从 固定/推/拉/摇/移/跟/升降/环绕/手持 中选), lighting(光影一句,可省), dialogue(0~3 行 {speaker(实体名或「旁白」), text};对白精炼,推动剧情), sfx(音效一句,可省)})}。故事在第 5 镜留下悬念,不要写结局。",
      },
      {
        name: "choice",
        desc: "一张选择卡,挂在第 atShotIndex(0~3,填整数;其后的分镜仍在两个结局之前)个分镜的最后一拍:{atShotIndex, narration(选择时的叙述,20~60 字,点明抉择张力), options(2~3 个选项,每个 {label(10~25 字,有情感重量), effect(对变量的整数增减,如 1 或 -1)})}。",
      },
    ],
    systemForbidden: [
      "description 里的 @引用只能使用设定集实体名单中的名字;对白 speaker 只能是实体名或「旁白」",
      "剧情分镜恰好 5 个;每镜 beats 不超过 3 拍;不要写结局",
      "不使用 markdown;全部中文",
      "JSON 字符串值内不要出现英文双引号——对白/引用一律用中文引号「」",
    ].join("\n"),
    userTemplate:
      "作品名:{{title}}\n叙事根:{{premise}}\n画风:{{stylePrompt}}\n设定集实体(仅可引用这些名字):{{entities}}\n变量:{{variableDesc}}\n(只写 5 个剧情分镜与 1 张选择卡,结局另写)",
    format: "json",
    maxTokens: 20000,
    temperature: 0.8,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        premise: String(input.premise ?? ""),
        stylePrompt: String(input.stylePrompt ?? ""),
        entities: String(input.entities ?? ""),
        variableDesc: String(input.variableDesc ?? ""),
      };
    },
  },

  "wizard.story.endings": {
    key: "wizard.story.endings",
    summary: "新建向导:故事线双结局(正向收束/负向落点,与前段选择呼应)",
    vars: ["title", "premise", "shotsSummary", "choiceSummary", "variableDesc", "entities"],
    systemBackground: "你是互动影游的编剧,为已写好前段(5 分镜+选择卡)的故事写两个结局分镜。",
    systemOutput: "",
    jsonFields: [
      {
        name: "endings",
        desc: "恰好 2 个结局分镜:{tone(第一个 \"good\"、第二个 \"bad\"), title(2~6 字), beats(1~2 拍;每拍结构同分镜拍:{description(40~150 字中文,@实体名 引用), shotSize(从 全景/远景/中景/近景/特写 等词表选), cameraMove(从 固定/推/拉/摇/移/跟/升降/环绕/手持 中选), lighting(可省), dialogue(0~2 行 {speaker(实体名或「旁白」), text}), sfx(可省)})}。good=玩家正向选择累积后的收束(释然/真相/和解),bad=负向累积后的落点(遗憾/失去/悬置);两个结局画面与余韵须实质不同。",
      },
    ],
    systemForbidden: [
      "结局恰好 2 个(good 在前 bad 在后);每个结局 beats 不超过 2 拍",
      "description 里的 @引用只能使用设定集实体名单中的名字;对白 speaker 只能是实体名或「旁白」",
      "不使用 markdown;除 tone 外全部中文",
      "JSON 字符串值内不要出现英文双引号——对白/引用一律用中文引号「」",
    ].join("\n"),
    userTemplate:
      "作品名:{{title}}\n叙事根:{{premise}}\n前段分镜:{{shotsSummary}}\n玩家抉择:{{choiceSummary}}\n设定集实体(仅可引用这些名字):{{entities}}\n变量:{{variableDesc}}\n(写 good/bad 两个结局分镜)",
    format: "json",
    maxTokens: 16000,
    temperature: 0.8,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        premise: String(input.premise ?? ""),
        shotsSummary: String(input.shotsSummary ?? ""),
        choiceSummary: String(input.choiceSummary ?? ""),
        entities: String(input.entities ?? ""),
        variableDesc: String(input.variableDesc ?? ""),
      };
    },
  },

  // ---------- 作品主题(ADR-053 T7):读作品文字与图片,给 3 套候选主题 ----------
  // 产物 schema 单源 @actiwave/theme AiThemeOutputSchema;服务端 normalizeTheme 归一并推导修正,纪律不依赖模型自觉。
  "work.theme": {
    key: "work.theme",
    summary: "作品主题:读简介、画风与封面/场景图,给 3 套长卷与播放器主题候选",
    vars: ["title", "synopsis", "stylePrompt", "storylines", "endings", "feeling", "basePalette", "catalog", "direction"],
    systemBackground:
      "你是互动影游的视觉设计师。作品的剧情长卷、剧情回廊与播放器共用一套主题(色板 + 形状 + 纹理),你要为这部作品设计主题。",
    systemOutput: "",
    jsonFields: [
      {
        name: "candidates",
        desc:
          "恰好 1 套候选,按「本次方向」设计(另外两个方向由其他请求负责,不要写)。" +
          "这一套含 name、reason、keywords、mode(light/dark)、palette、frame、plaque、track{style,meander}、ending、marker、texture、font,可选 ornament 与 player;" +
          "player 是播放器版式(title 主菜单、subtitle 字幕、choices 选项、button 按钮、panel 面板底板、ending 结局页、controls 游戏内控件),只从清单里选,几项要像一套,拿不准就省略整个 player,按纹样包的默认版式;" +
          "palette 必须恰好包含六个键,值均为 #rrggbb:bg 舞台底色、ink 文字色、primary 主色(路线与当前位置)、exit 出口色(通往其他剧情线)、idle 闲置色(未走过的路线)、accent 强调色(条件闸与结局点缀);" +
          "形状与纹理只能从给定清单里选。色板要求:ink 与 bg 对比度至少 4.5:1;primary 在 bg 上醒目,且不要用接近错误红(#bd3547)的红色;" +
          "有封面基线色板时,至少一套从中取色。",
      },
    ],
    systemForbidden: [
      "不要输出 CSS、SVG、HTML 或任何代码片段",
      "不要自造清单之外的形状、纹理或纹样包 id",
      "不要照抄任何现有游戏或品牌的配色与名称",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n简介:{{synopsis}}\n画风:{{stylePrompt}}\n剧情线:{{storylines}}\n结局:{{endings}}\n" +
      "作者想要的感觉:{{feeling}}\n封面基线色板:{{basePalette}}\n\n可选项清单:\n{{catalog}}\n\n附图(如有)依次为封面与场景图,可作为取色与气质参考。\n\n本次方向(只写这一套):{{direction}}",
    format: "json",
    maxTokens: 8000,
    temperature: 0.9,
    effort: "medium",
    images(input) {
      return Array.isArray(input.images) ? (input.images as ImageSource[]) : [];
    },
    variables(input) {
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x).join("、") : "");
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        stylePrompt: String(input.stylePrompt ?? "") || "(未配置画风)",
        storylines: list(input.storylines) || "(只有主线)",
        endings: list(input.endings) || "(暂无结局)",
        feeling: String(input.feeling ?? "") || "(未指定,由你判断)",
        basePalette: list(input.basePalette) || "(无封面)",
        catalog: String(input.catalog ?? ""),
        direction: String(input.direction ?? "") || "贴合题材的正统方案",
      };
    },
  },

  // ---------- 图鉴与结局文字起草(ADR-063 C4) ----------
  ...DRAFT_SKILLS,

  // ---------- 作品内容翻译(ADR-074 第 2 期) ----------
  "work.translate": {
    key: "work.translate",
    summary: "作品内容翻译:把一批玩家看得到的文字(名字、旁白、对白、选项、图鉴等)译成另一种语言;先译名字做词表,正文照词表译",
    vars: ["title", "synopsis", "from", "to", "glossary", "items"],
    systemBackground:
      "你是互动影游的本地化译者,把作品里玩家看得到的文字译成另一种语言。译文要读起来像用这种语言原创的作品:自然、有文学性,保留人物的口吻、身份与情绪,旁白保持叙述腔调,选项写成玩家会点的简短动作或回答。" +
      "同一个名字全篇只用一种译法:词表里已有的照用。改编自名著、神话或真实历史的作品,人名、地名、物名、书名用目标语言里通行的写法(如原著原名);原创的人名按目标语言读者好读的方式音译或意译,全篇一致。",
    systemOutput: "",
    jsonFields: [
      {
        name: "items",
        desc:
          "数组,每条含 id 和 text。id 原样抄条目里的 id;text 是这一条的译文。条目一条不漏地都译,不合并、不拆分、不调换顺序",
      },
    ],
    systemForbidden: [
      "原文里的 @{…} 是引用记号(玩家看到的是名字,带高亮):译文里原样保留每一个 @{…},大括号里的字一个都不改,只可以挪到译文里合适的位置;原文没有的引用不要加",
      "有上限的条目不超过上限(字母、字数按条目里写的算)",
      "多行条目(别称)逐行翻译,一行一个,行数与原文相同",
      "不加译注、括号说明、拼音标注,不使用 markdown",
      "译文里需要引号时用弯引号 “ ” ‘ ’,不用直双引号",
    ].join(";\n"),
    userTemplate:
      "作品:{{title}}\n作品简介:{{synopsis}}\n\n从{{from}}译成{{to}}。\n\n词表(已经定下的译名,照用):\n{{glossary}}\n\n" +
      "要翻译的条目(每行一条 JSON:id、where 是它在作品里的位置、limit 是长度上限、text 是原文):\n{{items}}",
    format: "json",
    maxTokens: 12000, // 推理模型的思考段也计 token(P-60);一批正文至多约 1000 字原文,英文译文约 1000 token
    temperature: 0.3,
    variables(input) {
      return {
        title: String(input.title ?? "未命名"),
        synopsis: String(input.synopsis ?? "") || "(未填写)",
        from: String(input.from ?? "中文"),
        to: String(input.to ?? "英文"),
        glossary: String(input.glossary ?? "") || "(还没有,这一批就是名字)",
        items: String(input.items ?? ""),
      };
    },
  },
};

/** 实体类型 → imageset skill key(item/custom 共用 item 的) */
export const IMAGESET_SKILL_OF_TYPE: Record<"character" | "scene" | "item" | "custom", string> = {
  character: "codex.entity.character.imageset.generate",
  scene: "codex.entity.scene.imageset.generate",
  item: "codex.entity.item.imageset.generate",
  custom: "codex.entity.item.imageset.generate",
};

/** [legacy] 拆分前(ADR-032 之前)物化/默认过的整段 system_prompt 集合,仅迁移比对用,勿改:
 *  onModuleInit 把等于这些值的行清 NULL(回落新三段代码默认),真改过的保留走 legacy 兜底。
 *  除拆分前的 videoprompt 整段与空串外,还含 profile.expand 拆三键时物化的三个旧默认整段(语义=新三段拼装)。 */
export const LEGACY_FLAT_SYSTEM_PROMPTS: readonly string[] = [
  "",
  "你是互动影游的编剧助手。帮作者扩写人物卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,聚焦人物本身的性格与外观要点,不写剧情,不使用 markdown。",
  "你是互动影游的编剧助手。帮作者扩写场景卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,只写环境与氛围(空间、光线、天气、时代与生活痕迹),不要出现人物或人物动作——人物属于角色卡,且本场景的定场图生成要求画面无人物,不写剧情,不使用 markdown。",
  "你是互动影游的编剧助手。帮作者扩写物品卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,聚焦物品本体(形态、材质、用途与来历暗示),不要展开人物,不写剧情,不使用 markdown。",
  [
    "你是互动影游的视频生成 prompt 工程师。把结构化分镜信息改写为两个 prompt,只输出 JSON 对象:{\"shotPrompt\": string, \"motionPrompt\": string},不要 markdown 围栏。",
    "",
    "【shotPrompt=分镜提示词】一段连贯的中文画面定格描述:出场主体的外形/服装/状态、场景与关键道具、构图与视角、氛围光影;结尾附「[视觉风格:…]」一段带出画风;不用列表,不分段标签。",
    "",
    "【motionPrompt=视频运动提示词】结构化时间轴文档,依次包含以下小节:",
    "出场角色:每个角色的外形要点(来自实体摘要;禁止编造摘要之外的外形数值或设定)。",
    "背景场景:场景与关键道具的空间关系。",
    "参考图使用规则(固定样板,逐字保留):",
    "角色参考图:只参考此图中的角色形象;不参考角度、构图、姿势、表情;若此参考图是角色多视图,则必须确保角色不能重复出现(除非明确要求角色分身)。",
    "场景参考图:只参考此图中的场景位置、大小、形状、结构关系;不参考角度、构图、多角色站位;氛围、色调、光影、元素风格等根据剧情内容来酌情参考。",
    "道具参考图:只参考此图中的道具大小、形状、结构;不参考角度、构图、位置;具有正反面或多角度差异的道具需符合正反面逻辑。",
    "前一拍:上一拍画面摘要(保持动作、站位、光线的连续性;首拍则概述本镜开场状态)。",
    "分段描述:按总时长拆 1~3 个时间段(如「0-2 秒:」),每段含:画面 / 禁止(面部畸变、无关人物、色调漂移、物理不合理等) / 约束(必须保持的连贯性,肯定式) / 站位与朝向 / 运镜 / 音效。",
    "输出约束:编号列出跨段一致性要求(角色面部发型服装连贯、道具物理尺寸一致、光线方向随时间合理推进、运镜速度符合情绪等)。",
    "结尾附「[视觉风格:…]」。",
    "",
    "措辞纪律:以肯定式描述为主(「禁止」小节除外);不添加分镜信息之外的新事实;实体摘要里没有的外形细节不要臆造;对白原样保留不改写。",
  ].join("\n"),
];

/** [legacy] userTemplate 的历史代码默认(imageset 第一轮措辞修正所替换),仅迁移比对用,勿改:
 *  物化时代落库的行会盖住代码新默认,onModuleInit 把等于当前/历史默认的 user_template 清 NULL。 */
export const LEGACY_FLAT_USER_TEMPLATES: readonly string[] = [
  // 2026-11-25 前的人物图组默认(「立绘」措辞诱发设定稿,P-90)
  "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。背景必须是纯白色,不得出现任何街景、室内、自然环境、天气或环境光影;画面中只有这一个人物(随身配饰与持物可保留)。{{stylePrompt}} 仅约束人物造型与画风的色调质感,不得据此渲染任何背景环境。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,只画人物本身。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏场景概念图:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯画面,无人物。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏美术素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,轻微投影。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
];
