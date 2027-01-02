/**
 * 凌波运行时核心(ADR-023/028)——零框架依赖的纯逻辑层。
 *
 * 状态机 = (state,event,bundle)→(state',commands) 纯函数,确定性回放:
 * 不碰 DOM/window/localStorage;渲染/音频/存档存储/输入全部收在壳层 port。
 * 执行语义(ADR-023):进镜先应用 Shot.effects;ADVANCE 推进拍;拍播完若有锚定选择卡
 * 则弹出等待;选项按序执行 effects 后 goto 跳镜或顺序继续;镜内拍尽走分支图边路由
 * (同源多边按数组序求守卫,首个满足者通行;无守卫=恒真兜底,由边序保证殿后);
 * ending 镜播完即 END。多线(ADR-028):开局选角 → 进线,playerCharacter 线内恒定。
 * 问询选项(ADR-063 C5):选了记进 asked,有 goto 时压一层返回点,跳去的那一镜播完回到同一张卡
 * (不走连线),问过的选项不再下发;离开这张卡清掉它的问询记录,带 goto 的普通选项是真正的分支,清空返回栈。
 * 章节结算(ADR-064 D7、D8,判定改按 ADR-097):进入本局没去过的章时,先停在 recap 阶段发 SHOW_RECAP
 * (刚离开那一章,评语按当时的变量挑好;每章一局只结算一次),玩家 CONTINUE 后再往下走;走到结局后玩家 CONTINUE,
 * 本章写了结算且结局没关掉时同样出结算。本局去过哪些章、按什么先后,记在 visitedChapters。
 * 章节路线(ADR-097):打开了路线的线,一章走完(没有下一幕,或无条件地接到另一章开头)时由路线定下一章:
 * 只有一章可去且没有锁着给人看的,直接进;否则先出本章结算,再停在 route 阶段发 SHOW_ROUTE,玩家 SELECT_CHAPTER 选一章。
 * 开启条件每次到选路页重新求值,「去过某章」的条件和变量一起求值(withVisits);带守卫的连线与选项跳转去别的章,照旧按剧情直接走。
 * 没有章节、章节没写结算、没有路线的作品,行为与以前一致。
 */
import {
  closedByGoing,
  displayWidth,
  extractMentions,
  MENTION_RE,
  routeGraph,
  stopProgress,
  varKeyOf,
  visitKeyOf,
  walkCondition,
  SCHEMA_VERSION,
  RECAP_SHOWN_QUOTES,
  type Beat,
  type BeatTransition,
  type ChoiceCard,
  type ChoiceOption,
  type Condition,
  type DialogueLine,
  type Graph,
  type MapSpot,
  type RouteMap,
  type ShotEnding,
  type VarEffect,
  type VarValue,
  type VariableDecl,
} from "@actiwave/dsl";
import type { FrozenPlayerSkin, ThemeSpec } from "@actiwave/theme";

export const ENGINE_VERSION = "0.1.0";
export const SUPPORTED_SCHEMA_VERSION = SCHEMA_VERSION;

// ---------- Bundle(组装期产物:资产 URL 已全部解析,核心与播放器零二次解析) ----------

/** 实体(设定集解析后):只保留运行时呈现需要的字段 */
export interface PlayEntity {
  id: string;
  name: string;
  type: "character" | "scene" | "item" | "custom";
  /** 主图(MAIN_IMAGE_SLOT_ORDER 首命中;场景实体的此处即 establishing 全景) */
  portraitUrl?: string;
  /** 全身正面立绘(优先 full_front 槽,运行时立绘层优先用;缺省回退 portraitUrl) */
  fullFrontUrl?: string;
  /** 图鉴段(ADR-063):发布与试玩组装时写入;旧包没有 = 不启用图鉴与出场提示 */
  player?: PlayEntityPlayer;
  /**
   * 引用名(ADR-074):换了语言、名字译过时写入原文名字。@ 引用与对白说话人永远按原文写,
   * 引擎解析引用时同时认这些名字,显示用 name(当前语言)
   */
  refNames?: string[];
}

/** 实体在播放器里的图鉴资料(由设定集卡片的 player 段生成,缺省已补齐) */
export interface PlayEntityPlayer {
  /** 进图鉴、参与高亮 */
  visible: boolean;
  /** 出场卡与收录提示 */
  announce: boolean;
  title?: string;
  intro?: string;
  bio?: string;
  aliases?: string[];
  /** 相关条目(只含进图鉴的实体) */
  related?: string[];
}

export interface SelectCandidateView {
  storylineId: string;
  /** 选角卡绑定的人物实体 id(playerCharacter 落此) */
  character: string;
  name: string;
  portraitUrl?: string;
  intro: string;
}

export interface PlaySelection {
  prompt?: string;
  candidates: SelectCandidateView[];
}

/** 一句对白的配音(ADR-058,组装期解析):url 与时长(毫秒) */
export interface PlayVoice {
  url: string;
  ms: number;
}

/**
 * 拍运行时视图:dsl Beat + 组装期解析的拍级视频 URL(影闭环,ADR-028 补)。
 * voices 与 dialogue 逐行对齐;没有配音、或台词改过与配音原文不符的行为 null(ADR-058)。
 */
/**
 * 发布包里的一句台词(发布包按白名单组包):不带台词 id,玩家端用不到它;译文与配音按句序对齐(ADR-058、ADR-074)
 */
export type PlayDialogueLine = Omit<DialogueLine, "id">;

/** 发布包里的一拍:dsl Beat 去掉只在创作端用的字段(视频提示词、声音的素材引用),台词按 PlayDialogueLine */
export type BundleBeat = Omit<Beat, "dialogue" | "videoprompt" | "sound"> & { dialogue: PlayDialogueLine[] };

export type PlayBeat = BundleBeat & {
  videoUrl?: string;
  /** 没有视频的拍显示的首帧图(ADR-094);有视频的拍不带,旧包没有 */
  frameUrl?: string;
  voices?: (PlayVoice | null)[];
  /** 这一拍自己的声音(ADR-104):画面开播时响一遍;没放声音、旧包都没有 */
  soundUrl?: string;
  /**
   * 视频里有人在说这些台词时,每句从视频的第几毫秒开始(ADR-101),与 dialogue 逐行对齐、不倒退。
   * 发布时由视频的听写结果和台词对出来;对不上(只有环境声、说的是别的话)、没有视频、旧包都没有
   */
  lineCues?: number[];
  /**
   * 玩家旁白的显示文字(ADR-074,只在语言叠加层里出现):情节描述留作画面推导(@ 引用按原文解析),
   * 换了语言的旁白另放这里,@ 引用已换成当前语言的名字
   */
  narration?: string;
};

export interface PlayShot {
  id: string;
  title?: string;
  beats: PlayBeat[];
  choices: ChoiceCard[];
  effects: VarEffect[];
  bgmUrl?: string;
  /** 首帧缩略图（剧情回廊画框，ADR-053；旧包没有） */
  thumbUrl?: string;
  /** 面向玩家的一两句简介（剧情回廊详情卡；未填写不显示） */
  summary?: string;
  /** 结局信息（ADR-063；只在结局分镜上，旧包没有） */
  ending?: ShotEnding;
  /** 回响（ADR-063 C7；只在结局分镜上，旧包没有） */
  echoes?: PlayEcho[];
  /** 选择时的待机画面（ADR-063 C8），按选择卡 id；片段已解析成视频地址，解析不到的片段不带，一段不剩就没有这张卡 */
  idles?: Record<string, PlayIdle>;
  /** 所属章节（ADR-064），指向 PlayBundle.chapters 的 id；没有章节的作品与旧包没有 */
  chapter?: string;
}

/** 待机片段的运行时视图：视频地址与截取秒数（缺省从头、到尾） */
export interface PlayIdleClip {
  url: string;
  from?: number;
  to?: number;
}

export interface PlayIdle {
  clips: PlayIdleClip[];
}

/** 选择卡的待机画面；没有时为 null（播放器退回停帧「呼吸」） */
export function choiceIdle(bundle: PlayBundle, shotId: string, cardId: string): PlayIdle | null {
  const idle = bundle.shots[shotId]?.idles?.[cardId];
  return idle && idle.clips.length > 0 ? idle : null;
}

/** 这一拍播完会弹出的选择卡的待机画面（播放器在这一拍里预载片段） */
export function idleAfterBeat(bundle: PlayBundle, shotId: string, beatIndex: number): PlayIdle | null {
  const shot = bundle.shots[shotId];
  const beatId = shot?.beats[beatIndex]?.id;
  const card = beatId ? shot.choices.find((c) => c.anchorBeat === beatId) : undefined;
  return card ? choiceIdle(bundle, shotId, card.id) : null;
}

/**
 * 回响的运行时视图：说话人（人物实体 id）、台词与组装期解析的配音。
 * 没有配音、配音未就绪或台词改过与配音原文不符时没有 voice（ADR-058），播放器只显示文字。
 */
export interface PlayEcho {
  speaker: string;
  text: string;
  voice?: PlayVoice;
}

/**
 * 章节结算评语的运行时视图（ADR-064 D8）：condition 原样带上，引擎按本局变量挑；
 * 配音同回响：台词与配音原文一致、资产就绪时才有 voice。
 */
export interface PlayRecapQuote {
  speaker: string;
  text: string;
  condition?: Condition;
  voice?: PlayVoice;
}

/**
 * 章节的运行时视图（ADR-064）：顺序即章序。coverUrl 是回廊章节列表的卷首图（缺省时播放器取本章第一幕首帧）；
 * backdrop 是本章画卷背景（优先于剧情线的）；没写结算的章没有 recap。
 */
export interface PlayChapter {
  id: string;
  title: string;
  epigraph?: string;
  coverUrl?: string;
  backdrop?: { landscape: string; portrait?: string };
  recap?: { event: string; quotes: PlayRecapQuote[] };
}

/** 编辑器里的长卷排布（ADR-016 视图态），让玩家看到与创作者一致的布局 */
export interface PlayStorylineLayout {
  nodes: Record<string, { x: number; y: number }>;
  edgePrefs?: Record<string, "l" | "t" | "r" | "b">;
  targetEdgePrefs?: Record<string, "l" | "t" | "r" | "b">;
}

export interface PlayStoryline {
  id: string;
  title?: string;
  graph: Graph;
  layout?: PlayStorylineLayout;
  /** 画卷背景(ADR-063 C9):回廊底层全景地址,横版必有、竖版可选;优先于纹样包全景 */
  backdrop?: { landscape: string; portrait?: string };
  /** 章节路线(ADR-097):组装时写入,只有打开了的才有;没有 = 照分支图一章接一章 */
  route?: PlayRoute;
}

/** 路线上一站的运行时视图:entry 组装时已定好(定不下来的不带,玩家选不到);pictureUrl 缺省时播放器取卷首图、开头那一幕的首帧 */
export interface PlayRouteStop {
  chapter: string;
  entry?: string;
  open?: "all" | number;
  condition?: Condition;
  lockedDisplay?: "disable" | "hide";
  lockedHint?: string;
  teaser?: string;
  pictureUrl?: string;
  /** 地图上的位置;没有 = 收在角落 */
  spot?: MapSpot;
}

/** 地图式选路页的底图与标注;pictureUrl 缺省时用播放器主题自带的地图 */
export interface PlayRouteMap extends Omit<RouteMap, "picture"> {
  pictureUrl?: string;
}

/** 章节路线的运行时视图(ADR-097);map 有 = 选路页画成地图,没有 = 卡片;warn=false 时去了会错过别处也不提醒 */
export interface PlayRoute {
  title?: string;
  map?: PlayRouteMap;
  warn?: false;
  stops: PlayRouteStop[];
  links: Array<{ from: string; to: string }>;
}

export const GALLERY_SPOILER_VALUES = ["hidden", "names", "open"] as const;
export type GallerySpoiler = (typeof GALLERY_SPOILER_VALUES)[number];

/** 剧情回廊设置（ADR-053）：开关与剧透档位 */
export interface PlayGallery {
  enabled: boolean;
  spoiler: GallerySpoiler;
}

/** 发布包缺省 gallery 时：开启、全隐藏 */
export const DEFAULT_GALLERY: PlayGallery = { enabled: true, spoiler: "hidden" };

/** 图鉴的自定义名称：图鉴页标题与四个分类（作品内容，不属于主题） */
export const CODEX_LABEL_KEYS = ["title", "character", "item", "scene", "custom"] as const;
export type CodexLabelKey = (typeof CODEX_LABEL_KEYS)[number];
export type PlayCodexLabels = Partial<Record<CodexLabelKey, string>>;
/** 每项最多 8 个汉字宽(按显示宽度算:西文字母半格,英文约 16 个字母;ADR-074) */
export const CODEX_LABEL_MAX = 8;

/** 按显示宽度截断(汉字 1 格、西文半格;按字数截会把英文名截成半个词,P-127) */
function clipWidth(text: string, max: number): string {
  let out = "";
  for (const ch of text) {
    if (displayWidth(out + ch) > max) break;
    out += ch;
  }
  return out;
}

/** 任何输入都得到合法名称：只留字符串、去首尾空白、超宽截断、空项去掉；全空返回 null */
export function normalizeCodexLabels(input: unknown): PlayCodexLabels | null {
  if (!input || typeof input !== "object") return null;
  const v = input as Record<string, unknown>;
  const out: PlayCodexLabels = {};
  for (const key of CODEX_LABEL_KEYS) {
    const raw = v[key];
    if (typeof raw !== "string") continue;
    const text = clipWidth(raw.trim(), CODEX_LABEL_MAX).trim();
    if (text) out[key] = text;
  }
  return Object.keys(out).length ? out : null;
}

/** 任何输入都得到合法设置（读库、读旧包） */
export function normalizeGallery(input: unknown): PlayGallery {
  const v = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    enabled: typeof v.enabled === "boolean" ? v.enabled : DEFAULT_GALLERY.enabled,
    spoiler: (GALLERY_SPOILER_VALUES as readonly unknown[]).includes(v.spoiler) ? (v.spoiler as GallerySpoiler) : DEFAULT_GALLERY.spoiler,
  };
}

/**
 * 发布包。ADR-053 新增的 theme / gallery / layout / thumbUrl / summary 都是可选字段，
 * SCHEMA_VERSION 不升：旧运行时忽略，新运行时缺省按凌波、回廊开启全隐藏处理。
 */
export interface PlayBundle {
  schemaVersion: 1;
  /**
   * titleImageUrl:标题图(作品名的位图字,透明底;ADR-073),主菜单用它代替标题文字,title 留作替代文本;
   * titleVideoUrl:主菜单的视频,静音循环,放起来之前和放不了时看到的是封面;titleMusicUrl:主菜单的配乐,自己循环,不和视频对齐(ADR-102)
   */
  meta: { title: string; synopsis?: string; coverUrl?: string; titleImageUrl?: string; titleVideoUrl?: string; titleMusicUrl?: string };
  variables: VariableDecl[];
  codex: PlayEntity[];
  selection?: PlaySelection;
  storylines: PlayStoryline[];
  shots: Record<string, PlayShot>;
  /** 发布时的作品主题；缺省按凌波渲染（读取时用 @actiwave/theme normalizeTheme） */
  theme?: ThemeSpec;
  /**
   * 发布时的播放器皮肤（ADR-061 补充五）：整套版式与纹样包图形快照，与 theme 同时出现。
   * 玩家端用 adoptFrozenSkin 读入，纹样包代码升级不影响已发布作品；旧包没有，按 theme 现算。
   */
  skin?: FrozenPlayerSkin;
  /**
   * 发布时按作品文字生成的网页字体子集（A3b，WOFF2）。播放器把第一款排在主题字体栈前面；
   * 草稿试玩没有，用主题的系统字体栈。url 与其他媒体一样随发布文件清单与导出走。
   */
  fonts?: PlayFont[];
  gallery?: PlayGallery;
  /** 图鉴的自定义名称（ADR-063 C3）：没填的项用播放器默认名（中英两套）；缺省全用默认名 */
  codexLabels?: PlayCodexLabels;
  /** 章节（ADR-064）：没有章节的作品与旧包没有 */
  chapters?: PlayChapter[];
  /**
   * 作品提供的语言(ADR-074):原文语言与对玩家开放的语言(原文在前)。旧包与只有原文的作品没有。
   * 原文之外每种语言在 locales 里有一层叠加,播放器选好语言后用 localizeBundle 盖上;旧播放器不认,照常显示原文
   */
  languages?: PlayLanguages;
  locales?: Record<string, PlayLocale>;
}

export interface PlayLanguages {
  source: string;
  available: string[];
}

/**
 * 一种语言的叠加层:对原文包的改动,按路径列出(路径是键名与数组下标)。
 * [路径, 值] = 把这里换成值(没有这一项就新加);[路径] = 删掉这一项。只改文字和文件地址,不改结构
 */
export type OverlayPath = Array<string | number>;
export type OverlayOp = [OverlayPath, unknown] | [OverlayPath];
export interface PlayLocale {
  ops: OverlayOp[];
  /**
   * 跟随语言时再盖的一层(ADR-074 第 4 期):每句换成这种语言的配音(译了但没有这种语言配音的句子不播),
   * 带人声的视频换成这种语言的版本(这样的拍不再叠合成配音)。玩家选「原声」时不盖:原片原声 + 译文字幕。
   * 没有配音也没有带人声视频的语言、旧包都没有这一层
   */
  voice?: OverlayOp[];
}

/** 玩家的配音设置(ADR-074 第 4 期):跟随语言 / 原声 */
export type DubbingMode = "follow" | "original";

export interface PlayFont {
  family: string;
  url: string;
}

// ---------- 状态 / 指令 / 事件 ----------

export interface SpriteView {
  entityId: string;
  name: string;
  url?: string;
}

export type EngineCommand =
  | { type: "SELECT_STORYLINE"; prompt?: string; candidates: SelectCandidateView[] }
  | {
      type: "RENDER_BEAT";
      shot: string;
      beatIndex: number;
      bgUrl?: string;
      sprites: SpriteView[];
      narration: string;
      dialogue: PlayDialogueLine[];
      bgmUrl?: string;
      /** 拍级视频(组装期解析;存在时壳层播视频,播完才可推进) */
      videoUrl?: string;
      /** 逐行配音(与 dialogue 对齐;无配音的行为 null;整拍没有配音时缺省) */
      voices?: (PlayVoice | null)[];
      /** 视频里每句台词开始的时间(ADR-101,见 PlayBeat.lineCues) */
      lineCues?: number[];
      /** 关掉视频自己的声音(ADR-104);这时不带 lineCues,台词不跟着听不见的人声换句 */
      videoMuted?: true;
      /** 这一拍自己的声音,响一遍(ADR-104) */
      soundUrl?: string;
      /** 入场过渡(缺省字段归一为 fade) */
      transition: BeatTransition;
    }
  | { type: "SHOW_CHOICES"; shot: string; cardId: string; narration: string; options: ChoiceView[] }
  | { type: "END"; endingShot: string; title?: string }
  | RecapCommand
  | RouteCommand;

/**
 * 章节结算(ADR-064 D7、D8):刚离开的那一章。quotes 已按当时的变量挑好(满足条件的,带条件的优先,
 * 每人一句,最多 RECAP_SHOWN_QUOTES 句,按作者写的顺序排);after=next 时 CONTINUE 进下一章,
 * after=route 时 CONTINUE 到选路页,after=ending 时是结局之后的收尾(后两种 nextChapter 不带)。
 */
export interface RecapCommand {
  type: "SHOW_RECAP";
  chapter: string;
  /** 章序(从 0 起) */
  index: number;
  title: string;
  epigraph?: string;
  event: string;
  /** index:这句在本章评语里的序号(ADR-074:换了语言回看结算时按它取当前语言的台词) */
  quotes: Array<{ speaker: string; text: string; index?: number; voice?: PlayVoice }>;
  after: "next" | "route" | "ending";
  /** after=next:要进入的那一章 */
  nextChapter?: string;
  /** after=route:走完这一章才新开的去处(原来就能去的还在时才列;全是新的就不用提) */
  opened?: Array<{ chapter: string; title: string }>;
}

/**
 * 选路页上一站的样子(ADR-097):open 现在能去;locked 前面的章走到了,条件没到或走得还不够(hint 作者写的提示,
 * short 还差几处);visited 去过;missed 错过了;ahead 还没连到这里,不带章名(播放器只画「?」)。
 * 条件没到、作者选了完全不显示的站不下发。
 */
export type RouteStopState = "open" | "locked" | "visited" | "missed" | "ahead";
export interface RouteStopView {
  chapter: string;
  state: RouteStopState;
  title?: string;
  teaser?: string;
  pictureUrl?: string;
  hint?: string;
  short?: number;
  /** open:去了这里会再错过的章(「不能回头」的提醒);hidden 是其中玩家还不知道的处数 */
  closes?: { chapters: string[]; hidden: number };
  /** 地图上的位置;没有 = 收在角落 */
  spot?: MapSpot;
}

/** 选路页(ADR-097):玩家走完一章,挑下一章 */
export interface RouteCommand {
  type: "SHOW_ROUTE";
  storylineId: string;
  /** 刚走完的那一章 */
  from?: string;
  /** 作者写的标题;没写时由播放器按界面语言给 */
  title?: string;
  /** 有 = 画成地图 */
  map?: PlayRouteMap;
  stops: RouteStopView[];
  /** 本局去过的章,按先后 */
  walked: Array<{ chapter: string; title: string }>;
}

export type EngineEvent =
  | { type: "START" }
  | { type: "SELECT_STORYLINE"; storylineId: string }
  | { type: "ADVANCE" }
  | { type: "SELECT_OPTION"; optionId: string }
  | { type: "LOAD"; save: SaveData }
  /** 结算页点「下一章」「选下一章」,或结局页点「继续」(ADR-064) */
  | { type: "CONTINUE" }
  /** 选路页上挑了一章(ADR-097) */
  | { type: "SELECT_CHAPTER"; chapter: string };

export type EnginePhase = "select_storyline" | "beat" | "choices" | "ended" | "recap" | "route";

export interface EngineState {
  schemaVersion: 1;
  storylineId?: string;
  /** 玩家所选人物实体(选角卡行;线内恒定,仅存档展示用) */
  playerCharacter?: string;
  /** 变量表:复合键(实体变量 `${entityId}.${key}`,全局 `${key}`;与 dsl varKeyOf 同构 */
  vars: Record<string, VarValue>;
  position: { shot: string; beatIndex: number } | null;
  phase: EnginePhase;
  /** phase=choices 时:等待的选择卡 */
  pendingCardId?: string;
  /** phase=ended 时:到达的结局镜 */
  endingShot?: string;
  /** 沿用中的背景 URL(读档后画面一致) */
  bgUrl?: string;
  /** 问询选项(ADR-063 C5):每张卡问过的选项,键 `${分镜}/${卡}`;离开这张卡时清掉。旧存档没有 = 都没问过 */
  asked?: Record<string, string[]>;
  /** 问询分支播完后要回到的选择卡(栈顶是最近一次);旧存档没有 */
  returns?: ReturnPoint[];
  /** 本局去过的章,按先后(章节 id,ADR-097);没有章节的作品没有 */
  visitedChapters?: string[];
  /** 本局已经结算过的章(每章一局只结算一次) */
  settledChapters?: string[];
  /** 这一局的编号(播放器开局时给;走过的路线按它分局记,见 voyage.ts)。旧存档没有 */
  run?: string;
  /**
   * phase=recap 时:正在结算的章;next 是确认后要进入的分镜,route = 确认后到选路页,
   * 两样都没有 = 结局之后的结算(endingShot 指向结局)
   */
  recap?: { chapter: string; next?: string; route?: true };
}

/** 问询分支的返回点:回到哪一镜哪一拍挂的哪张选择卡 */
export interface ReturnPoint {
  shot: string;
  beatIndex: number;
  cardId: string;
}

export interface SaveData extends EngineState {
  engineVersion: string;
}

// ---------- 内部工具(纯函数) ----------

function declMap(bundle: PlayBundle): Map<string, VariableDecl> {
  return new Map(bundle.variables.map((v) => [varKeyOf(v.entity, v.key), v]));
}

function initVars(bundle: PlayBundle): Record<string, VarValue> {
  const vars: Record<string, VarValue> = {};
  for (const v of bundle.variables) vars[varKeyOf(v.entity, v.key)] = v.initial;
  return vars;
}

function applyEffects(vars: Record<string, VarValue>, effects: VarEffect[], decls: Map<string, VariableDecl>): void {
  for (const e of effects) {
    const k = varKeyOf(e.entity, e.key);
    const decl = decls.get(k);
    if (!decl) continue; // bundle 组装期已校验;防御性跳过
    if (e.op === "add" && typeof e.value === "number" && typeof vars[k] === "number") {
      vars[k] = clamp(vars[k] as number + e.value, decl);
    } else {
      vars[k] = e.value;
    }
  }
}

/** 纯函数版效果应用(路径表等离线分析用):返回新变量表,不改入参 */
export function applyVarEffects(vars: Record<string, VarValue>, effects: VarEffect[], bundle: PlayBundle): Record<string, VarValue> {
  const out = { ...vars };
  applyEffects(out, effects, declMap(bundle));
  return out;
}

function clamp(n: number, decl: VariableDecl): number {
  let out = n;
  if (decl.min !== undefined) out = Math.max(decl.min, out);
  if (decl.max !== undefined) out = Math.min(decl.max, out);
  return out;
}

/** 作品里哪些章被「去过某章」的条件读到(ADR-097) */
const visitReads = new WeakMap<PlayBundle, ReadonlySet<string>>();
function chaptersRead(bundle: PlayBundle): ReadonlySet<string> {
  const known = visitReads.get(bundle);
  if (known) return known;
  const read = new Set<string>();
  const look = (cond: Condition | undefined) => cond && walkCondition(cond, "", (leaf) => leaf.visited && read.add(leaf.visited));
  for (const line of bundle.storylines) {
    for (const e of line.graph.edges) look(e.guard);
    for (const s of line.route?.stops ?? []) look(s.condition);
  }
  for (const shot of Object.values(bundle.shots)) for (const card of shot.choices) for (const o of card.options) look(o.condition);
  for (const c of bundle.chapters ?? []) for (const q of c.recap?.quotes ?? []) look(q.condition);
  visitReads.set(bundle, read);
  return read;
}

/**
 * 变量表里补上去过哪些章:条件一律从变量表里求值,「去过某章」也记成表里的一项(visitKeyOf)。
 * 以 visitedChapters 为准,只记有条件读到的,用不到的作品变量表不变。
 */
function withVisits(vars: Record<string, VarValue>, visited: readonly string[], bundle: PlayBundle): Record<string, VarValue> {
  const read = chaptersRead(bundle);
  if (read.size === 0) return vars;
  const out = { ...vars };
  for (const id of read) {
    if (visited.includes(id)) out[visitKeyOf(id)] = true;
    else delete out[visitKeyOf(id)];
  }
  return out;
}

/** 条件树求值:叶子查复合键变量比较;未声明变量恒 false(防御,bundle 已校验);「去过某章」看变量表里记没记 */
export function evalCondition(cond: Condition, vars: Record<string, VarValue>): boolean {
  if ("all" in cond && cond.all) return cond.all.every((c) => evalCondition(c, vars));
  if ("any" in cond && cond.any) return cond.any.some((c) => evalCondition(c, vars));
  if ("not" in cond && cond.not) return !evalCondition(cond.not, vars);
  if (cond.visited !== undefined) return (vars[visitKeyOf(cond.visited)] === true) === cond.value;
  if ("var" in cond && cond.var !== undefined && cond.op !== undefined && "value" in cond) {
    const cur = vars[varKeyOf(cond.entity, cond.var)];
    const target = cond.value;
    switch (cond.op) {
      case "eq": return cur === target;
      case "ne": return cur !== target;
      case "gt": return typeof cur === "number" && typeof target === "number" && cur > target;
      case "gte": return typeof cur === "number" && typeof target === "number" && cur >= target;
      case "lt": return typeof cur === "number" && typeof target === "number" && cur < target;
      case "lte": return typeof cur === "number" && typeof target === "number" && cur <= target;
      default: return false;
    }
  }
  return false;
}

// ---------- 呈现推导(ADR-018 无 bg/立绘指令:画面从拍文本 @ 引用派生) ----------

interface EntityIndex {
  byToken: Map<string, PlayEntity>;
  byId: Map<string, PlayEntity>;
}

function entityIndex(bundle: PlayBundle): EntityIndex {
  const idx: EntityIndex = { byToken: new Map(), byId: new Map() };
  for (const e of bundle.codex) {
    idx.byToken.set(e.name, e);
    idx.byToken.set(e.id, e);
    idx.byId.set(e.id, e);
  }
  // 原文名字(ADR-074):引用永远按原文写;同名时当前语言的名字优先
  for (const e of bundle.codex) for (const n of e.refNames ?? []) if (!idx.byToken.has(n)) idx.byToken.set(n, e);
  return idx;
}

/**
 * 收集一拍"在场"的 @ 引用:情节描述 + 对白 speaker,按出现顺序去重。
 * 对白正文里的 @ 只是提及(如"去找 @顾晚秋"),不代表人物在场,不参与画面推导。
 */
function beatMentions(beat: BundleBeat): string[] {
  const tokens = [beat.description, ...beat.dialogue.map((l) => l.speaker)].flatMap(extractMentions);
  // speaker 通常直接写实体名而不带 @
  for (const l of beat.dialogue) if (l.speaker && !l.speaker.includes("@")) tokens.push(l.speaker);
  const out: string[] = [];
  for (const t of tokens) if (!out.includes(t)) out.push(t);
  return out;
}

/**
 * 一拍的画面:背景=本拍首个 @ 场景的主图,覆盖上一拍(本拍未 @ 场景则沿用);
 * 立绘=在场人物(全身正面优先)。
 */
/**
 * 一拍的底图与立绘。有首帧图的拍整幅显示首帧(人物已经画在里面,不再叠立绘);
 * sceneBgUrl 是没有首帧时该用、也留给后面的拍沿用的场景图:首帧只属于这一拍,不往后带。
 */
function presentBeat(
  bundle: PlayBundle,
  beat: PlayBeat,
  prevBgUrl: string | undefined,
): { bgUrl?: string; sceneBgUrl?: string; sprites: SpriteView[] } {
  const idx = entityIndex(bundle);
  let sceneBg: string | undefined;
  const sprites: SpriteView[] = [];
  for (const token of beatMentions(beat)) {
    const ent = idx.byToken.get(token);
    if (!ent) continue;
    if (ent.type === "scene") {
      if (sceneBg === undefined && ent.portraitUrl) sceneBg = ent.portraitUrl; // 场景主图=establishing
    } else if (ent.type === "character" && !sprites.some((s) => s.entityId === ent.id)) {
      sprites.push({ entityId: ent.id, name: ent.name, url: ent.fullFrontUrl ?? ent.portraitUrl });
    }
  }
  const sceneBgUrl = sceneBg ?? prevBgUrl;
  if (beat.frameUrl && !beat.videoUrl) return { bgUrl: beat.frameUrl, sceneBgUrl, sprites: [] };
  return { bgUrl: sceneBgUrl, sceneBgUrl, sprites };
}

/** 把 @ 引用还原成实体显示名(slug 引用换成名字);引用后紧跟中文时去掉分隔空格 */
function stripMentions(text: string, idx: EntityIndex): string {
  const re = new RegExp(`${MENTION_RE.source}( (?=[^\\x00-\\x7F]))?`, "g");
  return text.replace(re, (_m, token: string) => idx.byToken.get(token)?.name ?? token).trim();
}

/**
 * 玩家旁白:description 是给分镜/生成用的情节描述,不是台词。
 * 有对白或有视频的拍不再重复显示;只有纯图文且无对白的拍,用去掉 @ 标记的描述兜底,避免文本框空白。
 */
function beatNarration(bundle: PlayBundle, beat: PlayBeat): string {
  if (beat.dialogue.length > 0 || beat.videoUrl) return "";
  // 换了语言的旁白(ADR-074)已是显示文字
  if (beat.narration !== undefined) return beat.narration.trim();
  return stripMentions(beat.description, entityIndex(bundle));
}

/**
 * 对白说话人的显示名(ADR-074):说话人写的是实体(名字、slug,可带 @)时显示当前语言的名字,
 * 其他(旁白、临时说话人)原样
 */
function speakerName(speaker: string, idx: EntityIndex): string {
  const token = speaker.startsWith("@") ? speaker.slice(1) : speaker;
  return idx.byToken.get(token)?.name ?? speaker;
}

/**
 * 一拍里与图鉴有关的实体 id(ADR-063,收录与出场提示共用):
 * present = 在场(描述 @ 到或开口说话);mentioned = 玩家看到的文字里提到(旁白、台词、锚在这拍的选择卡提问),
 * 文字里 @ 引用一律算,名字与别称由 match 判定(见 codexMatcher)。两组都只含实体 id,按出现顺序去重
 */
export function beatCodexRefs(
  bundle: PlayBundle,
  shotId: string,
  beatIndex: number,
  match: (plain: string) => Array<{ entity: string }>,
): { present: string[]; mentioned: string[] } {
  const shot = bundle.shots[shotId];
  const beat = shot?.beats[beatIndex];
  if (!shot || !beat) return { present: [], mentioned: [] };
  const idx = entityIndex(bundle);
  const present: string[] = [];
  for (const t of beatMentions(beat)) {
    const e = idx.byToken.get(t);
    if (e && !present.includes(e.id)) present.push(e.id);
  }
  const texts = [
    ...(beat.dialogue.length > 0 || beat.videoUrl ? [] : [beat.narration ?? beat.description]),
    ...beat.dialogue.map((l) => l.text),
    ...shot.choices.filter((c) => c.anchorBeat === beat.id).map((c) => c.narration),
  ];
  const mentioned: string[] = [];
  const add = (id: string | undefined) => id && !mentioned.includes(id) && mentioned.push(id);
  for (const text of texts) {
    for (const t of extractMentions(text)) add(idx.byToken.get(t)?.id);
    for (const m of match(stripMentions(text, idx))) add(m.entity);
  }
  return { present, mentioned };
}

// ---------- 状态机 ----------

export interface StepResult {
  state: EngineState;
  commands: EngineCommand[];
}

function emptyState(bundle: PlayBundle): EngineState {
  return { schemaVersion: 1, vars: initVars(bundle), position: null, phase: "beat" };
}

/** 开始游戏(标题画面点「开始游戏」):有选角卡先弹选角(单主角照弹,ADR-039),无选角卡直接进第一条线;run 是这一局的编号 */
export function newGame(bundle: PlayBundle, run?: string): StepResult {
  const empty: EngineState = { ...emptyState(bundle), ...(run ? { run } : {}) };
  if (bundle.storylines.length === 0) throw new Error("bundle 无剧情流,无法开始");
  if (bundle.selection) {
    const state: EngineState = { ...empty, phase: "select_storyline" };
    return {
      state,
      commands: [{ type: "SELECT_STORYLINE", prompt: bundle.selection.prompt, candidates: bundle.selection.candidates }],
    };
  }
  return enterStoryline(empty, bundle, bundle.storylines[0]!.id);
}

function findStoryline(bundle: PlayBundle, id: string): PlayStoryline | undefined {
  return bundle.storylines.find((s) => s.id === id);
}

// ---------- 章节结算(ADR-064) ----------

/** 章序:不在章节表里(作品没有章节、没分章、指向已删的章)为 -1 */
function chapterIndexOf(bundle: PlayBundle, chapterId: string | undefined): number {
  if (!chapterId || !bundle.chapters) return -1;
  return bundle.chapters.findIndex((c) => c.id === chapterId);
}

const PLAY_GRAPHS = new WeakMap<PlayStoryline, { shots: PlayBundle["shots"]; graph: PlayStoryline["graph"] }>();
/** 一条线实际能怎么走的图(ADR-097):有路线时把选路页能去的下一章画成连线;没有路线时就是原图。回廊、探索度用它 */
export function playGraph(bundle: PlayBundle, line: PlayStoryline): PlayStoryline["graph"] {
  if (!line.route) return line.graph;
  const known = PLAY_GRAPHS.get(line);
  if (known?.shots === bundle.shots) return known.graph;
  const graph = routeGraph(line.graph, line.route, (id) => bundle.shots[id]);
  PLAY_GRAPHS.set(line, { shots: bundle.shots, graph });
  return graph;
}

/** 分镜所在章的序号;没分章为 -1 */
export function shotChapterIndex(bundle: PlayBundle, shotId: string): number {
  return chapterIndexOf(bundle, bundle.shots[shotId]?.chapter);
}

/** 本局去过的章(还在作品里的);存档没记时按所在分镜(或结局)推出 */
export function visitedChapters(state: Pick<EngineState, "visitedChapters" | "position" | "endingShot">, bundle: PlayBundle): string[] {
  const known = (state.visitedChapters ?? []).filter((id) => chapterIndexOf(bundle, id) >= 0);
  if (known.length) return known;
  const at = state.position?.shot ?? state.endingShot;
  const index = at ? shotChapterIndex(bundle, at) : -1;
  return index >= 0 ? [bundle.chapters![index]!.id] : [];
}

/** 进入一镜时记下这一章去过了 */
function reachShot(state: EngineState, bundle: PlayBundle, shotId: string): EngineState {
  const visited = visitedChapters(state, bundle);
  const index = shotChapterIndex(bundle, shotId);
  const id = index >= 0 ? bundle.chapters![index]!.id : undefined;
  const next = id && !visited.includes(id) ? [...visited, id] : visited;
  if (next.length === 0 || (next.length === state.visitedChapters?.length && next === visited)) return state;
  return { ...state, visitedChapters: next, vars: withVisits(state.vars, next, bundle) };
}

/**
 * 进入没去过的章之前,该结算哪一章:刚离开的那一章;它结算过了(倒叙回去又出来),就是最近去的、还没结算的一章。
 * 没有该结算的为 -1
 */
function chapterToSettle(state: EngineState, bundle: PlayBundle): number {
  const settled = new Set(state.settledChapters ?? []);
  const from = state.position ? shotChapterIndex(bundle, state.position.shot) : -1;
  if (from < 0) return -1;
  if (!settled.has(bundle.chapters![from]!.id)) return from;
  const rest = visitedChapters(state, bundle).filter((id) => !settled.has(id));
  return chapterIndexOf(bundle, rest[rest.length - 1]);
}

/** 停在结算页;这一章没写结算时为 null */
function settle(state: EngineState, bundle: PlayBundle, to: { next: string } | { route: true }): StepResult | null {
  const index = chapterToSettle(state, bundle);
  const cmd = "next" in to ? recapCommand(bundle, index, state, "next", shotChapterIndex(bundle, to.next)) : recapCommand(bundle, index, state, "route");
  if (!cmd) return null;
  if ("route" in to) Object.assign(cmd, openedBy(state, bundle));
  const { pendingCardId: _p, ...rest } = state;
  return {
    state: { ...rest, phase: "recap", recap: { chapter: cmd.chapter, ...to }, settledChapters: [...(state.settledChapters ?? []), cmd.chapter] },
    commands: [cmd],
  };
}

/**
 * 挑评语(ADR-064 D8):只在满足条件的里挑,带条件的优先于不带条件的,其次按作者写的顺序;
 * 同一个人只取一句,最多 max 句。结果按作者写的顺序排。
 */
export function pickRecapQuotes<Q extends { speaker: string; condition?: Condition }>(
  quotes: readonly Q[],
  vars: Record<string, VarValue>,
  max: number = RECAP_SHOWN_QUOTES,
): Q[] {
  const ok = quotes.map((q, i) => ({ q, i })).filter(({ q }) => !q.condition || evalCondition(q.condition, vars));
  const ordered = [...ok.filter(({ q }) => q.condition), ...ok.filter(({ q }) => !q.condition)];
  const seen = new Set<string>();
  const picked: Array<{ q: Q; i: number }> = [];
  for (const item of ordered) {
    if (picked.length >= max) break;
    if (seen.has(item.q.speaker)) continue;
    seen.add(item.q.speaker);
    picked.push(item);
  }
  return picked.sort((a, b) => a.i - b.i).map(({ q }) => q);
}

/**
 * 一章的结算指令;这一章没写结算时为 null。
 * 评语是「他人眼中的你」:章节按作品共用,本线主角自己的评语不出(留给其他线)
 */
export function recapCommand(
  bundle: PlayBundle,
  index: number,
  state: Pick<EngineState, "vars" | "playerCharacter">,
  after: RecapCommand["after"],
  nextIndex = -1,
): RecapCommand | null {
  const chapter = bundle.chapters?.[index];
  if (!chapter?.recap) return null;
  const next = nextIndex >= 0 ? bundle.chapters?.[nextIndex] : undefined;
  return {
    type: "SHOW_RECAP",
    chapter: chapter.id,
    index,
    title: chapter.title,
    ...(chapter.epigraph ? { epigraph: chapter.epigraph } : {}),
    event: chapter.recap.event,
    quotes: pickRecapQuotes(
      chapter.recap.quotes.map((q, i) => ({ ...q, index: i })).filter((q) => q.speaker !== state.playerCharacter),
      state.vars,
    ).map((q) => ({ speaker: q.speaker, text: q.text, index: q.index, ...(q.voice ? { voice: q.voice } : {}) })),
    after,
    ...(next ? { nextChapter: next.id } : {}),
  };
}

/** 结局之后有没有本章结算(结局页据此显示「继续」):结局所在章写了结算,结局没关掉(ending.recap=false) */
export function endingRecapIndex(state: Pick<EngineState, "phase" | "endingShot">, bundle: PlayBundle): number {
  if (state.phase !== "ended" || !state.endingShot) return -1;
  if (bundle.shots[state.endingShot]?.ending?.recap === false) return -1;
  const index = shotChapterIndex(bundle, state.endingShot);
  return index >= 0 && bundle.chapters![index]!.recap ? index : -1;
}

/**
 * 去下一镜(沿连线、选项跳转、开局、选路页):进入本局没去过的章,且刚离开的那一章写了结算、这一局还没结算过时,
 * 先停在 recap 阶段出结算;否则直接进镜。问询分支不走这里(跳去问一句不算换章)。
 */
function advanceTo(state: EngineState, bundle: PlayBundle, storylineId: string, shotId: string): StepResult {
  const to = shotChapterIndex(bundle, shotId);
  if (to >= 0 && !visitedChapters(state, bundle).includes(bundle.chapters![to]!.id)) {
    const recap = settle(state, bundle, { next: shotId });
    if (recap) return recap;
  }
  return enterShot(reachShot(state, bundle, shotId), bundle, storylineId, shotId);
}

/** CONTINUE:结算页点「下一章」进目标分镜、点「选下一章」到选路页;结局页点「继续」出本章结算;其余阶段忽略 */
function continueFrom(state: EngineState, bundle: PlayBundle): StepResult {
  if (state.phase === "recap" && (state.recap?.next || state.recap?.route)) {
    const { recap, ...rest } = state;
    if (recap!.route) return arriveAtRoute(rest, bundle) ?? { state, commands: [] };
    const target = recap!.next!;
    if (!state.storylineId || !bundle.shots[target]) return { state, commands: [] };
    return enterShot(reachShot({ ...rest, phase: "beat" }, bundle, target), bundle, state.storylineId, target);
  }
  const index = endingRecapIndex(state, bundle);
  const cmd = index >= 0 ? recapCommand(bundle, index, state, "ending") : null;
  if (!cmd) return { state, commands: [] };
  return { state: { ...state, phase: "recap", recap: { chapter: cmd.chapter } }, commands: [cmd] };
}

// ---------- 章节路线(ADR-097) ----------

/** 选路页上怎么介绍一站:没有这一章了为 undefined;ready = 定好了从哪一幕开始,met = 开启条件满足了 */
export interface RouteStopAbout {
  title: string;
  pictureUrl?: string;
  ready: boolean;
  met: boolean;
}

/** 去过这几章以后,路线上每一站能不能去、锁着给什么提示。游戏里与创作端的预览同一套 */
export function routeStopViews(
  route: { map?: unknown; warn?: boolean; stops: ReadonlyArray<Pick<PlayRouteStop, "chapter" | "open" | "teaser" | "lockedDisplay" | "lockedHint" | "spot">>; links: PlayRoute["links"] },
  visited: ReadonlySet<string>,
  about: (chapter: string) => RouteStopAbout | undefined,
): RouteStopView[] {
  const progress = stopProgress(route, visited);
  const stops = route.stops.flatMap((s): RouteStopView[] => {
    const look = about(s.chapter);
    const at = progress.get(s.chapter);
    if (!look || !at) return [];
    const spot = route.map && s.spot ? { spot: s.spot } : {};
    if (at.stage === "ahead") return [{ chapter: s.chapter, state: "ahead", ...spot }];
    const base = { chapter: s.chapter, title: look.title, ...(s.teaser ? { teaser: s.teaser } : {}), ...(look.pictureUrl ? { pictureUrl: look.pictureUrl } : {}), ...spot };
    if (at.stage === "visited" || at.stage === "missed") return [{ ...base, state: at.stage }];
    // 没定下从哪一幕开始的章去不了(草稿;发布时拦下)
    if (at.stage === "ready" && look.ready && look.met) return [{ ...base, state: "open" }];
    if (s.lockedDisplay === "hide" || (at.stage === "ready" && !look.ready)) return [];
    const hint = s.lockedHint?.trim();
    return [{ ...base, state: "locked", ...(hint ? { hint } : {}), ...(at.stage === "partial" ? { short: at.short } : {}) }];
  });
  // 去了会再错过哪几章:玩家看得到名字的才点名,别的只说处数
  const known = new Set(stops.filter((s) => s.state !== "ahead").map((s) => s.chapter));
  for (const s of stops) {
    if (s.state !== "open" || route.warn === false) continue;
    const closing = closedByGoing(route, visited, s.chapter).filter((c) => about(c) !== undefined);
    if (closing.length === 0) continue;
    const named = closing.filter((c) => known.has(c));
    s.closes = { chapters: named, hidden: closing.length - named.length };
  }
  return stops;
}

/** 选路页现在的样子。开启条件按当时的变量求值 */
export function routeView(state: Pick<EngineState, "vars" | "storylineId" | "visitedChapters" | "position" | "endingShot">, bundle: PlayBundle): RouteCommand | null {
  const line = state.storylineId ? findStoryline(bundle, state.storylineId) : undefined;
  const route = line?.route;
  if (!line || !route) return null;
  const walked = visitedChapters(state, bundle);
  const titleOf = (id: string) => bundle.chapters?.[chapterIndexOf(bundle, id)]?.title;
  const stopOf = new Map(route.stops.map((s) => [s.chapter, s]));
  const stops = routeStopViews(route, new Set(walked), (id) => {
    const title = titleOf(id);
    if (title === undefined) return undefined;
    const s = stopOf.get(id);
    const entry = s?.entry ? bundle.shots[s.entry] : undefined;
    const pictureUrl = s?.pictureUrl ?? bundle.chapters?.[chapterIndexOf(bundle, id)]?.coverUrl ?? entry?.thumbUrl;
    return { title, ...(pictureUrl ? { pictureUrl } : {}), ready: entry !== undefined, met: !s?.condition || evalCondition(s.condition, state.vars) };
  });
  const from = state.position ? bundle.shots[state.position.shot]?.chapter : undefined;
  return {
    type: "SHOW_ROUTE",
    storylineId: line.id,
    ...(from ? { from } : {}),
    ...(route.title?.trim() ? { title: route.title.trim() } : {}),
    ...(route.map ? { map: route.map } : {}),
    stops,
    walked: walked.flatMap((id) => {
      const title = titleOf(id);
      return title === undefined ? [] : [{ chapter: id, title }];
    }),
  };
}

/** 刚走完的这一章新开了哪几处(章节结算页上提一句);原来能去的一处都没有时不提 */
function openedBy(state: EngineState, bundle: PlayBundle): Pick<RecapCommand, "opened"> {
  const route = state.storylineId ? findStoryline(bundle, state.storylineId)?.route : undefined;
  const view = routeView(state, bundle);
  if (!route || !view) return {};
  const before = stopProgress(route, new Set(view.walked.slice(0, -1).map((c) => c.chapter)));
  const open = openStops(view);
  const fresh = open.filter((s) => before.get(s.chapter)?.stage !== "ready");
  return fresh.length > 0 && fresh.length < open.length ? { opened: fresh.map((s) => ({ chapter: s.chapter, title: s.title! })) } : {};
}

const openStops = (view: RouteCommand) => view.stops.filter((s) => s.state === "open");
const entryOf = (line: PlayStoryline, chapter: string) => line.route?.stops.find((s) => s.chapter === chapter)?.entry;

/** 停在选路页;一章都去不了时为 null */
function arriveAtRoute(state: EngineState, bundle: PlayBundle): StepResult | null {
  const view = routeView(state, bundle);
  if (!view || openStops(view).length === 0) return null;
  const { pendingCardId: _p, ...rest } = state;
  return { state: { ...rest, phase: "route" }, commands: [view] };
}

/**
 * 一章走完,由路线定下一步:只有一章可去、也没有锁着给人看的,直接进那一章;
 * 有得选(或有一处锁着看得见)时先出本章结算,再到选路页。一章都去不了时为 null(发布检查拦下,草稿按断头路处理)
 */
function handOver(state: EngineState, bundle: PlayBundle, line: PlayStoryline): StepResult | null {
  const view = routeView(state, bundle);
  const open = view ? openStops(view) : [];
  if (!view || open.length === 0) return null;
  if (open.length === 1 && !view.stops.some((s) => s.state === "locked")) return advanceTo(state, bundle, line.id, entryOf(line, open[0]!.chapter)!);
  return settle(state, bundle, { route: true }) ?? arriveAtRoute(state, bundle);
}

/**
 * 这条连线是不是「本章结束」:无条件地接到另一章的开头。那一章这局去没去过都算:
 * 原来一章接一章的连线留着,玩家先去了后面那章再回头走完这一章时,不能顺着老连线又玩一遍
 */
function endsChapter(bundle: PlayBundle, line: PlayStoryline, fromShot: string, edge: { guard?: Condition }, target: string): boolean {
  if (!line.route || edge.guard) return false;
  const to = bundle.shots[target]?.chapter;
  return to !== undefined && to !== bundle.shots[fromShot]?.chapter && entryOf(line, to) === target;
}

/** 从这一幕沿连线离开(不是选项跳转、不是回问询卡)时,下一步去哪是不是由章节路线定 */
export function leavesByRoute(bundle: PlayBundle, line: PlayStoryline, shotId: string, vars: Record<string, VarValue>): boolean {
  const node = nodeOfShot(line, shotId);
  if (!line.route || !node || node.kind === "ending") return false;
  const edge = pickEdge(line, node.id, vars);
  if (!edge) return true;
  const target = line.graph.nodes.find((n) => n.id === edge.to);
  return target !== undefined && target.kind !== "start" && endsChapter(bundle, line, shotId, edge, target.shot);
}

/** 进路线上的一章,不看开没开:选路页挑好以后、试玩从这一章开始时用。没有这一站、没定从哪一幕开始时为 null */
export function enterChapter(state: EngineState, bundle: PlayBundle, chapter: string): StepResult | null {
  const line = state.storylineId ? findStoryline(bundle, state.storylineId) : undefined;
  const target = line && entryOf(line, chapter);
  if (!line || !target || !bundle.shots[target]) return null;
  return enterShot(reachShot({ ...state, phase: "beat" }, bundle, target), bundle, line.id, target);
}

/** 进入剧情线:定位 start 节点的出边(按序求守卫)→ 进首镜 */
function enterStoryline(state: EngineState, bundle: PlayBundle, storylineId: string): StepResult {
  const line = findStoryline(bundle, storylineId);
  if (!line) throw new Error(`剧情流 "${storylineId}" 不在 bundle 中`);
  const start = line.graph.nodes.find((n) => n.kind === "start");
  if (!start) throw new Error(`剧情线 "${storylineId}" 缺 start 节点`);
  const edge = pickEdge(line, start.id, state.vars);
  if (!edge) throw new Error(`剧情线 "${storylineId}" 的 start 无可达出边`);
  const target = line.graph.nodes.find((n) => n.id === edge.to);
  if (!target || target.kind === "start" || target.kind === undefined) throw new Error("start 出边目标非法");
  const next: EngineState = { ...state, storylineId, phase: "beat" };
  return advanceTo(next, bundle, storylineId, target.shot);
}

/** 进镜:应用 Shot.effects → 渲染第 0 拍(进镜即意味着镜内至少一拍,dsl 保证 beats ≥1) */
function enterShot(state: EngineState, bundle: PlayBundle, storylineId: string, shotId: string): StepResult {
  const shot = bundle.shots[shotId];
  if (!shot) throw new Error(`分镜 "${shotId}" 不在 bundle 中`);
  const vars = { ...state.vars };
  applyEffects(vars, shot.effects, declMap(bundle));
  const next: EngineState = { ...state, vars, position: { shot: shotId, beatIndex: 0 }, phase: "beat" };
  return { state: next, commands: [renderBeat(next, bundle, shot, 0)] };
}

/** 下发给壳层的对白:说话人换成显示名(没变时原样返回同一个数组) */
function dialogueView(bundle: PlayBundle, dialogue: PlayDialogueLine[]): PlayDialogueLine[] {
  if (dialogue.length === 0) return dialogue;
  const idx = entityIndex(bundle);
  let changed = false;
  const out = dialogue.map((l) => {
    const name = speakerName(l.speaker, idx);
    if (name === l.speaker) return l;
    changed = true;
    return { ...l, speaker: name };
  });
  return changed ? out : dialogue;
}

function renderBeat(state: EngineState, bundle: PlayBundle, shot: PlayShot, beatIndex: number): EngineCommand {
  const beat = shot.beats[beatIndex]!;
  const present = presentBeat(bundle, beat, state.bgUrl);
  state.bgUrl = present.sceneBgUrl; // 状态携带沿用背景,保证读档一致
  return {
    type: "RENDER_BEAT",
    shot: shot.id,
    beatIndex,
    bgUrl: present.bgUrl,
    sprites: present.sprites,
    narration: beatNarration(bundle, beat),
    dialogue: dialogueView(bundle, beat.dialogue),
    bgmUrl: shot.bgmUrl,
    videoUrl: beat.videoUrl,
    ...(beat.voices?.some(Boolean) ? { voices: beat.voices } : {}),
    ...(beat.videoUrl && !beat.videoMuted && beat.lineCues?.length === beat.dialogue.length ? { lineCues: beat.lineCues } : {}),
    ...(beat.videoUrl && beat.videoMuted ? { videoMuted: true } : {}),
    ...(beat.soundUrl ? { soundUrl: beat.soundUrl } : {}),
    transition: beat.transition ?? "fade",
  };
}

/** 出边路由:同源多边按数组序求守卫,首个满足者通行;目标不在图中视为无路 */
export function pickEdge(line: PlayStoryline, fromNodeId: string, vars: Record<string, VarValue>) {
  const edge = line.graph.edges.find((e) => e.from === fromNodeId && (!e.guard || evalCondition(e.guard, vars)));
  if (!edge || !line.graph.nodes.some((n) => n.id === edge.to)) return undefined;
  return edge;
}

/** 当前镜在指定线图里的节点(镜→节点 反查;镜象镜在每线各有节点) */
export function nodeOfShot(line: PlayStoryline, shotId: string) {
  return line.graph.nodes.find((n) => (n.kind === "shot" || n.kind === "ending") && n.shot === shotId);
}

/**
 * 拍尽后的出边路由:同源多边按数组序求守卫,首个满足者通行(无守卫=恒真,边序保证殿后)。
 * 问询分支(C5):返回栈不空时,这一镜播完就回到栈顶的选择卡,不走连线;结局镜照常结束。
 */
function routeFromShot(
  state: EngineState,
  bundle: PlayBundle,
  storylineId: string,
  shotId: string,
): StepResult {
  const line = findStoryline(bundle, storylineId);
  if (!line) throw new Error(`剧情流 "${storylineId}" 不在 bundle 中`);
  const node = nodeOfShot(line, shotId);
  if (node?.kind === "ending") {
    const shot = bundle.shots[shotId];
    return {
      state: { ...withInquiry(state, undefined, undefined), phase: "ended", endingShot: shotId, position: null },
      commands: [{ type: "END", endingShot: shotId, title: shot?.title }],
    };
  }
  const back = returnToCard(state, bundle);
  if (back) return back;
  if (!node) throw new Error(`分镜 "${shotId}" 不在线 "${storylineId}" 图中`);
  const deadEnd = (): StepResult => ({
    state: { ...state, phase: "ended", endingShot: shotId, position: null },
    commands: [{ type: "END", endingShot: shotId, title: bundle.shots[shotId]?.title }],
  });
  if (leavesByRoute(bundle, line, shotId, state.vars)) return handOver(state, bundle, line) ?? deadEnd();
  const edge = pickEdge(line, node.id, state.vars);
  if (!edge) return deadEnd(); // 死胡同(组装期校验应已拦截):按到达结局处理,避免玩家卡死
  const target = line.graph.nodes.find((n) => n.id === edge.to)!;
  if (target.kind === "start") return deadEnd(); // 回到 start 无意义,同样按死胡同处理
  return advanceTo(state, bundle, storylineId, target.shot);
}

/**
 * 选择卡上的一个选项(ADR-057):locked=出现条件未满足,置灰显示 hint;隐藏的选项不下发。
 * hint 只放作者写的提示;没写时不带,由播放器按界面语言给默认提示(引擎不产出界面文案,P-126)
 */
export interface ChoiceView {
  id: string;
  label: string;
  locked: boolean;
  hint?: string;
}

export const optionOpen = (o: ChoiceOption, vars: Record<string, VarValue>) => !o.condition || evalCondition(o.condition, vars);

/** 问询记录的键:选择卡 id 只在分镜内唯一 */
export const askedKey = (shotId: string, cardId: string) => `${shotId}/${cardId}`;

/** 这张卡已经问过的选项 */
export function askedOf(state: Pick<EngineState, "asked">, shotId: string, cardId: string): readonly string[] {
  return state.asked?.[askedKey(shotId, cardId)] ?? [];
}

/**
 * 存档与回放点里的问询字段(来自本机或云端存储,不可信):只留合法项,返回点的分镜与选择卡须仍在发布包里;
 * 空的不带字段
 */
export function cleanInquiry(raw: { asked?: unknown; returns?: unknown }, bundle: PlayBundle): Pick<EngineState, "asked" | "returns"> {
  const asked: Record<string, string[]> = {};
  if (raw.asked && typeof raw.asked === "object") {
    for (const [k, v] of Object.entries(raw.asked as Record<string, unknown>)) {
      const ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      if (ids.length) asked[k] = ids;
    }
  }
  const returns = (Array.isArray(raw.returns) ? raw.returns : []).flatMap((r): ReturnPoint[] => {
    const p = r as Partial<ReturnPoint> | null;
    if (!p || typeof p.shot !== "string" || typeof p.cardId !== "string" || typeof p.beatIndex !== "number") return [];
    return bundle.shots[p.shot]?.choices.some((c) => c.id === p.cardId) ? [{ shot: p.shot, beatIndex: p.beatIndex, cardId: p.cardId }] : [];
  });
  return { ...(Object.keys(asked).length ? { asked } : {}), ...(returns.length ? { returns } : {}) };
}

/** 存档与回放点里的章节记录(不可信):只留还在作品里的章,不重复;空的不带字段 */
export function cleanChapters(raw: { visitedChapters?: unknown; settledChapters?: unknown }, bundle: PlayBundle): Pick<EngineState, "visitedChapters" | "settledChapters"> {
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && chapterIndexOf(bundle, x) >= 0))];
  const visited = ids(raw.visitedChapters);
  const settled = ids(raw.settledChapters);
  return { ...(visited.length ? { visitedChapters: visited } : {}), ...(settled.length ? { settledChapters: settled } : {}) };
}

/** 写回问询记录与返回栈:空的就去掉字段(状态指纹与旧存档一致) */
function withInquiry(state: EngineState, asked: EngineState["asked"], returns: EngineState["returns"]): EngineState {
  const { asked: _a, returns: _r, ...rest } = state;
  return {
    ...rest,
    ...(asked && Object.keys(asked).length ? { asked } : {}),
    ...(returns && returns.length ? { returns } : {}),
  };
}

/** 停在一张卡上等玩家选:这张卡在返回栈里(问询分支又走回了它)时,栈截到它下面 */
function arriveAtCard(state: EngineState, shotId: string, beatIndex: number, card: ChoiceCard): StepResult {
  const at = (state.returns ?? []).findIndex((r) => r.shot === shotId && r.cardId === card.id);
  const returns = at >= 0 ? state.returns!.slice(0, at) : state.returns;
  const next: EngineState = {
    ...withInquiry(state, state.asked, returns),
    position: { shot: shotId, beatIndex },
    phase: "choices",
    pendingCardId: card.id,
  };
  return { state: next, commands: [showChoices(shotId, card, next.vars, askedOf(next, shotId, card.id))] };
}

/** 问询分支播完:回到返回栈顶的选择卡;卡已不存在时丢掉这一层接着找,栈空返回 null */
function returnToCard(state: EngineState, bundle: PlayBundle): StepResult | null {
  let returns = state.returns ?? [];
  while (returns.length) {
    const top = returns[returns.length - 1]!;
    returns = returns.slice(0, -1);
    const shot = bundle.shots[top.shot];
    const card = shot?.choices.find((c) => c.id === top.cardId);
    if (shot && card && shot.beats[top.beatIndex]?.id === card.anchorBeat) {
      return arriveAtCard(withInquiry(state, state.asked, returns), top.shot, top.beatIndex, card);
    }
  }
  return null;
}

function showChoices(shotId: string, card: ChoiceCard, vars: Record<string, VarValue>, asked: readonly string[] = []): EngineCommand {
  const options = card.options.flatMap((o): ChoiceView[] => {
    if (asked.includes(o.id)) return [];
    if (optionOpen(o, vars)) return [{ id: o.id, label: o.label, locked: false }];
    if (o.lockedDisplay === "hide") return [];
    const hint = o.lockedHint?.trim();
    return [{ id: o.id, label: o.label, locked: true, ...(hint ? { hint } : {}) }];
  });
  return { type: "SHOW_CHOICES", shot: shotId, cardId: card.id, narration: card.narration, options };
}

/** 拍播完:若有锚定本拍的选择卡则弹出等待,否则推进下一拍/路由出边 */
function afterBeat(state: EngineState, bundle: PlayBundle): StepResult {
  const { shot: shotId, beatIndex } = state.position!;
  const shot = bundle.shots[shotId]!;
  const beat = shot.beats[beatIndex]!;
  const card = (shot.choices ?? []).find((c) => c.anchorBeat === beat.id);
  if (card) return arriveAtCard(state, shotId, beatIndex, card);
  if (beatIndex + 1 < shot.beats.length) {
    const next: EngineState = { ...state, position: { shot: shotId, beatIndex: beatIndex + 1 }, phase: "beat" };
    return { state: next, commands: [renderBeat(next, bundle, shot, beatIndex + 1)] };
  }
  return routeFromShot(state, bundle, state.storylineId!, shotId);
}

/**
 * 预取下一拍(纯读,不改状态/不应用效果):供壳层提前加载视频与背景,消除换拍空窗。
 * 锚定选择卡(将停下等待玩家)、结局、死胡同时返回 null。
 * 与 afterBeat/routeFromShot 的路由判定保持同构:同镜下一拍 → 镜尾按线图守卫路由 → 下镜第 0 拍。
 */
export function peekNextBeat(
  state: EngineState,
  bundle: PlayBundle,
): { shotId: string; beatIndex: number; videoUrl?: string; bgUrl?: string } | null {
  if (state.phase !== "beat" || !state.position) return null;
  const { shot: shotId, beatIndex } = state.position;
  const shot = bundle.shots[shotId];
  const beat = shot?.beats[beatIndex];
  if (!shot || !beat) return null;
  if ((shot.choices ?? []).some((c) => c.anchorBeat === beat.id)) return null;
  if (beatIndex + 1 < shot.beats.length) return beatViewOf(bundle, shotId, beatIndex + 1);
  if (state.returns?.length) return null; // 问询分支播完回到选择卡
  const line = state.storylineId ? findStoryline(bundle, state.storylineId) : undefined;
  if (!line) return null;
  const node = nodeOfShot(line, shotId);
  if (!node || node.kind === "ending") return null;
  const edge = pickEdge(line, node.id, state.vars);
  const target = edge ? line.graph.nodes.find((n) => n.id === edge.to)! : undefined;
  if (target?.kind === "start") return null;
  if (edge && target && !endsChapter(bundle, line, shotId, edge, target.shot)) return beatViewOf(bundle, target.shot, 0);
  // 本章结束:只有一章可去时就是那一章;要玩家选的,由 peekRoute 给各章的开头
  const ahead = peekRoute(state, bundle);
  return ahead.length === 1 ? ahead[0]! : null;
}

/** 预取选路页上能去的各章的第一拍(ADR-097):停在选路页时、本章最后一拍播放时用,选好就能接上 */
export function peekRoute(state: EngineState, bundle: PlayBundle): Array<{ shotId: string; beatIndex: number; videoUrl?: string; bgUrl?: string }> {
  const line = state.storylineId ? findStoryline(bundle, state.storylineId) : undefined;
  const view = line?.route ? routeView(state, bundle) : null;
  if (!line || !view) return [];
  return openStops(view).flatMap((s) => beatViewOf(bundle, entryOf(line, s.chapter)!, 0) ?? []);
}

function beatViewOf(
  bundle: PlayBundle,
  shotId: string,
  beatIndex: number,
): { shotId: string; beatIndex: number; videoUrl?: string; bgUrl?: string } | null {
  const shot = bundle.shots[shotId];
  const beat = shot?.beats[beatIndex];
  if (!shot || !beat) return null;
  return { shotId, beatIndex, videoUrl: beat.videoUrl, bgUrl: presentBeat(bundle, beat, undefined).bgUrl };
}

/**
 * 状态转移(纯函数;非法事件=原状态+零指令,壳层不会因此卡死)。
 * 确定性回放:同一 (state,event,bundle) 恒得同一结果,无随机/无时钟。
 */
export function transition(state: EngineState, event: EngineEvent, bundle: PlayBundle): StepResult {
  switch (event.type) {
    case "START":
      return newGame(bundle);

    case "SELECT_STORYLINE": {
      if (state.phase !== "select_storyline") return { state, commands: [] };
      const cand = bundle.selection?.candidates.find((c) => c.storylineId === event.storylineId);
      if (!cand) return { state, commands: [] };
      const picked: EngineState = { ...state, playerCharacter: cand.character };
      return enterStoryline(picked, bundle, event.storylineId);
    }

    case "ADVANCE": {
      if (state.phase !== "beat" || !state.position) return { state, commands: [] };
      return afterBeat(state, bundle);
    }

    case "SELECT_OPTION": {
      if (state.phase !== "choices" || !state.position) return { state, commands: [] };
      const shot = bundle.shots[state.position.shot]!;
      const card = (shot.choices ?? []).find((c) => c.id === state.pendingCardId);
      const option = card?.options.find((o) => o.id === event.optionId);
      // 锁定的选项(含被隐藏的)与问过的问询选项不可选:忽略事件,状态不变(ADR-057、C5)
      if (!card || !option || !optionOpen(option, state.vars)) return { state, commands: [] };
      const key = askedKey(shot.id, card.id);
      const askedHere = askedOf(state, shot.id, card.id);
      if (askedHere.includes(option.id)) return { state, commands: [] };
      const vars = { ...state.vars };
      applyEffects(vars, option.effects, declMap(bundle));
      if (option.revisit) {
        // 问询:记下问过,跳去问询分支(播完回到这张卡);没有跳转就直接回到这张卡
        const asked = { ...state.asked, [key]: [...askedHere, option.id] };
        if (option.goto) {
          const returns = [...(state.returns ?? []), { shot: shot.id, beatIndex: state.position.beatIndex, cardId: card.id }];
          return enterShot({ ...withInquiry(state, asked, returns), vars, phase: "beat" }, bundle, state.storylineId!, option.goto);
        }
        return arriveAtCard({ ...withInquiry(state, asked, state.returns), vars }, shot.id, state.position.beatIndex, card);
      }
      // 离开这张卡:清掉它的问询记录;带跳转的是真正的分支,不再回到之前的问询卡
      const { [key]: _left, ...askedRest } = state.asked ?? {};
      const next: EngineState = { ...withInquiry(state, askedRest, option.goto ? undefined : state.returns), vars, phase: "beat" };
      if (option.goto) return advanceTo(next, bundle, state.storylineId!, option.goto);
      // 无 goto:继续锚定拍之后的下一拍
      if (state.position.beatIndex + 1 < shot.beats.length) {
        const cont: EngineState = { ...next, position: { shot: shot.id, beatIndex: state.position.beatIndex + 1 } };
        return { state: cont, commands: [renderBeat(cont, bundle, shot, state.position.beatIndex + 1)] };
      }
      return routeFromShot(next, bundle, state.storylineId!, shot.id);
    }

    case "LOAD": {
      const restored = deserialize(event.save, bundle);
      return restored ?? { state, commands: [] };
    }

    case "CONTINUE":
      return continueFrom(state, bundle);

    case "SELECT_CHAPTER": {
      if (state.phase !== "route") return { state, commands: [] };
      const view = routeView(state, bundle);
      // 锁着的、去过的、没露面的都不可选:忽略事件,状态不变
      const open = view && openStops(view).some((s) => s.chapter === event.chapter);
      return (open && enterChapter(state, bundle, event.chapter)) || { state, commands: [] };
    }
  }
}

// ---------- 存档 ----------

export function serialize(state: EngineState): SaveData {
  return { ...state, engineVersion: ENGINE_VERSION };
}

/** 读档:版本不符/线或镜已不存在(内容漂移)→ null 拒读;成功则重放当前等待位的指令 */
export function deserialize(save: SaveData, bundle: PlayBundle): StepResult | null {
  if (save.schemaVersion !== SUPPORTED_SCHEMA_VERSION) return null;
  if (save.engineVersion !== ENGINE_VERSION) return null;
  // 历史遗留的选角状态档一律拒读(修复前的自动存档会把 select_storyline 落盘,
  // 恢复表现为「玩到中间又要选人物」);选角未完成=游戏未开始,无进度可恢复
  if (save.phase === "select_storyline") return null;
  const state: EngineState = {
    schemaVersion: save.schemaVersion,
    storylineId: save.storylineId,
    playerCharacter: save.playerCharacter,
    vars: { ...save.vars },
    position: save.position ? { ...save.position } : null,
    phase: save.phase,
    pendingCardId: save.pendingCardId,
    endingShot: save.endingShot,
    bgUrl: save.bgUrl,
    ...cleanInquiry(save, bundle),
    ...cleanChapters(save, bundle),
    ...(typeof save.run === "string" ? { run: save.run } : {}),
    ...(save.phase === "recap" && save.recap ? { recap: { ...save.recap } } : {}),
  };
  // 完整性:引用的线/镜必须仍在 bundle 中
  if (state.storylineId && !findStoryline(bundle, state.storylineId)) return null;
  if (state.position && !bundle.shots[state.position.shot]) return null;
  state.vars = withVisits(state.vars, visitedChapters(state, bundle), bundle);

  switch (state.phase) {
    case "select_storyline":
      if (!bundle.selection) return null;
      return {
        state,
        commands: [{ type: "SELECT_STORYLINE", prompt: bundle.selection.prompt, candidates: bundle.selection.candidates }],
      };
    case "beat": {
      const shot = bundle.shots[state.position!.shot]!;
      const beatIndex = Math.min(state.position!.beatIndex, shot.beats.length - 1);
      state.position = { shot: shot.id, beatIndex };
      return { state, commands: [renderBeat(state, bundle, shot, beatIndex)] };
    }
    case "choices": {
      const shot = bundle.shots[state.position!.shot]!;
      const card = (shot.choices ?? []).find((c) => c.id === state.pendingCardId);
      if (!card) return null;
      return {
        state,
        commands: [showChoices(shot.id, card, state.vars, askedOf(state, shot.id, card.id))],
      };
    }
    case "ended":
      return { state, commands: [{ type: "END", endingShot: state.endingShot!, title: bundle.shots[state.endingShot!]?.title }] };
    case "recap":
      return resumeRecap(state, bundle);
    case "route":
      return resumeRoute(state, bundle);
    default:
      return null;
  }
}

/**
 * 读档停在选路页:按现在的内容重算各章能不能去(条件照存档里的变量重新求值)。
 * 路线改过、一章都去不了(或线已经没有路线)时,回到刚走完的那一幕的最后一拍,从那里照新内容往下走。
 */
function resumeRoute(state: EngineState, bundle: PlayBundle): StepResult | null {
  const again = arriveAtRoute(state, bundle);
  if (again) return again;
  const shot = state.position ? bundle.shots[state.position.shot] : undefined;
  if (!shot) return null;
  const beatIndex = shot.beats.length - 1;
  const back: EngineState = { ...state, phase: "beat", position: { shot: shot.id, beatIndex } };
  return { state: back, commands: [renderBeat(back, bundle, shot, beatIndex)] };
}

/**
 * 读档停在结算页:重发结算指令(评语按存档里的变量重挑,结果一致)。
 * 章节或结算已被删掉时不卡住:跨章的直接进目标分镜,结局之后的回到结局页。
 */
function resumeRecap(state: EngineState, bundle: PlayBundle): StepResult | null {
  const recap = state.recap;
  if (!recap) return null;
  const { recap: _r, ...rest } = state;
  if (recap.route) {
    const cmd = recapCommand(bundle, chapterIndexOf(bundle, recap.chapter), state, "route");
    return cmd ? { state, commands: [{ ...cmd, ...openedBy(state, bundle) }] } : resumeRoute(rest, bundle);
  }
  if (recap.next) {
    if (!bundle.shots[recap.next] || !state.storylineId) return null;
    const cmd = recapCommand(bundle, chapterIndexOf(bundle, recap.chapter), state, "next", shotChapterIndex(bundle, recap.next));
    if (cmd) return { state, commands: [cmd] };
    return enterShot(reachShot({ ...rest, phase: "beat" }, bundle, recap.next), bundle, state.storylineId, recap.next);
  }
  if (!state.endingShot || !bundle.shots[state.endingShot]) return null;
  const cmd = recapCommand(bundle, chapterIndexOf(bundle, recap.chapter), state, "ending");
  if (cmd) return { state, commands: [cmd] };
  return { state: { ...rest, phase: "ended" }, commands: [{ type: "END", endingShot: state.endingShot, title: bundle.shots[state.endingShot]?.title }] };
}
