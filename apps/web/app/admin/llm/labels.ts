/**
 * 管理端 · 渠道、模型、技能的显示名与价目格式(ADR-019 / ADR-082)。
 * 成本价目的单价是渠道币种的微元(百万分之一元 / 美元),售价价目的单价是千分之一点(ADR-085);这里只做显示和输入换算,校验以服务端为准。
 */
import { UNIT_LABEL, formatPoints, type Currency, type PriceTable, type PriceUnit } from "@actiwave/api";

export const MODALITY_LABEL: Record<string, string> = {
  chat: "文本",
  image: "图片",
  audio: "配音",
  video: "视频",
  embedding: "向量",
};

/** 模型页的分组顺序 */
export const MODALITY_ORDER = ["video", "image", "chat", "audio", "embedding"] as const;

export const SCOPE_LABEL: Record<string, string> = {
  creator: "创作者可选",
  internal: "仅限技能内部",
  offline: "下线",
};

export const CURRENCY_LABEL: Record<Currency, string> = { CNY: "人民币", USD: "美元" };
const CURRENCY_SIGN: Record<Currency, string> = { CNY: "¥", USD: "$" };

/** 渠道协议的说明(新增渠道时选) */
export const PROTOCOL_OPTIONS = [
  { value: "minimax", label: "minimax（MiniMax 开放平台：文本、视频、出图、配音）" },
  { value: "anthropic", label: "anthropic（Anthropic 兼容接口：文本）" },
  { value: "aicloud", label: "aicloud（京东云网关：文本、视频、出图）" },
  { value: "mock", label: "mock（测试）" },
] as const;
export type ProtocolValue = (typeof PROTOCOL_OPTIONS)[number]["value"];

/** 选协议时预填的接口地址(anthropic 填根地址,SDK 自带 /v1;京东云网关填根地址,适配器按模型拼路径) */
export const DEFAULT_BASE_URL: Record<ProtocolValue, string> = {
  minimax: "https://api.minimax.chat/v1",
  anthropic: "https://api.anthropic.com",
  aicloud: "https://aicloud-api.jdocloud.com",
  mock: "mock://local",
};

/** 价目里单位的短名(「¥0.50 / 秒」) */
const UNIT_SHORT: Record<PriceUnit, string> = {
  input_mtok: "百万 token",
  output_mtok: "百万 token",
  cache_read_mtok: "百万 token",
  cache_write_mtok: "百万 token",
  second: "秒",
  video_mtok: "百万视频 token",
  clip: "条",
  image: "张",
  kchar: "千字符",
  call: "次",
};

export const unitLabel = (unit: PriceUnit) => UNIT_LABEL[unit];

/** 微元 → 金额文字:整数不带小数,否则至少两位、最多六位 */
export function formatMicro(micro: number): string {
  const whole = Math.trunc(micro / 1_000_000);
  const frac = Math.abs(micro % 1_000_000);
  if (frac === 0) return String(whole);
  let digits = String(frac).padStart(6, "0").replace(/0+$/, "");
  if (digits.length < 2) digits = digits.padEnd(2, "0");
  return `${micro < 0 && whole === 0 ? "-" : ""}${whole}.${digits}`;
}

export const formatMoney = (micro: number, currency: Currency) => `${CURRENCY_SIGN[currency]}${formatMicro(micro)}`;

/** 输入框里的金额 → 微元;空串 → null;写错(负数、超过六位小数、不是数)→ NaN */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d+)(?:\.(\d{0,6}))?$/.exec(t);
  if (!m) return Number.NaN;
  return Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0") || "0");
}

/** 价目的摘要(列表里每个模型两三行):fmt 把单价变成文字,suffix 跟在数字后面(点数用「 点」) */
function priceLines(table: PriceTable, fmt: (v: number) => string, suffix = ""): string[] {
  const priceOf = (unit: PriceUnit) => table.find((e) => e.unit === unit)?.price;
  const lines: string[] = [];
  const inP = priceOf("input_mtok");
  const outP = priceOf("output_mtok");
  if (inP !== undefined && outP !== undefined) lines.push(`入 ${fmt(inP)} · 出 ${fmt(outP)}${suffix} / 百万 token`);
  else if (inP !== undefined) lines.push(`入 ${fmt(inP)}${suffix} / 百万 token`);
  const cacheR = priceOf("cache_read_mtok");
  const cacheW = priceOf("cache_write_mtok");
  if (cacheR !== undefined || cacheW !== undefined) {
    lines.push(
      [cacheR !== undefined ? `缓存读 ${fmt(cacheR)}${suffix}` : "", cacheW !== undefined ? `缓存写 ${fmt(cacheW)}${suffix}` : ""].filter(Boolean).join(" · "),
    );
  }
  for (const e of table) {
    if (e.unit.endsWith("_mtok") && e.unit !== "video_mtok") continue;
    const unit = UNIT_SHORT[e.unit];
    if (e.price !== undefined) lines.push(`${fmt(e.price)}${suffix} / ${unit}`);
    for (const [tier, v] of Object.entries(e.tiers ?? {})) lines.push(`${tier} ${fmt(v)}${suffix} / ${unit}`);
  }
  return lines;
}

/** 成本价的摘要(渠道币种) */
export const costLines = (table: PriceTable, currency: Currency) => priceLines(table, (v) => formatMoney(v, currency));

/** 售价的摘要(ADR-085,单价是千分之一点) */
export const saleLines = (table: PriceTable) => priceLines(table, (v) => formatPoints(v, false), " 点");

/** 千分之一点 → 输入框里的点数(最多三位小数) */
export function formatMilli(v: number): string {
  const whole = Math.trunc(v / 1000);
  const frac = Math.abs(v % 1000);
  if (frac === 0) return String(whole);
  return `${v < 0 && whole === 0 ? "-" : ""}${whole}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
}

/** 输入框里的点数 → 千分之一点;空串 → null;写错(负数、超过三位小数、不是数)→ NaN */
export function parseMilli(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d+)(?:\.(\d{0,3}))?$/.exec(t);
  if (!m) return Number.NaN;
  return Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0") || "0");
}

/** 千分比倍率 → 「1.00」 */
export const ratioText = (permille: number) => (permille / 1000).toFixed(2);
