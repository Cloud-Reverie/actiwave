/**
 * Skill registry(ADR-020):每个 skill = 代码默认配置(消息模板/输出格式/参数)+ 变量计算逻辑。
 * 代码是默认值单源(进 git);admin /admin/llm/skills 可按字段覆盖(ADR-032 结构化:
 * system 三段/json 字段描述/正反例/参数,c_llm_skills,NULL=用默认)。
 * 分工:模板「能引用什么变量」「有哪些 skill」是代码活;文案怎么写、输出格式选什么 admin 可改。
 */
import type { ChatMessage } from "@actiwave/llm";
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
  return [
    { role: "system", content: assembleSystemPrompt(parts) },
    { role: "user", content: renderTemplate(override?.userTemplate ?? def.userTemplate, def.variables(input)) },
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

export const SKILLS: Record<string, SkillDef> = {
  // ---------- 设定集卡简介扩写:按类型拆三个 skill(prompt 模板所见即所得,admin 可分别调整;
  // custom 类型共用 item 的。类型纪律写死在各自模板里——场景简介出现人物会污染定场图,
  // imageset 模板要求纯画面无人物,两头打架) ----------
  ...makeProfileExpandSkills(),

  // ---------- 拍级视频 prompt 聚合(ADR-026) ----------
  // 输入=assembleBeatVideoPrompt 的 segments + 实体摘要 + 前一拍上下文(调用方在 ProjectsService 组装);
  // 输出 JSON {shotPrompt, motionPrompt},经 generateStructured 校验(字段名与 jsonFields 单源对齐)。
  // 纪律三块拆进三段:背景=身份与任务;jsonFields=两个产物的结构要求;禁止=措辞纪律。

  "shot.beat.videoprompt": {
    key: "shot.beat.videoprompt",
    summary: "分镜拍级视频 prompt:8 列+画风+实体锚 → 分镜/运动双提示词(生成视频时锁人物/场景一致性)",
    vars: ["intent", "scene", "lighting", "camera", "audio", "duration", "style", "entities", "prevBeat"],
    systemBackground: "你是互动影游的视频生成 prompt 工程师,把结构化分镜信息改写为分镜与运动两个提示词。",
    systemOutput: "",
    jsonFields: [
      {
        name: "shotPrompt",
        desc: "分镜提示词——一段连贯的中文画面定格描述:出场主体的外形/服装/状态、场景与关键道具、构图与视角、氛围光影;以「[视觉风格:…]」一段收尾,带出画风;不用列表,不分段标签。",
      },
      {
        name: "motionPrompt",
        desc: [
          "视频运动提示词——结构化时间轴文档,依次包含以下小节:",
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
        ].join("\n"),
      },
    ],
    systemForbidden: [
      "以肯定式描述为主(产物「禁止」小节除外)",
      "不添加分镜信息之外的新事实;实体摘要里没有的外形细节不要臆造",
      "对白原样保留,不改写",
    ].join(";\n"),
    userTemplate: [
      "镜头意图:{{intent}}",
      "画面内容:{{scene}}",
      "景别与运镜:{{camera}}",
      "光影氛围:{{lighting}}",
      "声音:{{audio}}",
      "总时长:{{duration}} 秒",
      "视觉风格:{{style}}",
      "出场角色实体摘要(参考图对应这些实体):",
      "{{entities}}",
      "前一拍:{{prevBeat}}",
    ].join("\n"),
    format: "json",
    maxTokens: 12000, // M3 推理段计入 token + 两份长文档(实测 800 会在思考段截断,给足)
    temperature: 0.7,
    variables(input) {
      return {
        intent: String(input.intent ?? "") || "(未填写,按画面内容理解本镜意图)",
        scene: String(input.scene ?? ""),
        lighting: String(input.lighting ?? "") || "(未填写,按画面内容与画风自行定夺)",
        camera: String(input.camera ?? ""),
        audio: String(input.audio ?? "") || "(无对白与音效)",
        duration: String(input.duration ?? ""),
        style: String(input.style ?? "") || "(未配置项目画风,按题材选择统一的影视化画风)",
        entities: String(input.entities ?? "") || "(本拍无 @ 引用实体)",
        prevBeat: String(input.prevBeat ?? "") || "本镜首拍,无前一拍上下文",
      };
    },
  },

  // ---------- 设定集图组 skill(imageset):userTemplate 渲染结果 = 每槽位一张图的 prompt ----------
  // system 三段全空:图片模型只收 prompt 不发消息组,system 配置不参与生图(admin 编辑器会注明)。
  // 措辞纪律(实测 image-01):背景必须肯定式「纯白色背景」,「纯色」会被画成彩色底;
  // 主体唯一用正面强调(只画人物本身/环境本身/物品本体)+ 关键负面强化(场景「不出现任何人物」,
  // 人物多视图加「单人画面」防镜像双人);「设定图/设定卡」类词会引导模型渲染带标注的卡片,禁用;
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
      "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。背景必须是纯白色,不得出现任何街景、室内、自然环境、天气或环境光影;画面中只有这一个人物(随身配饰与持物可保留)。{{stylePrompt}} 仅约束人物造型与画风的色调质感,不得据此渲染任何背景环境。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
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
  "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,只画人物本身。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏场景概念图:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯画面,无人物。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏美术素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,轻微投影。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
];
