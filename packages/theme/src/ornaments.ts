/**
 * 纹样包注册表（规格 §4.3）。纹样包是一组手工设计的图形，赋予文化主题辨识度；
 * 主题 JSON 只引用包 id，AI 只能挑选已有的包。
 *
 * 图形用结构化数据（路径 + 语义色）而不是 SVG 字符串：颜色随主题推导，渲染端不需要 innerHTML。
 * 坐标约定见各字段注释；渲染端（runtime-react/scroll）负责定位、缩放、镜像与置灰。
 */

import type { PlayerKit } from "./schema";

/** 纹样包可追加的枚举槽位（badge 是播放器的新内容角标，ADR-061） */
export type OrnamentSlot = "frame" | "plaque" | "ending" | "marker" | "texture" | "badge";

/** 语义色：对应长卷内容层变量 --sc-* */
export const ORNAMENT_PAINTS = [
  "stage-bg",
  "ink",
  "ink-dim",
  "primary",
  "primary-bright",
  "primary-deep",
  "on-primary",
  "exit",
  "idle",
  "accent",
  "on-accent",
  "accent-soft",
  "frame-a",
  "frame-b",
  "frame-c",
  "frame-mat",
  "plaque-bg",
  "plaque-line",
  "glow",
] as const;
export type OrnamentPaint = (typeof ORNAMENT_PAINTS)[number];

export interface OrnamentShape {
  d: string;
  fill?: OrnamentPaint;
  stroke?: OrnamentPaint;
  /** 描边宽度（图形坐标单位） */
  width?: number;
  opacity?: number;
}

export interface Glyph {
  shapes: OrnamentShape[];
}

/** 平铺纹理：w × h 的单元格 */
export interface Tile extends Glyph {
  w: number;
  h: number;
}

/** 播放器专用图形 */
export interface PlayerGraphics {
  /** 卷轴（panel: scroll）轴头：以轴头中心为原点，约 30 × 24；上端照画，下端上下镜像 */
  rodCap?: Glyph;
  /** 卷轴轴身：竖直平铺的单元，w 即轴身宽，原点在单元左上角 */
  rod?: Tile;
  /** 结局页背景纹：以画面中心为原点、外径约 300 的大幅图案，由渲染端以低不透明度铺在背景 */
  endingMotif?: Glyph;
  /**
   * 选择时的氛围动效（A9）：一个粒子图形（以中心为原点，约 16 × 16）按确定的位置撒 count 个，
   * rise 缓慢上飘、fall 缓慢下落、twinkle 原地明灭；渲染端用 CSS 变换动画，减少动效时不显示。
   */
  ambient?: { glyph: Glyph; count: number; motion: "rise" | "fall" | "twinkle" };
  /**
   * 回廊中层造型（B2a）：横向回廊里关键幕画成建筑、过场幕画成小造型、选项点画成石台。
   * 都以造型底部中心（落地点）为原点、向上（-y）展开。没有时回廊仍画画框。
   */
  scenery?: SceneryGraphics;
  /**
   * 底层全景（B2c，位图）：横版、竖版各一，铺满回廊背景并洗色，替代封面虚化。
   * 值是素材目录里的相对路径；源文件在 `packages/theme/assets/<id>/<version>/`，服务端启动时同步进对象存储
   * （`packAssetKey`），发布时写进 `skin.assets` 并绑定到版本（ADR-061 补充九）。
   */
  backdrop?: { landscape: string; portrait: string };
  /**
   * 位图铭牌（ADR-072 补充）：某个名牌取值（plaque）在播放器里用两张透明底位图画（常态、高亮），按九宫格拉伸。
   * size 是位图像素尺寸，slice 是上、右、下、左的切片（像素）；左右切片含端饰，上下切片之和接近整高（只留几像素竖向拉伸），
   * 上下边按 round 平铺（边上的饰钉不变形）。位图按铭牌高度等比缩放；没有同步好的素材时退回矢量名牌。
   * primary 可选：主按钮（如「继续」）另用一张外形不同的位图，自带尺寸与切片；没有时主按钮用 active。
   */
  plate?: {
    plaque: string;
    normal: string;
    active: string;
    size: [number, number];
    slice: [number, number, number, number];
    primary?: { file: string; size: [number, number]; slice: [number, number, number, number] };
  };
  /** 主菜单入口图标位图（铭牌菜单 title: framed 用，ADR-072 补充）：剧情回廊、图鉴、结局收藏各一张，正方形 */
  menuIcons?: { gallery: string; codex: string; ending: string };
  /**
   * 圆形系统按钮（铭牌菜单右上「设置」「结束游戏」，ADR-072 补充）：常态、悬停两张空底钮（正方形），
   * 符号另给透明底小图叠在钮上；文字由播放器写在钮下。
   */
  roundButton?: { normal: string; active: string; icons: { settings: string; quit: string } };
  /**
   * 探索度进度条（铭牌菜单底部，ADR-072 补充）：空轨道按横向三宫格拉伸（cap 是两端保留的像素），
   * 填充图沿横向平铺后按进度裁切，节点分暗、亮两张。trackSize 是轨道位图尺寸，fillHeight 是填充图高度（像素）。
   */
  progress?: { track: string; fill: string; milestone: string; milestoneLit: string; trackSize: [number, number]; cap: number; fillHeight: number };
  /** 面板边框（ADR-072 补充）：中心透明的九宫格边框，四边切片相同（slice），叠在面板底色上；替代矢量角花 */
  panelFrame?: { file: string; size: number; slice: number };
  /** 结局章（ADR-072 补充）：圆章暗、亮两张（正方形 size），中心玻璃直径 glass，结局符号叠在玻璃上 */
  seal?: { normal: string; lit: string; size: number; glass: number };
  /** 人物立绘框（ADR-072 补充）：位图尺寸 size，opening 是透明开口（x, y, w, h，像素），头像先裁成椭圆再叠框 */
  portraitFrame?: { file: string; size: [number, number]; opening: [number, number, number, number] };
  /** 设置页音量滑块的圆钮（ADR-072 补充）：常态、悬停两张正方形（size 像素）；轨道与填充借用 progress，没有 progress 时不用 */
  slider?: { knob: string; knobActive: string; size: number };
  /** 小铭牌（设置页开关与语言选项，ADR-072 补充）：常态、选中两张，横向三宫格拉伸，slice 是上、右、下、左（像素） */
  chip?: { normal: string; active: string; size: [number, number]; slice: [number, number, number, number] };
  /** 图鉴分类书签（book 版式，ADR-072 补充）：常态、选中两张，横向三宫格拉伸；位图宽度就是书签的最小宽度 */
  tab?: { normal: string; active: string; size: [number, number]; slice: [number, number, number, number] };
  /** 游戏内控制条与关闭钮的小图标（ADR-072 补充），正方形透明底；设置图标借用 roundButton.icons.settings */
  controlIcons?: { sound: string; soundOff: string; gallery: string; codex: string; close: string };
  /** 地图式选路页自带的底图（ADR-097）：16:9，图上有地名，所以中英文界面各一张；作品没配底图时用它 */
  chart?: { zh: string; en: string };
  /** 地图式选路页上玩家所在处的小图（ADR-097）：朝右，以中心为原点，约 60 × 30；没有时画一颗菱形 */
  vessel?: Glyph;
}

export interface SceneryGraphics {
  /** 关键幕建筑，约 220 宽；window 是嵌分镜首帧的门窗（图形坐标） */
  key: Glyph & { window: { x: number; y: number; w: number; h: number } };
  /**
   * 过场幕：走过（亮）与没走过（暗）各一。没有 minorWindow 时是约 32 × 60 的小造型（灯笼、舱灯）；
   * 有 minorWindow 时是约 100 宽、带小窗的造型，窗里嵌这一幕的首帧（图形坐标，按原尺寸画、不缩放）。
   */
  minorLit: Glyph;
  minorDark: Glyph;
  minorWindow?: { x: number; y: number; w: number; h: number; round?: boolean };
  /** 选项点，约 32 × 36 */
  choice: Glyph;
  /** 结局建筑（约 240 宽），window 嵌结局首帧；没有时结局仍画结局章 */
  ending?: Glyph & { window: { x: number; y: number; w: number; h: number } };
  /** 上层点缀（B2b）：按作品 id 确定性散布在留白处 */
  decor?: SceneryDecor[];
  /** 分章画卷卷尾的章节出口（ADR-064 E6）；没有时渲染端画通用出口 */
  exit?: SceneryExit;
}

/** 章节出口：以底部中心为原点向上展开；plaque 是写章序的牌匾（图形坐标），ink 是牌匾文字的语义色 */
export interface SceneryExit extends Glyph {
  plaque: { x: number; y: number; w: number; h: number };
  ink: OrnamentPaint;
}

export interface SceneryDecor {
  id: string;
  glyph: Glyph;
  /** ground：树木等落地的；sky：云、飞鸟等飘在空中的 */
  layer: "ground" | "sky";
  /** 相对原点的外接框 */
  box: { x: number; y: number; w: number; h: number };
}

/**
 * 播放器可用的网页字体（A3b）。源字体不进仓库：服务端镜像构建时按 sha256 下载到 PLAYER_FONT_DIR，
 * 发布时按作品文字与界面文案生成 WOFF2 子集。只收开源授权、允许子集化网页分发的字体。
 */
export const PLAYER_WEBFONTS: Record<string, { family: string; file: string; license: string; source: string }> = {
  wenkai: {
    family: "LXGW WenKai",
    file: "LXGWWenKai-Regular.ttf",
    license: "OFL-1.1（附加许可：子集化后仅用于网页字体分发时可保留原名）",
    source: "https://github.com/lxgw/LxgwWenKai/releases/tag/v1.530",
  },
  // B4：西文展示字体，只覆盖拉丁字母，中文落到主题字体栈。不收带保留字体名（RFN）的 OFL 字体：子集算修改版，不能沿用原名
  "special-elite": {
    family: "Special Elite",
    file: "SpecialElite-Regular.ttf",
    license: "Apache-2.0",
    source: "https://github.com/google/fonts/tree/5026800714d07231937d92eb4cceabf06e05d74e/apache/specialelite",
  },
  // 鹦鹉螺：仿 19 世纪下半叶书籍「现代体」的正文字体，合凡尔纳的年代（2026-12-10 用户选定）
  "old-standard": {
    family: "Old Standard TT",
    file: "OldStandard-Regular.ttf",
    license: "OFL-1.1（无保留字体名）",
    source: "https://github.com/google/fonts/tree/5026800714d07231937d92eb4cceabf06e05d74e/ofl/oldstandardtt",
  },
  "chakra-petch": {
    family: "Chakra Petch",
    file: "ChakraPetch-Regular.ttf",
    license: "OFL-1.1（无保留字体名）",
    source: "https://github.com/google/fonts/tree/5026800714d07231937d92eb4cceabf06e05d74e/ofl/chakrapetch",
  },
};

/**
 * 主题背景（ADR-068）：没有成片衬底的页面（剧情回廊、选角、章节结算、结局页）与剧情画布共用的分层背景。
 * 底纹沿用主题的背景纹理（theme.backdrop.texture）；这里给其余几层，渲染端按页面挑层（STAGE_LAYER_SETS）。
 * 坐标都在 1200 × 700 的舞台里。透明度直接写在图形上：压在文字下面，测试按预设配色核对正文对比度。
 */
export interface PackStage {
  /** 远景：底部对齐的一整幅剪影（xMidYMax slice 铺满）；有回廊全景位图时由位图代替 */
  far?: Glyph;
  /**
   * 主光源：舞台坐标里的位置与半径，strength 是光心的不透明度；
   * rays 是从光源向下散开的光柱（count 道，张角 spread 度，长 length，根部宽 width）；
   * disc 是光源本体（月亮、太阳）的半径，和光晕画在同一层，不同宽高比下不会错位。
   * 光晕、光柱、本体叠在一起最亮处不超过 strength。
   */
  light?: {
    x: number;
    y: number;
    r: number;
    paint: OrnamentPaint;
    strength: number;
    rays?: { count: number; spread: number; length: number; width: number };
    disc?: number;
  };
  /** 边饰带：沿上边平铺的一条（单元 w × h，原点在单元左上角），下边上下镜像 */
  edge?: Tile;
  /** 屏幕四角的大角花：以左上角为原点向右下展开，约 140 × 140；其余三角镜像 */
  corner?: Glyph;
}

/** 剧情画布上远景与光减淡到这个比例：节点卡片是主角 */
export const STAGE_CANVAS_DIM = 0.6;

/**
 * 各页面用哪几层（ADR-068）。底纹（主题纹理）各页都有；浮动是纹样包的氛围粒子（player.ambient）低速常驻。
 * - canvas：剧情画布，四边有工具条与进度条，不加边饰；编辑时不动
 * - gallery：剧情回廊，顶栏与底部结局收藏占着四边，不加边饰
 * - page：选角、身份、章节结算、结局页（结局背景纹在画面中间，远景在底部，两者不打架）
 */
export const STAGE_LAYER_SETS = {
  canvas: ["far", "light", "vignette"],
  gallery: ["far", "light", "vignette", "float"],
  page: ["far", "light", "vignette", "edge", "corner", "float"],
} as const satisfies Record<string, readonly ("far" | "light" | "vignette" | "edge" | "corner" | "float")[]>;
export type StageLayerSet = keyof typeof STAGE_LAYER_SETS;

export interface OrnamentPack {
  /** 播放器正文字体（A3b）：PLAYER_WEBFONTS 的 id；发布时按作品文字生成子集写进发布包，草稿试玩用系统字体栈 */
  playerFont?: string;
  id: string;
  /**
   * 图形版本（ADR-061 补充五）：改动已发布过的图形或套装时加一，发布包记录所用版本。
   * 未写时为 1。
   */
  version: number;
  /** 显示名，如「唐·宫阙」 */
  name: string;
  /** 追加的枚举值：主题选用了本包时，这些值在对应字段里合法 */
  adds: Partial<Record<OrnamentSlot, string[]>>;
  /** 画框角花：以画框外框左上角为原点、向右下（+x、+y）展开，标准画框 160 × 100 下的尺寸；其余三角镜像 */
  corner?: Glyph;
  /** 画框上沿中饰：以上沿中点为原点；名牌在下沿，所以只画上沿 */
  crest?: Glyph;
  /** 名牌（追加值）→ 基础外形 + 端饰；端饰以名牌左端中点为原点、向左展开，右端镜像 */
  plaques?: Record<string, { label: string; base: string; cap?: Glyph }>;
  /** 结局章（追加值）：以章心为原点、标准半径 18；中心仍画平台的播放三角（core 为内圈半径，缺省 11） */
  endings?: Record<string, Glyph & { label: string; core?: number }>;
  /** 当前标记（追加值）：以图标中心为原点，约 16 × 16 */
  markers?: Record<string, Glyph & { label: string }>;
  /** 背景纹理（追加值）：平铺单元（tile），或铺满 1200 × 700 舞台、底部对齐的一幅（scene），可两者兼有 */
  textures?: Record<string, { label: string; tile?: Tile; scene?: Glyph }>;
  /** 轨道纹：替换回纹，以轨道上一点为原点、沿水平方向；竖直段旋转 90° */
  trackMark?: Glyph;
  /** 播放器新内容角标（追加值，player.badge）：以角标中心为原点，约 12 × 12 */
  badges?: Record<string, Glyph & { label: string }>;
  /**
   * 播放器专用图形（ADR-061）。其余播放器图形复用长卷的同名部件：
   * 按钮端饰用名牌端饰（plaques[*].cap，按按钮高度缩放），面板角花与上沿中饰用 corner / crest（按面板尺寸缩放），
   * 结局章用 endings。
   */
  player?: PlayerGraphics;
  /**
   * 播放器版式套装（ADR-061）：选了本包的作品默认用这些版式，未列出的槽位用现状外观；
   * 作者在主题的 player 里逐页覆盖。
   */
  kit?: Partial<PlayerKit>;
  /** 主题背景的其余几层（ADR-068）；没有时这些页面照旧只有底色与纹理 */
  stage?: PackStage;
  /**
   * 播放器里名牌与角花的质感（ADR-072）：metal 把主色系的线画成金属渐变，加倒角高光与投影，名牌底板带上下明暗；
   * 缺省是平涂（现状）。只影响播放器，长卷照旧平涂。
   */
  finish?: "metal";
  /** 文化小注（显示在样式面板） */
  note: string;
  /** 资料来源（规格 §4.5：每套附可靠的文化资料来源） */
  sources: string[];
}

/** 定义纹样包：追加的枚举值由各部件表的键推出，避免两处不一致 */
export function definePack(pack: Omit<OrnamentPack, "adds" | "version"> & { version?: number }): OrnamentPack {
  const keys = (o?: Record<string, unknown>) => (o ? Object.keys(o) : []);
  const adds: OrnamentPack["adds"] = {};
  if (pack.plaques) adds.plaque = keys(pack.plaques);
  if (pack.endings) adds.ending = keys(pack.endings);
  if (pack.markers) adds.marker = keys(pack.markers);
  if (pack.textures) adds.texture = keys(pack.textures);
  if (pack.badges) adds.badge = keys(pack.badges);
  return { ...pack, version: pack.version ?? 1, adds };
}

/** 纹样包追加值的显示名（样式面板用）；不是追加值时返回 undefined */
export function ornamentLabel(pack: OrnamentPack | undefined, slot: OrnamentSlot, value: string): string | undefined {
  if (!pack) return undefined;
  const table = slot === "plaque" ? pack.plaques : slot === "ending" ? pack.endings : slot === "marker" ? pack.markers : slot === "texture" ? pack.textures : slot === "badge" ? pack.badges : undefined;
  return table?.[value]?.label;
}

const registry = new Map<string, OrnamentPack>();
/**
 * 冻结表（ADR-061 补充五）：玩家端从发布包读出的纹样包快照，键为「id@版本」。
 * getOrnament 能查到，listOrnaments 不列出（样式面板等创作端只看现行纹样包）。
 */
const frozen = new Map<string, OrnamentPack>();

/** 注册纹样包；id 重复时覆盖（便于开发期热更新） */
export function registerOrnament(pack: OrnamentPack): void {
  registry.set(pack.id, pack);
}

export function getOrnament(id: string | undefined): OrnamentPack | undefined {
  return id ? (registry.get(id) ?? frozen.get(id)) : undefined;
}

/** 冻结快照的键：发布时的纹样包 id 与版本 */
export const frozenOrnamentKey = (pack: { id: string; version: number }) => `${pack.id}@${pack.version}`;

/** 登记发布包里的纹样包快照（id 改为「id@版本」），返回这个键；同键重复登记时以最后一次为准 */
export function registerFrozenOrnament(pack: OrnamentPack): string {
  const key = frozenOrnamentKey(pack);
  frozen.set(key, { ...pack, id: key });
  return key;
}

export function listOrnaments(): OrnamentPack[] {
  return [...registry.values()];
}

/** 纹样包位图素材在对象存储里的 key：packs/<id>/<version>/<相对路径>（同一版本目录写入后不再覆盖） */
export function packAssetKey(pack: Pick<OrnamentPack, "id" | "version">, rel: string): string {
  return `packs/${pack.id}/${pack.version}/${rel}`;
}

/** 纹样包的全部位图素材相对路径（服务端同步、发布绑定用） */
export function packAssetFiles(pack: OrnamentPack): string[] {
  const pl = pack.player;
  if (!pl) return [];
  const { backdrop: b, plate: p, menuIcons: i, roundButton: r, progress: g, panelFrame: f, seal: e, portraitFrame: o, slider: k, chip: c, tab: t, controlIcons: n, chart: m } = pl;
  return [
    ...(b ? [b.landscape, b.portrait] : []),
    ...(p ? [p.normal, p.active, ...(p.primary ? [p.primary.file] : [])] : []),
    ...(i ? [i.gallery, i.codex, i.ending] : []),
    ...(r ? [r.normal, r.active, r.icons.settings, r.icons.quit] : []),
    ...(g ? [g.track, g.fill, g.milestone, g.milestoneLit] : []),
    ...(f ? [f.file] : []),
    ...(e ? [e.normal, e.lit] : []),
    ...(o ? [o.file] : []),
    ...(k ? [k.knob, k.knobActive] : []),
    ...(c ? [c.normal, c.active] : []),
    ...(t ? [t.normal, t.active] : []),
    ...(n ? [n.sound, n.soundOff, n.gallery, n.codex, n.close] : []),
    ...(m ? [m.zh, m.en] : []),
  ];
}
