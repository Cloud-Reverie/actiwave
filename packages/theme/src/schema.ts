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
export const PLAQUES = ["capsule", "swallowtail", "seal", "terminal", "cartouche", "ribbon", "plank", "bar"] as const;
export const TRACKS = ["double", "glow", "ink", "dashed", "pixel"] as const;
export const ENDINGS = ["medallion", "seal", "hex", "lantern"] as const;
export const MARKERS = ["logo", "seal", "cursor", "dot"] as const;
export const TEXTURES = ["none", "ribbon", "mountains", "grid", "rain"] as const;
export const FONTS = ["sans", "serif", "mono", "display"] as const;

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

export interface ThemeSpec {
  version: 1;
  name: string;
  source: (typeof THEME_SOURCES)[number];
  /** source = "preset" 时记录预设 id */
  preset?: string;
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
  note?: string;
}

/** 严格 schema：接口入参与发布包校验用；读旧数据或 AI 输出请用 normalizeTheme */
export const ThemeSpecSchema: z.ZodType<ThemeSpec> = z.object({
  version: z.literal(THEME_VERSION),
  name: z.string().min(1).max(40),
  source: z.enum(THEME_SOURCES),
  preset: z.string().max(40).optional(),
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
  note: z.string().max(200).optional(),
}).superRefine((theme, ctx) => {
  for (const [slot, base] of SLOT_BASE) {
    const value = slotValue(theme, slot);
    if (!allowed(slot, base, theme.ornament).includes(value))
      ctx.addIssue({ code: "custom", path: [slot], message: `未知的 ${slot}: ${value}` });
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

const SLOT_BASE: [OrnamentSlot, readonly string[]][] = [
  ["frame", FRAMES],
  ["plaque", PLAQUES],
  ["ending", ENDINGS],
  ["marker", MARKERS],
  ["texture", TEXTURES],
];

function slotValue(theme: ThemeSpec, slot: OrnamentSlot): string {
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
  const slot = (name: OrnamentSlot, value: unknown, fallback: string) =>
    pick(value, allowed(name, SLOT_BASE.find(([s]) => s === name)![1], ornament), fallback);

  const theme: ThemeSpec = {
    version: THEME_VERSION,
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
  if (ornament) theme.ornament = ornament;
  const note = text(input.note, 200);
  if (note) theme.note = note;
  return theme;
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
