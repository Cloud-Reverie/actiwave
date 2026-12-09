/**
 * 作品主题 schema（规格 §4.1）。主题是作品级的一份 JSON，所有剧情线共用；
 * 只含枚举、数值与颜色，不允许出现 CSS、SVG 或 HTML 片段。
 */
import { z } from "zod";
import { isHex } from "./color";
import { getOrnament, listOrnaments, type OrnamentSlot } from "./ornaments";

export const THEME_VERSION = 1;

export const THEME_SOURCES = ["preset", "ai", "custom"] as const;
export const THEME_MODES = ["light", "dark"] as const;
export const FRAMES = ["rounded", "chamfer", "hairline", "glow", "arch", "pointed", "oval", "stepped"] as const;
export const PLAQUES = ["capsule", "swallowtail", "seal", "terminal", "cartouche", "ribbon", "plank", "bar", "notched"] as const;
export const TRACKS = ["double", "glow", "ink", "dashed", "pixel"] as const;
export const ENDINGS = ["medallion", "seal", "hex", "lantern"] as const;
export const MARKERS = ["logo", "seal", "cursor", "dot"] as const;
export const TEXTURES = ["none", "ribbon", "mountains", "grid", "rain"] as const;
export const FONTS = ["sans", "serif", "mono", "display"] as const;

/**
 * 播放器槽位（ADR-061）：各页面的版式与基础件。每个槽位基础值的第一个是改版前的外观（现状），
 * 新版式是 runtime-react 里写好的组件，这里只登记取值。纹样包可为 button（名牌）与 badge（角标）追加取值。
 */
export const PLAYER_TITLES = ["panel", "menu", "poster", "framed"] as const;
export const PLAYER_SUBTITLES = ["box", "caption", "strip"] as const;
export const PLAYER_CHOICES = ["card", "row", "grid"] as const;
/** rounded 是现状的圆角按钮；其余复用长卷名牌的取值 */
export const PLAYER_BUTTONS = ["rounded", ...PLAQUES] as const;
export const PLAYER_PANELS = ["glass", "paper", "scroll", "frame"] as const;
export const PLAYER_BADGES = ["dot"] as const;
export const PLAYER_CODEX = ["sidebar", "book", "shelf", "hud"] as const;
/** 结局页：classic 现状；seal 结局章版式（结局章 + 说明 + 已达成数 + 从关键选择重来，A7） */
export const PLAYER_ENDING_LAYOUTS = ["classic", "seal"] as const;
/** 章节结算（ADR-064 E5）：classic 朴素版（面板随 player.panel）；scroll 卷轴版（唐·宫阙） */
export const PLAYER_RECAP_LAYOUTS = ["classic", "scroll"] as const;
/**
 * 游戏内控件（ADR-067）：自动播放、静音、回廊、图鉴、设置、结束这一组。buttons 现状（分开的圆角按钮）；
 * strip 连成一条，外形用主题的按钮名牌（player.button）。槽位只管这组控件长什么样，不含位置：
 * 位置现在由舞台统一摆放，以后做灵活排版时单独定。
 */
export const PLAYER_CONTROLS = ["buttons", "strip"] as const;
/** 先只有现状一个版式的页面，以后逐页增加 */
export const PLAYER_CLASSIC_ONLY = ["classic"] as const;

export const PLAYER_SLOT_BASE = {
  title: PLAYER_TITLES,
  subtitle: PLAYER_SUBTITLES,
  choices: PLAYER_CHOICES,
  button: PLAYER_BUTTONS,
  panel: PLAYER_PANELS,
  badge: PLAYER_BADGES,
  codex: PLAYER_CODEX,
  ending: PLAYER_ENDING_LAYOUTS,
  recap: PLAYER_RECAP_LAYOUTS,
  controls: PLAYER_CONTROLS,
  gallery: PLAYER_CLASSIC_ONLY,
  select: PLAYER_CLASSIC_ONLY,
  settings: PLAYER_CLASSIC_ONLY,
} as const satisfies Record<string, readonly string[]>;

export type PlayerSlot = keyof typeof PLAYER_SLOT_BASE;
export const PLAYER_SLOTS = Object.keys(PLAYER_SLOT_BASE) as PlayerSlot[];

/** 一整套播放器版式：每个槽位一个取值 */
export type PlayerKit = Record<PlayerSlot, string>;

/** 现状套装：每个槽位取基础值的第一个；没有主题、纹样包没声明套装时都用它 */
export const BASE_PLAYER_KIT: PlayerKit = Object.fromEntries(PLAYER_SLOTS.map((slot) => [slot, PLAYER_SLOT_BASE[slot][0]])) as PlayerKit;

/** 某槽位在所选纹样包下的合法取值：基础值 + 纹样包追加（button 取名牌追加值，badge 取角标追加值） */
export function playerSlotValues(slot: PlayerSlot, ornament?: string): string[] {
  const adds = getOrnament(ornament)?.adds;
  const extra = slot === "button" ? adds?.plaque : slot === "badge" ? adds?.badge : undefined;
  return [...PLAYER_SLOT_BASE[slot], ...(extra ?? [])];
}

/**
 * 已实现的版式（ADR-061 补充七）：合法取值是规划好的词汇，已实现的才参与解析、复制进自有主题和写进发布包。
 * 否则版式还没写好时发布的作品会冻结一个「将来的」取值，等组件上线外观就变了，违背「重新发布才更新」。
 * 每做好一个版式（A5～A7 起），就在这里登记；pack 表示纹样包追加的名牌（button）或角标（badge）整类可用。
 * 测试与播放器试衣间可用 markPlayerReady 临时登记，resetPlayerReady 复原。
 */
type ReadyEntry = { values: readonly string[]; pack?: boolean };
const PLAYER_READY_DEFAULT = {
  ...(Object.fromEntries(PLAYER_SLOTS.map((slot): [PlayerSlot, ReadyEntry] => [slot, { values: [BASE_PLAYER_KIT[slot]] }])) as Record<PlayerSlot, ReadyEntry>),
  // A5（2026-11-27）：字幕、选项、形状按钮
  subtitle: { values: ["box", "caption", "strip"] },
  choices: { values: ["card", "row", "grid"] },
  button: { values: PLAYER_BUTTONS, pack: true },
  // A6：主菜单与新内容角标
  title: { values: ["panel", "menu", "poster", "framed"] },
  badge: { values: PLAYER_BADGES, pack: true },
  // A7：结局页
  ending: { values: PLAYER_ENDING_LAYOUTS },
  // B1：面板底板（设置、退出确认、回廊卡片、选角卡、经典标题面板）
  panel: { values: PLAYER_PANELS },
  // C2a（ADR-063）：图鉴页；shelf、hud 随对应纹样包再做
  codex: { values: ["sidebar", "book"] },
  // E5（ADR-064）：章节结算
  recap: { values: PLAYER_RECAP_LAYOUTS },
  // ADR-067：游戏内控件
  controls: { values: PLAYER_CONTROLS },
} satisfies Record<PlayerSlot, ReadyEntry>;

const ready = new Map<PlayerSlot, { values: Set<string>; pack: boolean }>();
/** 复原就绪表；baseOnly 时只留现状取值（测试闸门本身用，不随版式陆续上线而变） */
export function resetPlayerReady(baseOnly = false): void {
  ready.clear();
  for (const slot of PLAYER_SLOTS) {
    const entry: ReadyEntry = baseOnly ? { values: [BASE_PLAYER_KIT[slot]] } : PLAYER_READY_DEFAULT[slot];
    ready.set(slot, { values: new Set(entry.values), pack: entry.pack ?? false });
  }
}
resetPlayerReady();

/** 临时登记已实现的版式（测试、试衣间预览开发中的版式）；"pack" 表示纹样包追加值整类可用 */
export function markPlayerReady(slot: PlayerSlot, values: readonly (string | "pack")[]): void {
  const entry = ready.get(slot)!;
  for (const v of values) {
    if (v === "pack") entry.pack = true;
    else entry.values.add(v);
  }
}

/** 某槽位在所选纹样包下已实现、可以选用的取值（合法取值的子集） */
export function readyPlayerValues(slot: PlayerSlot, ornament?: string): string[] {
  const entry = ready.get(slot)!;
  const base = new Set<string>(PLAYER_SLOT_BASE[slot]);
  return playerSlotValues(slot, ornament).filter((v) => entry.values.has(v) || (entry.pack && !base.has(v)));
}

/** 自有主题 id：字母、数字、下划线、连字符，≤ 40 */
const THEME_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "颜色须为 #rrggbb");

/** 6 个语义色：舞台底、文字、主色（路线 / 当前）、出口、闲置、强调（条件闸、结局章点缀） */
export const PaletteSchema = z.object({
  bg: Hex,
  ink: Hex,
  primary: Hex,
  exit: Hex,
  idle: Hex,
  accent: Hex,
});
export type Palette = z.infer<typeof PaletteSchema>;

/**
 * 主题有两种状态（ADR-061 补充六）：
 * - 引用：source = "preset"，只记预设 id，没改过；跟随预设与纹样包的更新（玩家端仍要重新发布才变）。
 * - 自有：source = "custom" | "ai"，作品自己的一份完整副本，有自己的 id；
 *   从预设第一次修改、采用 AI 方案、套用「我的预设」时生成（ownTheme），之后怎么改都只动这一份。
 */
export interface ThemeSpec {
  version: 1;
  /** 自有主题的 id（作品内这份副本的标识）；引用状态没有 */
  id?: string;
  name: string;
  source: (typeof THEME_SOURCES)[number];
  /** source = "preset" 时记录预设 id */
  preset?: string;
  /** 自有主题从哪套预设复制而来（显示「基于 水墨」、恢复为原预设用） */
  basedOn?: string;
  mode: (typeof THEME_MODES)[number];
  palette: Palette;
  /** 以下形状字段：基础枚举，或所选纹样包追加的值 */
  frame: string;
  plaque: string;
  track: { style: (typeof TRACKS)[number]; meander: boolean };
  ending: string;
  marker: string;
  backdrop: {
    /** 封面不透明度 0–1 */
    cover: number;
    /** 封面模糊半径 px，0–40 */
    blur: number;
    /** 洗色强度 0–1（浅色主题洗白、深色主题压暗） */
    wash: number;
    texture: string;
  };
  font: (typeof FONTS)[number];
  ornament?: string;
  /**
   * 播放器版式（ADR-061）。自有主题复制时写入完整套装，之后由作者改；引用状态没有这个字段，
   * 版式来自预设与纹样包。缺的槽位（如以后新增的槽位）由 resolvePlayerSkin 按纹样包套装、现状补齐。
   */
  player?: Partial<PlayerKit>;
  note?: string;
}

/** 严格 schema：接口入参与发布包校验用；读旧数据或 AI 输出请用 normalizeTheme */
export const ThemeSpecSchema: z.ZodType<ThemeSpec> = z.object({
  version: z.literal(THEME_VERSION),
  id: z.string().regex(THEME_ID_RE).optional(),
  name: z.string().min(1).max(40),
  source: z.enum(THEME_SOURCES),
  preset: z.string().max(40).optional(),
  basedOn: z.string().max(40).optional(),
  mode: z.enum(THEME_MODES),
  palette: PaletteSchema,
  frame: z.string().max(40),
  plaque: z.string().max(40),
  track: z.object({ style: z.enum(TRACKS), meander: z.boolean() }),
  ending: z.string().max(40),
  marker: z.string().max(40),
  backdrop: z.object({
    cover: z.number().min(0).max(1),
    blur: z.number().min(0).max(40),
    wash: z.number().min(0).max(1),
    texture: z.string().max(40),
  }),
  font: z.enum(FONTS),
  ornament: z.string().max(40).optional(),
  player: z.object(Object.fromEntries(PLAYER_SLOTS.map((slot) => [slot, z.string().max(40).optional()]))).strict().optional(),
  note: z.string().max(200).optional(),
}).superRefine((theme, ctx) => {
  for (const [slot, base] of SLOT_BASE) {
    const value = slotValue(theme, slot);
    if (!allowed(slot, base, theme.ornament).includes(value))
      ctx.addIssue({ code: "custom", path: [slot], message: `未知的 ${slot}: ${value}` });
  }
  for (const slot of PLAYER_SLOTS) {
    const value = theme.player?.[slot];
    if (value !== undefined && !playerSlotValues(slot, theme.ornament).includes(value))
      ctx.addIssue({ code: "custom", path: ["player", slot], message: `未知的 player.${slot}: ${value}` });
  }
});

/** 默认主题：凌波（规格 §4.4；与网站同源的浅色主题） */
export const DEFAULT_THEME: ThemeSpec = {
  version: THEME_VERSION,
  name: "凌波",
  source: "preset",
  preset: "lingbo",
  mode: "light",
  palette: {
    bg: "#eef3fa",
    ink: "#182337",
    primary: "#1765dc",
    exit: "#4f8fe8",
    idle: "#a7b8cd",
    accent: "#7453d4",
  },
  frame: "rounded",
  plaque: "capsule",
  track: { style: "double", meander: true },
  ending: "medallion",
  marker: "logo",
  backdrop: { cover: 0.5, blur: 16, wash: 0.72, texture: "ribbon" },
  font: "sans",
};

/** 主题顶层的形状字段（badge 是播放器槽位，不在这里） */
type ShapeSlot = Exclude<OrnamentSlot, "badge">;

const SLOT_BASE: [ShapeSlot, readonly string[]][] = [
  ["frame", FRAMES],
  ["plaque", PLAQUES],
  ["ending", ENDINGS],
  ["marker", MARKERS],
  ["texture", TEXTURES],
];

function slotValue(theme: ThemeSpec, slot: ShapeSlot): string {
  return slot === "texture" ? theme.backdrop.texture : theme[slot];
}

function allowed(slot: OrnamentSlot, base: readonly string[], ornament?: string): string[] {
  return [...base, ...(getOrnament(ornament)?.adds[slot] ?? [])];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function pick<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  // 去掉尖括号，防止被当作 HTML 片段
  const t = value.replace(/[<>]/g, "").trim().slice(0, max);
  return t || undefined;
}

/**
 * 归一化：任何输入都得到合法主题，不抛错。
 * 未知字段丢弃；非法枚举、越界数值回落默认（凌波）；纹样包不存在时去掉，并收回它追加的取值。
 * 用于读取数据库与发布包里的旧主题、AI 输出与前端提交。
 */
export function normalizeTheme(input: unknown, base: ThemeSpec = DEFAULT_THEME): ThemeSpec {
  if (!isObject(input)) return JSON.parse(JSON.stringify(base)) as ThemeSpec;
  const palette = isObject(input.palette) ? input.palette : {};
  const track = isObject(input.track) ? input.track : {};
  const backdrop = isObject(input.backdrop) ? input.backdrop : {};
  const ornament = typeof input.ornament === "string" && getOrnament(input.ornament) ? input.ornament : undefined;
  const slot = (name: ShapeSlot, value: unknown, fallback: string) =>
    pick(value, allowed(name, SLOT_BASE.find(([s]) => s === name)![1], ornament), fallback);

  const theme: ThemeSpec = {
    version: THEME_VERSION,
    ...(typeof input.id === "string" && THEME_ID_RE.test(input.id) ? { id: input.id } : {}),
    name: text(input.name, 40) ?? base.name,
    source: pick(input.source, THEME_SOURCES, "custom"),
    mode: pick(input.mode, THEME_MODES, base.mode),
    palette: {
      bg: isHex(palette.bg) ? lower(palette.bg) : base.palette.bg,
      ink: isHex(palette.ink) ? lower(palette.ink) : base.palette.ink,
      primary: isHex(palette.primary) ? lower(palette.primary) : base.palette.primary,
      exit: isHex(palette.exit) ? lower(palette.exit) : base.palette.exit,
      idle: isHex(palette.idle) ? lower(palette.idle) : base.palette.idle,
      accent: isHex(palette.accent) ? lower(palette.accent) : base.palette.accent,
    },
    frame: slot("frame", input.frame, base.frame),
    plaque: slot("plaque", input.plaque, base.plaque),
    track: {
      style: pick(track.style, TRACKS, base.track.style),
      meander: typeof track.meander === "boolean" ? track.meander : base.track.meander,
    },
    ending: slot("ending", input.ending, base.ending),
    marker: slot("marker", input.marker, base.marker),
    backdrop: {
      cover: num(backdrop.cover, 0, 1, base.backdrop.cover),
      blur: num(backdrop.blur, 0, 40, base.backdrop.blur),
      wash: num(backdrop.wash, 0, 1, base.backdrop.wash),
      texture: slot("texture", backdrop.texture, base.backdrop.texture),
    },
    font: pick(input.font, FONTS, base.font),
  };
  const preset = text(input.preset, 40);
  if (theme.source === "preset" && preset) theme.preset = preset;
  const basedOn = text(input.basedOn, 40);
  if (theme.source !== "preset" && basedOn) theme.basedOn = basedOn;
  if (ornament) theme.ornament = ornament;
  const player = normalizePlayer(input.player, ornament);
  if (player) theme.player = player;
  const note = text(input.note, 200);
  if (note) theme.note = note;
  return theme;
}

/** 播放器覆盖项：只保留已知槽位的合法取值；一项都不剩时返回 undefined（不写这个字段） */
function normalizePlayer(input: unknown, ornament: string | undefined): Partial<PlayerKit> | undefined {
  if (!isObject(input)) return undefined;
  const out: Partial<PlayerKit> = {};
  for (const slot of PLAYER_SLOTS) {
    const value = input[slot];
    if (typeof value === "string" && playerSlotValues(slot, ornament).includes(value)) out[slot] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const lower = (hex: string) => (hex.startsWith("#") ? hex : `#${hex}`).toLowerCase();

/**
 * 纹样包 id 校验(写入路径用):normalizeTheme 对未知 ornament 静默丢弃,作者写错 id 时毫无提示。
 * 返回 null 表示无问题(未填或已注册),否则返回带可用 id 列表的错误文案。
 */
export function ornamentIssue(input: unknown): string | null {
  if (!isObject(input)) return null;
  const id = input.ornament;
  if (id === undefined || id === null || id === "") return null;
  if (typeof id === "string" && getOrnament(id)) return null;
  const ids = listOrnaments().map((o) => o.id);
  return `未知的纹样包 "${String(id)}"${ids.length ? `,可用:${ids.join("、")}` : ",当前没有可用的纹样包"}`;
}
