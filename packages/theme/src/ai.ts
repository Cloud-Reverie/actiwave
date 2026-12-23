/**
 * AI 生成主题（ADR-053 T7）。模型输出「部分主题」候选，服务端归一、推导、修正后返回。
 * - 输出 schema 只用宽松类型（字符串、数字、枚举），范围与颜色格式交给 normalizeTheme 兜底：
 *   结构化输出不支持数值范围约束，非结构化渠道也可能越界，校验失败比修正更伤体验。
 * - 候选数量不在 schema 里限定（结构化输出的数组只支持 0/1 下限），取前 3 套。
 */
import { z } from "zod";
import { mix } from "./color";
import { resolveTheme, type Correction } from "./derive";
import { ENDINGS, FONTS, FRAMES, MARKERS, PLAQUES, TEXTURES, THEME_MODES, TRACKS, normalizeTheme, readyPlayerValues, type PlayerSlot, type ThemeSpec } from "./schema";
import { listOrnaments, type OrnamentPack } from "./ornaments";
import { CULTURE_PRESETS } from "./packs";

export const AI_THEME_CANDIDATES = 3;

/**
 * 三套候选各自的方向:每个方向单独调一次模型、只写一套(并行),
 * 推理型模型(MiniMax-M3 等)的思考也计入输出上限,一次写三套会被截断(P-93)。
 * 三次调用互相看不到对方写了什么,方向要写到各自能做出不一样的东西:只写「稳重」「大胆」时,
 * 实测三套都是同一个底色配同一个主色,名字都一样(2026-12-23)。
 */
export const AI_THEME_DIRECTIONS = [
  "正统方案:贴合题材与时代气质,稳重耐看;明暗(mode)取题材最自然的那一种",
  "取色方案:底色和主色直接从封面基线色板取,没有封面时从画风描述里取;名字用画面里具体的意象",
  "反差方案:明暗(mode)与题材的第一印象相反——夜色、悬疑这类偏暗的题材做浅色主题(light),明亮温暖的题材做深色主题(dark);主色选与题材主色调成对比的颜色,仍要可读、不刺眼;名字要带出这份反差",
] as const;

/** 方向的短名(三套候选撞名时用来区分) */
export const AI_THEME_DIRECTION_LABELS = ["正统", "取色", "反差"] as const;

/**
 * AI 可以一并挑的播放器版式（ADR-061，A11）：只开放有多个已实现取值、且与气质相关的槽位。
 * 取值清单在提示词里按就绪闸门实时列出（themeCatalogText），schema 只收字符串，非法或未实现的丢弃。
 */
export const AI_PLAYER_SLOTS = ["title", "subtitle", "choices", "button", "panel", "ending", "controls"] as const satisfies readonly PlayerSlot[];

/**
 * 各版式取值长什么样、适合什么（ADR-067）：只给取值名时模型只能猜，写进提示词才选得准。
 * 新增取值时在这里补一句；没写说明的取值仍会列出，只是没有注解（ai.test 要求基础取值都写了）。
 */
export const AI_PLAYER_VALUE_NOTES: Record<(typeof AI_PLAYER_SLOTS)[number], { label: string; values: Record<string, string> }> = {
  title: {
    label: "主菜单",
    values: {
      panel: "居中的小面板，朴素通用",
      menu: "左栏大标题加入口列表，封面铺满，适合群像与长篇",
      poster: "整幅封面像海报，按钮贴底，适合封面抢眼的作品",
      framed: "左栏大标题，入口是带框的铭牌、图标嵌在小方框里，适合华丽、复古、装饰感强的作品",
    },
  },
  subtitle: {
    label: "字幕",
    values: {
      box: "带底的对话框，最稳妥",
      caption: "无框大字加描边，像电影字幕，适合画面感强的作品",
      strip: "贴底的通栏字幕条，适合机械、纪实、冷峻的气质",
    },
  },
  choices: {
    label: "选项",
    values: {
      card: "居中竖排的卡片",
      row: "横排在画面下方，提问像字幕，适合两三个短选项",
      grid: "2×2 排布，提问在上方，适合选项多或像操作面板的题材",
    },
  },
  button: {
    label: "按钮形状",
    values: {
      rounded: "圆角按钮，通用",
      capsule: "胶囊",
      swallowtail: "燕尾旗，古风、宫廷",
      seal: "方印，文人、水墨",
      terminal: "等宽终端标签，科幻",
      cartouche: "两端圆弧的长牌，古文明",
      ribbon: "飘带，中世纪、航海、童话",
      plank: "方正的板牌，工业、写实",
      bar: "只有一条底线的极简条",
      notched: "四角内凹的双线铭框，维多利亚、复古冒险、蒸汽时代",
    },
  },
  panel: {
    label: "面板底板",
    values: {
      glass: "毛玻璃，现代通用",
      paper: "纸笺，浅纸深字，文艺、古典",
      scroll: "两端带轴的卷轴，东方古风、海图",
      frame: "带角花的画框，沿用主题面板色，机械、宫廷、哥特",
    },
  },
  ending: {
    label: "结局页",
    values: {
      classic: "只有标题与按钮",
      seal: "主题结局章、背景纹与结局收藏，选了纹样包时更出彩",
    },
  },
  controls: {
    label: "游戏内控件",
    values: {
      buttons: "各自带底的一排小按钮，通用",
      strip: "连成一条的仪表条，底板随按钮形状，适合机械、航行、科幻",
    },
  },
};

export const AiThemeCandidateSchema = z.object({
  name: z.string().describe("主题名，2~6 个汉字"),
  reason: z.string().describe("为什么适合这部作品，一句话，不超过 60 字"),
  keywords: z.array(z.string()).describe("2~4 个风格关键词"),
  mode: z.enum(THEME_MODES),
  palette: z.object({
    bg: z.string().describe("舞台底色 #rrggbb"),
    ink: z.string().describe("文字色 #rrggbb，与底色对比度足够"),
    primary: z.string().describe("主色（路线、当前位置） #rrggbb"),
    // exit/idle 是从属色:模型漏给时由主色推导(见 fillSecondaryColors),不让整次生成失败(P-91)
    exit: z.string().optional().describe("出口色 #rrggbb(通往其他剧情线的出口)"),
    idle: z.string().optional().describe("闲置色 #rrggbb(未走过的路线与空位)"),
    accent: z.string().describe("强调色（条件闸、结局点缀） #rrggbb"),
  }),
  frame: z.string().describe(`画框形状：${FRAMES.join(" / ")}`),
  plaque: z.string().describe(`名牌形状：${PLAQUES.join(" / ")}`),
  track: z.object({ style: z.enum(TRACKS), meander: z.boolean() }),
  ending: z.string().describe(`结局章形状：${ENDINGS.join(" / ")}`),
  marker: z.string().describe(`当前位置标记：${MARKERS.join(" / ")}`),
  texture: z.string().describe(`舞台纹理：${TEXTURES.join(" / ")}`),
  font: z.enum(FONTS),
  ornament: z.string().optional().describe("纹样包 id；不用时省略"),
  player: z
    .object({
      title: z.string().optional().describe("主菜单版式"),
      subtitle: z.string().optional().describe("字幕版式"),
      choices: z.string().optional().describe("选项版式"),
      button: z.string().optional().describe("按钮形状"),
      panel: z.string().optional().describe("面板底板（设置、弹窗、卡片）"),
      ending: z.string().optional().describe("结局页版式"),
      controls: z.string().optional().describe("游戏内控件版式"),
    })
    .optional()
    .describe("播放器版式，可选；只从清单里选，不确定就省略（按纹样包默认）"),
});
export type AiThemeCandidate = z.infer<typeof AiThemeCandidateSchema>;

export const AiThemeOutputSchema = z.object({
  candidates: z.array(AiThemeCandidateSchema).describe("主题候选,套数按提示要求"),
});
export type AiThemeOutput = z.infer<typeof AiThemeOutputSchema>;

export interface AiThemeSuggestion {
  theme: ThemeSpec;
  reason: string;
  keywords: string[];
  /** 推导时的自动修正（对比度、避让错误红），面板提示用 */
  corrections: Correction[];
  /** 归一时被丢弃或回落默认的字段（模型给了非法取值） */
  dropped: string[];
}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[<>]/g, "").trim().slice(0, max) : "");

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * 补齐从属色：exit 取主色提亮，idle 取文字色向底色靠拢。
 * 只在模型漏给且主色可用时推导；否则原样交给 normalizeTheme 回落默认。
 */
export function fillSecondaryColors(palette: AiThemeCandidate["palette"]): { palette: Record<string, string | undefined>; derived: string[] } {
  const p: Record<string, string | undefined> = { ...(palette ?? {}) };
  const derived: string[] = [];
  const ok = (v: unknown): v is string => typeof v === "string" && HEX.test(v);
  if (!ok(p.exit) && ok(p.primary)) {
    p.exit = mix(p.primary, "#ffffff", 0.25);
    derived.push("palette.exit");
  }
  if (!ok(p.idle) && ok(p.ink) && ok(p.bg)) {
    p.idle = mix(p.ink, p.bg, 0.6);
    derived.push("palette.idle");
  }
  return { palette: p, derived };
}

/** 一条候选 → 合法主题 + 检查结果。backdrop 沿用凌波默认，只换纹理（封面强度由作者在微调里改） */
export function suggestionFromCandidate(c: AiThemeCandidate): AiThemeSuggestion {
  const { palette } = fillSecondaryColors(c.palette);
  const raw = {
    name: c.name,
    source: "ai",
    mode: c.mode,
    palette,
    frame: c.frame,
    plaque: c.plaque,
    track: c.track,
    ending: c.ending,
    marker: c.marker,
    backdrop: { texture: c.texture },
    font: c.font,
    ornament: c.ornament,
  };
  const theme = normalizeTheme(raw);
  // 播放器版式：只收所选纹样包下已实现的取值（合法但还没实现的也丢，免得发布时回落成别的外观）
  const givenPlayer = c.player && typeof c.player === "object" ? c.player : {};
  const player: Partial<Record<PlayerSlot, string>> = {};
  const droppedPlayer: string[] = [];
  for (const slot of AI_PLAYER_SLOTS) {
    const v = givenPlayer[slot];
    if (typeof v !== "string" || !v) continue;
    if (readyPlayerValues(slot, theme.ornament).includes(v)) player[slot] = v;
    else droppedPlayer.push(`player.${slot}`);
  }
  if (Object.keys(player).length) theme.player = player;
  const dropped: string[] = [];
  const check = (field: string, given: unknown, got: unknown) => {
    if (given !== undefined && String(given).toLowerCase() !== String(got).toLowerCase()) dropped.push(field);
  };
  for (const k of ["bg", "ink", "primary", "exit", "idle", "accent"] as const) check(`palette.${k}`, palette[k], theme.palette[k]);
  check("frame", c.frame, theme.frame);
  check("plaque", c.plaque, theme.plaque);
  check("ending", c.ending, theme.ending);
  check("marker", c.marker, theme.marker);
  check("texture", c.texture, theme.backdrop.texture);
  check("ornament", c.ornament || undefined, theme.ornament);
  dropped.push(...droppedPlayer);
  return {
    theme,
    reason: clean(c.reason, 80),
    keywords: (Array.isArray(c.keywords) ? c.keywords : []).map((k) => clean(k, 12)).filter(Boolean).slice(0, 4),
    corrections: resolveTheme(theme).corrections,
    dropped,
  };
}

/** 模型输出 → 至多 3 套建议；同名候选去重 */
export function suggestionsFromOutput(output: AiThemeOutput): AiThemeSuggestion[] {
  const seen = new Set<string>();
  const out: AiThemeSuggestion[] = [];
  for (const c of output.candidates ?? []) {
    const s = suggestionFromCandidate(c);
    if (seen.has(s.theme.name)) continue;
    seen.add(s.theme.name);
    out.push(s);
    if (out.length === AI_THEME_CANDIDATES) break;
  }
  return out;
}

const addsText = (adds: Record<string, string[] | undefined>) => {
  const parts = Object.entries(adds).filter(([, v]) => v?.length).map(([k, v]) => `${k}+${v!.join("/")}`);
  return parts.length ? `，追加 ${parts.join("，")}` : "";
};

/** 一个槽位的取值清单，带一句说明：`menu（左栏大标题…）` */
const slotText = (slot: (typeof AI_PLAYER_SLOTS)[number]) => {
  const { label, values } = AI_PLAYER_VALUE_NOTES[slot];
  const list = readyPlayerValues(slot).map((v) => (values[v] ? `${v}（${values[v]}）` : v));
  return `  ${slot} ${label}：${list.join(" / ")}`;
};

/** 一套纹样包：名字、适合的题材、追加的形状、省略 player 时的默认版式 */
const packText = (o: OrnamentPack) => {
  const summary = CULTURE_PRESETS.find((c) => c.pack.id === o.id)?.summary;
  const fits = summary?.match(/适合[^。]*/)?.[0];
  const kit = Object.entries(o.kit ?? {}).filter(([slot]) => (AI_PLAYER_SLOTS as readonly string[]).includes(slot));
  return `  ${o.id}（${o.name}${fits ? `，${fits}` : ""}${addsText(o.adds)}${kit.length ? `；默认版式 ${kit.map(([k, v]) => `${k}=${v}`).join(" ")}` : ""}）`;
};

/** 提示词用：可选的形状、纹理与纹样包清单，版式取值与纹样包各带一句说明（ADR-067） */
export function themeCatalogText(): string {
  const ornaments = listOrnaments();
  return [
    `画框 frame：${FRAMES.join(" / ")}`,
    `名牌 plaque：${PLAQUES.join(" / ")}`,
    `轨道 track.style：${TRACKS.join(" / ")}；track.meander 为是否蜿蜒`,
    `结局章 ending：${ENDINGS.join(" / ")}`,
    `当前标记 marker：${MARKERS.join(" / ")}`,
    `纹理 texture：${TEXTURES.join(" / ")}`,
    `字体 font：${FONTS.join(" / ")}`,
    ornaments.length
      ? `纹样包 ornament（可选；题材对得上才选，选了即可用它追加的形状，省略 player 时用它的默认版式）：\n${ornaments.map(packText).join("\n")}`
      : "纹样包 ornament：暂无，省略该字段",
    `播放器版式 player（可选，不确定就省略；几项要像一套，比如仪表条配板牌按钮与画框面板）：\n${AI_PLAYER_SLOTS.map(slotText).join("\n")}\n  button 还可以用所选纹样包追加的名牌`,
  ].join("\n");
}
