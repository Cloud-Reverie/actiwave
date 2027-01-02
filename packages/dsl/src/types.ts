/**
 * 凌波内容格式(DSL)—— schema v1(2026-09-05 定稿,见 code/docs/product/content-model.md)。
 *
 * 三层:设定集(codex 实体卡)/ 分支图(graph)/ 分镜场景(shots)+ 项目配置(meta/style/variables)。
 * 边界:DSL 只装内容与结构;生成产物、生成状态、资产文件属平台资产系统,一律经 AssetRef 引用。
 * 校验分两层:本文件 schema 只管单体结构;跨引用(边指向、实体类型、变量声明)在 validate.ts。
 */
import { z } from "zod";
import { GenPrompt, PROMPT_TEXT_MAX } from "./prompt";

/** 内容格式主版本号。发布 Bundle 必须携带;升级版本 = 运行时按 SUPPORTED_SCHEMA_VERSION 承诺兼容。 */
export const SCHEMA_VERSION = 1;

/** 资产引用:剧本中所有对平台资产系统(图/音/视频文件)的引用统一走这个结构。 */
export const AssetRef = z.object({
  assetId: z.string().min(1),
  /** 变体槽(如场景卡白天/夜晚、角色服装),语义由使用方约定 */
  variant: z.string().optional(),
});

export type AssetRef = z.infer<typeof AssetRef>;

// ---------- 标识 ----------

/** 实体/节点/分镜的稳定 ID:项目内唯一的人类可读 slug(不靠数组下标,编辑器重排不破坏引用) */
export const EntityId = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/);
export type EntityId = z.infer<typeof EntityId>;

/**
 * 分镜内部元素(拍、台词)的稳定 id:同一个分镜里唯一,改动、配音、译文都按它找回这一项,不按位置。
 * 新建一律由 newContentId 生成(beat_/line_ 加 12 位十六进制);存量数据的拍 id 历来由各处生成,写法不一,所以只限长度。
 */
export const ContentId = z.string().min(1).max(200);
export type ContentId = z.infer<typeof ContentId>;

/**
 * 模型标识(ADR-082):平台模型的稳定名字(如 minimax-h3-jdo),作品、拍、节点里存它,不存数据库 id。
 * 小写字母数字,用连字符分段,最长 64(和 c_ai_models.key 的检查约束一致)。
 */
export const ModelKey = z.string().max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "模型标识只能用小写字母、数字和连字符");
export type ModelKey = z.infer<typeof ModelKey>;

/** 变量名:camelCase */
export const VarKey = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,63}$/);
export type VarKey = z.infer<typeof VarKey>;

// ---------- 变量与条件 ----------

export const VarType = z.enum(["number", "boolean", "string"]);
export type VarType = z.infer<typeof VarType>;

export const VarValue = z.union([z.number(), z.boolean(), z.string()]);
export type VarValue = z.infer<typeof VarValue>;

/**
 * 变量声明(ADR-028):entity 缺省=全局变量;带 entity=实体变量(如 顾晚秋.好感度),
 * (entity ?? 全局, key) 联合唯一。实体归属的语义由使用方(好感度/信任…)约定。
 * 不做「主角.X」间接引用——多剧情流结构下玩家角色线内恒定,直接写实体名。
 */
export const VariableDecl = z.object({
  key: VarKey,
  entity: EntityId.optional(),
  type: VarType,
  initial: VarValue,
  min: z.number().optional(),
  max: z.number().optional(),
  description: z.string().optional(),
});
export type VariableDecl = z.infer<typeof VariableDecl>;

/** 变量的显示名(实体变量显示为 实体.变量;校验消息/编辑器共用) */
export function displayVar(entity: string | undefined, key: string): string {
  return entity ? `${entity}.${key}` : key;
}

/** 比较算子;布尔用 eq true/false 表达 */
export const VarOperator = z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]);
export type VarOperator = z.infer<typeof VarOperator>;

/**
 * 条件树(分支边守卫):组合节点 {all|any|not} 递归,叶子 {var, op, value} 或 {visited, value}。
 * 刻意不做自由表达式字符串——可校验、可视化编辑、运行时零解析。
 */
export interface Condition {
  all?: Condition[];
  any?: Condition[];
  not?: Condition;
  var?: string;
  /** 实体变量归属(ADR-028;缺省=全局变量) */
  entity?: EntityId;
  op?: z.infer<typeof VarOperator>;
  /** 本局去没去过这一章(ADR-097;章节 id,value 为 true = 去过,false = 没去过);省得为前后呼应专门建变量 */
  visited?: EntityId;
  value?: VarValue;
}

export const Condition: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(Condition) }),
    z.object({ any: z.array(Condition) }),
    z.object({ not: Condition }),
    z.object({ var: VarKey, entity: EntityId.optional(), op: VarOperator, value: VarValue }),
    z.object({ visited: EntityId, value: z.boolean() }),
  ]),
);

/** 变量效果(分镜/选项执行时的变量写操作;entity 缺省=全局变量) */
export const VarEffect = z
  .object({
    key: VarKey,
    entity: EntityId.optional(),
    op: z.enum(["set", "add"]),
    value: VarValue,
  })
  .refine((e) => e.op !== "add" || typeof e.value === "number", {
    message: "add 仅适用于 number 变量",
  });
export type VarEffect = z.infer<typeof VarEffect>;

// ---------- 设定集(实体卡) ----------

/**
 * 设定图的画面提示词(ADR-098):AI 写的或自己写的才存;跟随档案时不存,出图时按档案现拼。
 * basis = AI 写的时候档案拼出来的那段的指纹(服务端算):对不上了就是「档案已改」。
 */
export const CodexImagePrompt = z
  .object({
    src: z.enum(["ai", "mine"]),
    text: z.string().min(1).max(PROMPT_TEXT_MAX),
    basis: z.string().max(80).optional(),
    writtenAt: z.string().min(1).max(40),
  })
  .strict();
export type CodexImagePrompt = z.infer<typeof CodexImagePrompt>;

/** 一张设定图怎么出(ADR-098):提示词缺省跟随档案;模型缺省用后台默认的;count = 一轮出几张 */
export const CodexImageGen = z
  .object({
    prompt: CodexImagePrompt.optional(),
    modelKey: ModelKey.optional(),
    count: z.number().int().min(1).max(4).optional(),
  })
  .strict();
export type CodexImageGen = z.infer<typeof CodexImageGen>;

/** 视觉锚点槽位:用途标签开放(front/side/expression_angry/night/…),数量不定死 */
export const VisualSlot = z.object({
  slot: z.string().min(1),
  asset: AssetRef,
  /** 该槽位在卡基础描述之上的补充描述 */
  prompt: z.string().optional(),
});
export type VisualSlot = z.infer<typeof VisualSlot>;

/**
 * 实体卡(设定集)。type 开放枚举:item/custom 为预留(MVP 只消费 character/scene,
 * 解析端对未知类型应宽容忽略——向前兼容)。
 */
/**
 * 图鉴资料(播放器皮肤 C2a,ADR-063):玩家在图鉴、出场卡、收录提示里看到的内容,只生成、不自动应用 AI 草稿。
 * 缺省 = 进图鉴、开提示;visible:false 不进图鉴也不高亮;announce:false 只关出场卡与收录提示(仍收录、仍高亮)。
 * title 头衔与 intro 一句介绍由出场卡、身份题卡、人名题卡共用;aliases 是字幕里也算提到的别称;
 * related 是相关条目(改编时随实体 id 重映射,剧本文件里写名称)
 */
export const EntityPlayer = z
  .object({
    visible: z.boolean().optional(),
    title: z.string().max(20).optional(),
    intro: z.string().max(40).optional(),
    bio: z.string().max(600).optional(),
    aliases: z.array(z.string().trim().min(1).max(20)).max(5).optional(),
    related: z.array(EntityId).max(8).optional(),
    announce: z.boolean().optional(),
  })
  .strict();
export type EntityPlayer = z.infer<typeof EntityPlayer>;

/** 图鉴资料去掉空项(文字 trim、去重、缺省值不写);全空返回 undefined(= 清除) */
export function cleanEntityPlayer(p: EntityPlayer): EntityPlayer | undefined {
  const out: EntityPlayer = {};
  if (p.visible === false) out.visible = false;
  if (p.announce === false) out.announce = false;
  for (const k of ["title", "intro", "bio"] as const) {
    const v = p[k]?.trim();
    if (v) out[k] = v;
  }
  const aliases = [...new Set((p.aliases ?? []).map((a) => a.trim()).filter(Boolean))];
  if (aliases.length) out.aliases = aliases;
  const related = [...new Set(p.related ?? [])];
  if (related.length) out.related = related;
  return Object.keys(out).length ? out : undefined;
}

export const EntityCard = z.object({
  id: EntityId,
  type: z.enum(["character", "scene", "item", "custom"]),
  name: z.string().min(1),
  /** 叙事锚点(人设/性格/口吻):LLM 写台词/改剧情时注入;纯视觉型实体可空 */
  profile: z.string().max(20_000).default(""),
  /** 视觉锚点:基础 prompt 片段(prompt 组装时与镜头描述拼合)+ 定妆/定场照槽位 */
  visual: z.object({
    prompt: z.string(),
    slots: z.array(VisualSlot).default([]),
    /** 定妆照(ADR-056):独立单图,不占槽位;全片引用这个人物时的唯一参考。图组文件经 variant 定位 */
    anchor: AssetRef.optional(),
    /** 各张图的出图设置(ADR-098),键是格子名(anchor = 定妆照);没改过的不写。不进源快照 */
    gen: z.record(z.string(), CodexImageGen).optional(),
  }),
  /** 文本设定(人设/氛围/时代…),键开放 */
  text: z.record(z.string(), z.string()).optional(),
  /** 听觉锚点:voice=音色 id(ADR-058,带供应商前缀,如 minimax:female-shaonv;旧的描述文字视为未设置);ambience 占位 */
  audio: z
    .object({
      voice: z.string().optional(),
      ambience: z.string().optional(),
    })
    .optional(),
  /** 图鉴资料(ADR-063);加性字段,不升 SCHEMA_VERSION */
  player: EntityPlayer.optional(),
});
export type EntityCard = z.infer<typeof EntityCard>;

/**
 * 视觉槽位类型模板(ADR-021):按实体类型给「默认槽位集 + 生成构图要点」。
 * 槽位本身开放(visual.slots 不按类型焊死——不同游戏形态需要的槽位集不同),
 * 模板只是生成入口的推荐默认,用户可加任意槽位(表情差分/朝向/时段变体…)。
 * slot 名约定 snake_case 英文(受控词表,跨端一致;label 是 UI 显示名)。
 */
export interface VisualSlotTemplate {
  slot: string;
  label: string;
  /** 拼进生成 prompt 的构图要点(不 含实体描述本身) */
  compositionHint: string;
}

export const VISUAL_SLOT_TEMPLATES: Record<"character" | "scene" | "item" | "custom", VisualSlotTemplate[]> = {
  character: [
    { slot: "portrait", label: "头像特写", compositionHint: "头像特写构图,胸部以上,面部清晰,正面朝向" },
    { slot: "full_front", label: "全身·正面", compositionHint: "单人全身像,完全正面站姿(正对观众,双眼直视镜头),全身完整入画,居中" },
    { slot: "full_back", label: "全身·背面", compositionHint: "单人全身像,完全背面视角(背对观众,看不到面部,后脑勺与背部朝向镜头),全身完整入画,居中" },
    { slot: "full_left", label: "全身·左侧面", compositionHint: "单人全身像,严格正侧面视角(profile view,身体朝向画面左侧,只能看到一只眼睛和单侧肩膀,另一侧手臂被身体遮挡),全身完整入画,居中" },
    { slot: "full_right", label: "全身·右侧面", compositionHint: "单人全身像,严格正侧面视角(profile view,身体朝向画面右侧,只能看到一只眼睛和单侧肩膀,另一侧手臂被身体遮挡),全身完整入画,居中" },
    // 按需追加(不进默认):表情差分 / 服装——跨图一致性需以正面照做图生图,agent 后续能力
  ],
  scene: [
    { slot: "establishing", label: "全景定场", compositionHint: "场景全景,广角定场构图,空间完整可见,无人物" },
    // 按需追加:night/topdown 等变体(AssetRef.variant 表达时段/天气)
  ],
  item: [
    { slot: "main", label: "本体图", compositionHint: "画面中只有该物品本体,居中,轻微投影" },
  ],
  custom: [
    { slot: "main", label: "本体图", compositionHint: "画面中只有该实体本体,居中" },
  ],
};

/** 展示用主图槽位优先级(卡面缩略图取第一命中的槽) */
export const MAIN_IMAGE_SLOT_ORDER = ["portrait", "full_front", "full_back", "full_left", "full_right", "establishing", "main"];

/**
 * 引用人物时的主体参考(ADR-056):有定妆照取定妆照;没有时取首个主图槽位。
 * 槽位引用图组资产且未写 variant 时用槽位名定位文件,不再让 agent 固定取图组第一张(P-89)。
 */
export function characterRefOf(card: { visual: { slots: VisualSlot[]; anchor?: AssetRef } }): AssetRef | undefined {
  if (card.visual.anchor?.assetId) return card.visual.anchor;
  for (const slot of MAIN_IMAGE_SLOT_ORDER) {
    const hit = card.visual.slots.find((s) => s.slot === slot && s.asset.assetId);
    if (hit) return { assetId: hit.asset.assetId, variant: hit.asset.variant ?? hit.slot };
  }
  return undefined;
}

// ---------- 分镜场景(拍级分镜表,ADR-018) ----------

/** 生成元素溯源(定向重生成的数据基础;生成管线接入后挂到拍/资产层) */
export const Provenance = z.object({
  model: z.string(),
  seed: z.number().int().optional(),
  prompt: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

/** 镜位(景别)受控词表——中文即存储值(导演语言零映射,AI 中文语境直出) */
export const ShotSize = z.enum([
  "全景", "大远景", "远景", "中远景", "中景", "中近景", "近景", "特写", "大特写", "全身景", "半身景", "头肩景",
]);
export type ShotSize = z.infer<typeof ShotSize>;

/**
 * 首帧带不带人物参考看景别(P-88,ADR-056):主体参考会压过构图,中景及更远的镜头带参考会退化成大头照。
 * 近景类带参考;其中「近景 / 中近景 / 半身景」再写明腰部以上、动作入画,否则仍会画成头像。
 */
export const REFERENCE_SHOT_SIZES: ReadonlySet<ShotSize> = new Set(["中近景", "近景", "特写", "大特写", "半身景", "头肩景"]);
export const WAIST_UP_SHOT_SIZES: ReadonlySet<ShotSize> = new Set(["中近景", "近景", "半身景"]);

/** 运镜受控词表 */
export const CameraMove = z.enum(["固定", "推", "拉", "摇", "移", "跟", "升降", "环绕", "手持"]);
export type CameraMove = z.infer<typeof CameraMove>;

/** 对白/旁白一行:speaker=实体名或「旁白」(@ 解析的锚) */
export const DialogueLine = z
  .object({
    /** 台词 id(必填,分镜内唯一):改动、配音请求与溯源按它找回这一句 */
    id: ContentId,
    speaker: z.string().min(1).max(100),
    text: z.string().min(1).max(2000),
    /**
     * 配音(ADR-058):创作阶段预生成的音频资产;text 是生成时的台词原文。
     * 台词改动后与原文不一致时播放器不播这一句,编辑器提示「需要重新配音」。
     */
    voice: z.object({ asset: AssetRef, text: z.string().max(2000) }).optional(),
  })
  .strict();
export type DialogueLine = z.infer<typeof DialogueLine>;

/**
 * 拍的入场过渡(图片画面换场景/立绘、视频与图片互切时生效):
 * fade=交叉淡化(缺省),cut=硬切,black=黑场渐亮。缺省字段即 fade,旧 doc 零迁移。
 */
/** 人名题卡(ADR-063 C6):人物与这一刻的头衔(≤ 20 字,缺省用图鉴头衔) */
export const BeatCard = z
  .object({
    entity: EntityId,
    title: z.string().trim().max(20).optional(),
  })
  .strict();
export type BeatCard = z.infer<typeof BeatCard>;

export const BEAT_TRANSITION_VALUES = ["fade", "cut", "black"] as const;
export const BeatTransition = z.enum(BEAT_TRANSITION_VALUES);
export type BeatTransition = z.infer<typeof BeatTransition>;

/**
 * 拍 = 分镜表一行(同构,ADR-018):时长/情节描述/镜位/运镜/光影氛围/对白旁白/音效。
 * 镜号是视图序号不入库。description 与 dialogue 中 `@名` 引用实体(name/slug 精确匹配)。
 */
// strict:读不过就明确报错(读取时不再重建旧结构,改形状一律走一次性内容迁移);宽松 strip 会静默吞掉不认识的字段。
export const Beat = z
  .object({
    /** 拍 id(必填,分镜内唯一):选择卡 anchorBeat、待机片段、生成溯源与译文都按它引用 */
    id: ContentId,
    durationMs: z.number().int().positive().default(2000),
    description: z.string().max(2000).default(""),
    shotSize: ShotSize.default("中景"),
    cameraMove: CameraMove.default("固定"),
    lighting: z.string().max(2000).default(""),
    dialogue: z.array(DialogueLine).default([]),
    sfx: z.string().max(500).default(""),
    /** 运镜补充描述:受控词表说不清的方向/节奏/目标,自由文本完整描述(进 videoprompt) */
    cameraMoveNote: z.string().max(500).optional(),
    /** 视频提示词(修订 ADR-026):AI 写的或自己写的;缺省 = 跟随剧本,生成时现拼。不进发布包 */
    videoprompt: GenPrompt.optional(),
    /** 入场过渡;缺省=fade */
    transition: BeatTransition.optional(),
    /** 本拍视频(ADR-050):AssetRef=播这个视频资产;null=明确不放视频;缺省=沿用该拍最新已采纳的 AI 视频 */
    video: AssetRef.nullable().optional(),
    /** 关掉视频自己的声音(ADR-104);缺省=放出来(ADR-101) */
    videoMuted: z.literal(true).optional(),
    /** 一拍自己的声音(ADR-104):画面开播时响一遍,不循环,和配乐、视频原声互不影响;音效(sfx)是写给视频模型的文字,和它无关 */
    sound: AssetRef.optional(),
    /** 人名题卡(ADR-063 C6):这一拍亮这个人物的出场卡(再次登场、换了头衔时);entity 须是人物,title 缺省用图鉴头衔 */
    card: BeatCard.optional(),
  })
  .strict();
export type Beat = z.infer<typeof Beat>;

/**
 * @ 引用语法:正文导出正则,校验(extractMentions)与编辑器高亮共用。
 * 截断集含全角标点(,;:?!()——AI 生成的中文正文用全角逗号紧接引用
 * (如「@航海日志，指腹…」),半角集不截会把后续整句吞进 token 导致校验误报。
 */
export const MENTION_RE = /@([^\s@,\uFF0C。;\uFF1B:\uFF1A!\uFF01?\uFF1F()\uFF08\uFF09\u3010\u3011\u201C\u201D\u2018\u2019\n\r]+)/g;

/** 提取文本中的 @ 引用 token(去重;@后到下一个空白/标点/另一个@为止) */
export function extractMentions(text: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = MENTION_RE.exec(text)) !== null) {
    const token = m[1]!;
    if (token && !out.includes(token)) out.push(token);
  }
  return out;
}

// ---------- 交互选择(ADR-023):beat 播完弹出 叙述+选项;选项=变量效果+可选跳转 ----------

/** 选择选项:label 游戏内按钮文案;effects 执行的变量写操作;goto 目标分镜(缺省顺序继续);
 *  condition 出现条件(ADR-057):不满足时按 lockedDisplay 置灰(缺省)或隐藏,置灰时显示 lockedHint;
 *  revisit 问询选项(ADR-063 C5):选了执行效果、播完 goto 的分镜后回到同一张卡,问过的不再显示;
 *  同一张卡至少留一个不是问询的选项(问完要能离开) */
export const ChoiceOption = z
  .object({
    id: EntityId,
    label: z.string().min(1).max(200),
    effects: z.array(VarEffect).default([]),
    goto: EntityId.optional(),
    condition: Condition.optional(),
    lockedDisplay: z.enum(["disable", "hide"]).optional(),
    lockedHint: z.string().max(60).optional(),
    revisit: z.boolean().optional(),
  })
  .strict();
export type ChoiceOption = z.infer<typeof ChoiceOption>;

/** 待机片段最短秒数(播放器在片段之间做约 0.4 秒交叉淡化,太短会一直在淡化) */
export const IDLE_CLIP_MIN_SEC = 1;
export const MAX_IDLE_CLIPS = 4;

/**
 * 待机片段(ADR-063 C8):本幕某一拍的视频(用该拍正在用的视频),或本作的一段视频资产;
 * from/to 是截取的秒数,缺省从头、到尾;超出视频时长时播放器截到结尾。
 */
export const IdleClip = z
  .object({
    src: z.union([z.object({ beat: EntityId }).strict(), z.object({ asset: AssetRef }).strict()]),
    from: z.number().min(0).max(600).optional(),
    to: z.number().min(0).max(600).optional(),
  })
  .strict()
  .refine((c) => c.from === undefined || c.to === undefined || c.to - c.from >= IDLE_CLIP_MIN_SEC, {
    message: `待机片段至少 ${IDLE_CLIP_MIN_SEC} 秒(结束要比开始晚)`,
  });
export type IdleClip = z.infer<typeof IdleClip>;

/** 选择时的待机画面(ADR-063 C8):选择卡等玩家时按顺序播放 1~4 段片段并整组循环 */
export const ChoiceIdle = z.object({ clips: z.array(IdleClip).min(1).max(MAX_IDLE_CLIPS) }).strict();
export type ChoiceIdle = z.infer<typeof ChoiceIdle>;

/** 选择卡:锚定本分镜的一拍,该拍播完弹出;一张卡可含 2~4 个选项 */
export const ChoiceCard = z
  .object({
    id: EntityId,
    anchorBeat: EntityId,
    /** 弹卡时显示的一行叙述(纯文本,MVP 不做 @ 引用) */
    narration: z.string().max(2000).default(""),
    options: z.array(ChoiceOption).min(2).max(4),
    /** 选择时的待机画面(ADR-063 C8);没有时播放器退回停帧「呼吸」 */
    idle: ChoiceIdle.optional(),
  })
  .strict();
export type ChoiceCard = z.infer<typeof ChoiceCard>;

export const ENDING_TONE_VALUES = ["good", "neutral", "bad"] as const;
export type EndingTone = (typeof ENDING_TONE_VALUES)[number];

/**
 * 结局信息(播放器皮肤 C2.2,ADR-063):只对结局节点引用的分镜生效。
 * tone 决定结局章的点缀色;hint 是玩家还有没达成的结局时显示的提示;
 * hintShot 是关键选择所在分镜(须在结局所在剧情流里从开始可达),结局页「去关键选择处」跳它的回放点
 */
export const ShotEnding = z
  .object({
    tone: z.enum(ENDING_TONE_VALUES).optional(),
    hint: z.string().max(60).optional(),
    hintShot: EntityId.optional(),
    /** 结局后出不出本章结算(ADR-064 D7):缺省出;false = 这个结局后不出(早期坏结局之类) */
    recap: z.boolean().optional(),
  })
  .strict();
export type ShotEnding = z.infer<typeof ShotEnding>;

/**
 * 回响(ADR-063 C7):结局页「聆听回响」里的一句人物自白。speaker 须是人物实体;
 * 配音结构同对白(ADR-058):voice.text 是生成时的台词原文,与 text 不一致时播放器不播。
 */
export const ShotEcho = z
  .object({
    speaker: EntityId,
    text: z.string().min(1).max(120),
    voice: z.object({ asset: AssetRef, text: z.string().max(2000) }).optional(),
  })
  .strict();
export type ShotEcho = z.infer<typeof ShotEcho>;
export const MAX_ECHOES = 3;

/** 分镜场景:分支图节点的引用目标;beats=分镜表;bgm 分镜级;资产引用走 @ 语法 */
export const Shot = z
  .object({
    id: EntityId,
    title: z.string().optional(),
    /** 导演意图:本镜要达成什么(一句话)。LLM 改写上下文 / AI 展开种子 / 大纲摘要 */
    intent: z.string().max(2000).default(""),
    /** 面向玩家的一两句简介(剧情回廊详情卡,ADR-053);未填写则不显示。加性字段,不升 SCHEMA_VERSION */
    summary: z.string().max(200).optional(),
    /** 结局信息(ADR-063);加性字段,不升 SCHEMA_VERSION */
    ending: ShotEnding.optional(),
    /** 回响(ADR-063 C7;只对结局节点引用的分镜生效,1～3 条);加性字段,不升 SCHEMA_VERSION */
    echoes: z.array(ShotEcho).min(1).max(MAX_ECHOES).optional(),
    /** 所属章节(ADR-064 D5):指向 Project.chapters 的 id;没有章节的作品不填。加性字段,不升 SCHEMA_VERSION */
    chapter: EntityId.optional(),
    beats: z.array(Beat).min(1),
    /** 交互选择卡(ADR-023):anchorBeat 指向本镜 beats 的 id */
    choices: z.array(ChoiceCard).default([]),
    /** 进入分镜时施加的变量效果 */
    effects: z.array(VarEffect).default([]),
    /** 本景 BGM(资产或描述) */
    bgm: z
      .object({
        asset: AssetRef.optional(),
        prompt: z.string().optional(),
      })
      .optional(),
  })
  .strict()
  .superRefine((shot, ctx) => {
    for (const issue of shotContentIdIssues(shot)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  });
export type Shot = z.infer<typeof Shot>;

/** 分镜内的拍 id、台词 id 各自不能重复(Shot 校验与内容迁移共用) */
export function shotContentIdIssues(shot: { beats: ReadonlyArray<{ id: string; dialogue: ReadonlyArray<{ id: string }> }> }): Array<{ path: Array<string | number>; message: string }> {
  const issues: Array<{ path: Array<string | number>; message: string }> = [];
  const beats = new Set<string>();
  const lines = new Set<string>();
  shot.beats.forEach((b, i) => {
    if (beats.has(b.id)) issues.push({ path: ["beats", i, "id"], message: `拍 id "${b.id}" 重复` });
    beats.add(b.id);
    b.dialogue.forEach((l, j) => {
      if (lines.has(l.id)) issues.push({ path: ["beats", i, "dialogue", j, "id"], message: `台词 id "${l.id}" 重复` });
      lines.add(l.id);
    });
  });
  return issues;
}

/** 新的拍、台词或画布板节点 id:前缀加 12 位十六进制随机数(浏览器与 Node 都有 crypto.getRandomValues) */
export function newContentId(prefix: "beat" | "line" | "node"): string {
  const bytes = new Uint8Array(6);
  (globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * 新建路径用:给还没有 id 的拍和台词补上 id(已有的保留,和已有的重复时换新的),在 Shot 校验之前调用。
 * 只认形状(beats 数组、每拍的 dialogue 数组),别的原样返回;不改入参。
 */
export function withContentIds<T>(raw: T): T {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { beats?: unknown }).beats)) return raw;
  const beatIds = new Set<string>();
  const lineIds = new Set<string>();
  const take = (seen: Set<string>, value: unknown, prefix: "beat" | "line"): string => {
    let id = typeof value === "string" && value.length > 0 && !seen.has(value) ? value : newContentId(prefix);
    while (seen.has(id)) id = newContentId(prefix);
    seen.add(id);
    return id;
  };
  const beats = ((raw as unknown) as { beats: unknown[] }).beats.map((b) => {
    if (!b || typeof b !== "object") return b;
    const beat = b as { id?: unknown; dialogue?: unknown };
    const dialogue = Array.isArray(beat.dialogue)
      ? beat.dialogue.map((l) => (l && typeof l === "object" ? { ...(l as object), id: take(lineIds, (l as { id?: unknown }).id, "line") } : l))
      : beat.dialogue;
    return { ...beat, id: take(beatIds, beat.id, "beat"), ...(dialogue !== undefined ? { dialogue } : {}) };
  });
  return { ...(raw as object), beats } as T;
}

// ---------- 分支图 ----------

export const GraphNode = z.discriminatedUnion("kind", [
  z.object({ id: EntityId, kind: z.literal("start") }),
  z.object({ id: EntityId, kind: z.literal("shot"), shot: EntityId }),
  z.object({
    id: EntityId,
    kind: z.literal("ending"),
    /** 结局也是完整分镜(title/intent/beats 同构,双击可下钻编辑);
     *  与 shot 节点的区别仅在不允许出边(没有后续)。旧 {kind:"ending",label}
     *  在此 schema 下 parse 失败,逼服务端走懒迁移。 */
    shot: EntityId,
  }),
]);
export type GraphNode = z.infer<typeof GraphNode>;

/** 有向边:同源多边按数组序求守卫,首个满足者通行;无守卫视为恒真 */
export const GraphEdge = z.object({
  from: EntityId,
  to: EntityId,
  guard: Condition.optional(),
  /** 图上连线展示用标签(如选项文案) */
  label: z.string().optional(),
});
export type GraphEdge = z.infer<typeof GraphEdge>;

export const Graph = z.object({
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
});
export type Graph = z.infer<typeof Graph>;

// ---------- 剧情流与选角(ADR-028) ----------

/**
 * 剧情流:一条完整分支图(一视角一张图)。POV 中性——角色绑定在选角卡 selection 上。
 * 同一 shot 可被多条剧情流的图引用(镜象):共享的是同一份数据(拍/对白/生成产物跨视角复用),
 * 仅适用于完全 POV 无关的内容;视角分歧(视频/选项/对白不同)应写成各线自己的兄弟镜。
 */
export const Storyline = z.object({
  id: EntityId,
  title: z.string().max(200).optional(),
  graph: Graph,
  /** 章节路线(ADR-097):玩家走完一章自己挑下一章;没有这一项的线照原来一章接一章 */
  route: z.lazy(() => ChapterRoute).optional(),
});
export type Storyline = z.infer<typeof Storyline>;

/**
 * 剧情线画卷背景(ADR-063 C9):回廊底层全景,横版必有、竖版可选。属于外观,不在分支图里,
 * 和画布排布一样随剧情线单独存;剧本导入导出原样带上(不属于目标作品的资产去掉)。
 */
export const StorylineBackdrop = z.object({ landscape: AssetRef, portrait: AssetRef.optional() }).strict();
export type StorylineBackdrop = z.infer<typeof StorylineBackdrop>;
/** 生成尺寸(D3):横版 2048×576,竖版 576×2048 */
export const BACKDROP_SIZE = {
  landscape: { width: 2048, height: 576 },
  portrait: { width: 576, height: 2048 },
} as const;
export type BackdropOrientation = keyof typeof BACKDROP_SIZE;

// ---------- 章节(ADR-064) ----------

/**
 * 章节结算里的一句评语(ADR-064 D8):speaker 须是人物;condition 结构同选项出现条件(ADR-057),
 * 满足的优先挑中;配音结构同回响(ADR-058):voice.text 是生成时的台词原文,与 text 不一致时播放器不播。
 */
export const RecapQuote = z
  .object({
    speaker: EntityId,
    text: z.string().min(1).max(120),
    condition: Condition.optional(),
    voice: z.object({ asset: AssetRef, text: z.string().max(2000) }).optional(),
  })
  .strict();
export type RecapQuote = z.infer<typeof RecapQuote>;
export const MAX_RECAP_QUOTES = 12;
/** 结算页一次最多显示几句(D8:有条件且满足的优先,每个说话人一句) */
export const RECAP_SHOWN_QUOTES = 3;

/** 章节结算(ADR-064 D8):完成事件 + 评语池;没写结算的章不出结算页 */
export const ChapterRecap = z
  .object({
    event: z.string().min(1).max(60),
    quotes: z.array(RecapQuote).min(1).max(MAX_RECAP_QUOTES),
  })
  .strict();
export type ChapterRecap = z.infer<typeof ChapterRecap>;

/**
 * 章节(ADR-064 D5):作品级有序列表,顺序即章序(第 N 章 = 第 N 项);分镜经 Shot.chapter 归章。
 * cover 是回廊章节列表的卷首图(缺省取本章第一幕首帧);backdrop 是本章画卷背景(D9,优先于剧情线的)。
 */
export const Chapter = z
  .object({
    id: EntityId,
    title: z.string().min(1).max(40),
    epigraph: z.string().max(120).optional(),
    cover: AssetRef.optional(),
    backdrop: StorylineBackdrop.optional(),
    recap: ChapterRecap.optional(),
  })
  .strict();
export type Chapter = z.infer<typeof Chapter>;
export const MAX_CHAPTERS = 30;

// ---------- 章节路线(ADR-097) ----------

/** 地图上的一个位置:占底图宽、高的比例(左上角为 0,0) */
export const MapSpot = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();
export type MapSpot = z.infer<typeof MapSpot>;

/** 两站之间在地图上怎么弯:依次经过 via 里的点。不分方向,一对站最多一条;没有的画一道平缓的弧线 */
export const RouteLeg = z.object({ from: EntityId, to: EntityId, via: z.array(MapSpot).min(1).max(8) }).strict();
export type RouteLeg = z.infer<typeof RouteLeg>;

/**
 * 路线上的一站:一章 + 玩家怎么进得来、在选路页看到什么。
 * entry 本章从哪一幕开始(缺省时由 routeEntry 推断;故事开头所在的章永远从「开始」接的那一幕进);
 * open 前面的章走完几处才开(缺省 = 任意一处;all = 全部);condition 开启条件(结构同选项出现条件,每次到选路页重新求值),
 * 没到时按 lockedDisplay 锁着显示(缺省)或完全不显示,锁着时显示 lockedHint;
 * teaser 与 picture 是选路页上的一句话和图(图缺省取卷首图、本章开头那一幕的首帧);at 是创作端路线图上的位置;
 * spot 是地图式选路页上的位置(没有 = 不在图上,收在角落)。
 */
export const RouteStop = z
  .object({
    chapter: EntityId,
    entry: EntityId.optional(),
    open: z.union([z.literal("all"), z.number().int().min(2).max(MAX_CHAPTERS)]).optional(),
    condition: Condition.optional(),
    lockedDisplay: z.enum(["disable", "hide"]).optional(),
    lockedHint: z.string().max(60).optional(),
    teaser: z.string().max(60).optional(),
    picture: AssetRef.optional(),
    at: z.object({ x: z.number(), y: z.number() }).strict().optional(),
    spot: MapSpot.optional(),
  })
  .strict();
export type RouteStop = z.infer<typeof RouteStop>;

/** 走完 from 以后可以去 to(章节 id) */
export const RouteLink = z.object({ from: EntityId, to: EntityId }).strict();
export type RouteLink = z.infer<typeof RouteLink>;
export const MAX_ROUTE_LINKS = 200;

/**
 * 地图式选路页:picture 是底图(16:9;缺省用播放器主题自带的地图,主题也没有时玩家看到的是卡片);
 * here 是玩家所在处的标注(缺省「你在这里」),aside 是不在图上的那几站收在角落时的标题;
 * trail=false 不画走过的路线,ahead=false 不显示还没连到的站(缺省都显示)。
 */
export const RouteMap = z
  .object({
    picture: AssetRef.optional(),
    here: z.string().max(20).optional(),
    aside: z.string().max(20).optional(),
    trail: z.boolean().optional(),
    ahead: z.boolean().optional(),
    legs: z.array(RouteLeg).max(MAX_ROUTE_LINKS).optional(),
  })
  .strict();
export type RouteMap = z.infer<typeof RouteMap>;

/** 选路页的样子:卡片(缺省)或地图 */
export const RouteLook = z.enum(["cards", "map"]);
export type RouteLook = z.infer<typeof RouteLook>;

/**
 * 章节路线(ADR-097):每条剧情线可选一份,章与章之间怎么走由它决定(章内仍是分支图)。
 * on=false 时关着,接好的线留着,玩起来与没有路线一样;title 是选路页的标题(缺省由播放器按界面语言给)。
 * look 是选路页的样子,换成卡片时 map 里配好的地图留着;warn=false 时去了会错过别处也不先提醒(缺省提醒)。
 */
export const ChapterRoute = z
  .object({
    on: z.boolean(),
    title: z.string().max(40).optional(),
    look: RouteLook.optional(),
    map: RouteMap.optional(),
    warn: z.boolean().optional(),
    stops: z.array(RouteStop).max(MAX_CHAPTERS),
    links: z.array(RouteLink).max(MAX_ROUTE_LINKS),
  })
  .strict();
export type ChapterRoute = z.infer<typeof ChapterRoute>;

/** 选角卡候选行:人物实体(立绘取 visual 槽位)+ 简介(缺省用实体卡 profile)+ 绑定的剧情流 */
export const SelectionCandidate = z.object({
  character: EntityId,
  intro: z.string().max(2000).optional(),
  storyline: EntityId,
});
export type SelectionCandidate = z.infer<typeof SelectionCandidate>;

/**
 * 选角卡(开局选角画面):开始游戏后弹出,玩家选视角进对应剧情流。
 * 单主角也配完整结构(1 个候选照常走选角画面,ADR-039);无 selection 时开始游戏直接进第一条线;
 * ≥2 条剧情流时必须配(校验强制)。配了 selection 后每条线都必须被绑定,否则不可达(校验拦截)。
 */
export const ProjectSelection = z.object({
  /** 选角画面引导语,缺省由播放器给默认文案 */
  prompt: z.string().max(2000).optional(),
  candidates: z.array(SelectionCandidate).min(1).max(6),
});
export type ProjectSelection = z.infer<typeof ProjectSelection>;

// ---------- 项目顶层 ----------

export const ProjectMeta = z.object({
  title: z.string().min(1),
  author: z.string().optional(),
  synopsis: z.string().optional(),
  cover: AssetRef.optional(),
  tags: z.array(z.string()).default([]),
  /** 旁白音色 id(ADR-058,格式同 EntityCard.audio.voice) */
  narratorVoice: z.string().optional(),
});
export type ProjectMeta = z.infer<typeof ProjectMeta>;

/** 全局风格锚点:跨镜头画风一致的根(prompt 组装的顶层上下文) */
export const ProjectStyle = z.object({
  prompt: z.string(),
  ref: AssetRef.optional(),
});
export type ProjectStyle = z.infer<typeof ProjectStyle>;

/** 叙事根:世界设定/时代/基调/禁忌(自由长文本)。LLM 生成/改写剧情时注入的最顶层上下文。 */
export const Premise = z.string().max(20_000);

// strict:旧 doc(顶层 graph,ADR-028 之前)必须 parse 失败,逼调用方先走 normalizeProjectDoc
// (与 Beat 同款哲学:静默 strip 会把 legacy graph 丢成空 storylines)。
export const Project: z.ZodType<Project> = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    meta: ProjectMeta,
    premise: Premise.default(""),
    style: ProjectStyle,
    variables: z.array(VariableDecl).default([]),
    codex: z.array(EntityCard).default([]),
    selection: ProjectSelection.optional(),
    /** 剧情流(ADR-028):旧版顶层 graph 读时归一化包成单条默认线(见 normalize.ts) */
    storylines: z.array(Storyline).default([]),
    shots: z.array(Shot).default([]),
    /** 章节(ADR-064):没有章节的作品不填;加性字段,不升 SCHEMA_VERSION */
    chapters: z.array(Chapter).max(MAX_CHAPTERS).optional(),
  })
  .strict();
export interface Project {
  schemaVersion: 1;
  meta: z.infer<typeof ProjectMeta>;
  premise: string;
  style: z.infer<typeof ProjectStyle>;
  variables: VariableDecl[];
  codex: EntityCard[];
  selection?: ProjectSelection;
  storylines: Storyline[];
  shots: Shot[];
  chapters?: Chapter[];
}
