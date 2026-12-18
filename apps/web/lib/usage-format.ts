/**
 * 用量与对账(ADR-084)和点数(ADR-085)的显示格式:金额、点数、折扣、状态、发起方、技能类别。后台和创作端共用。
 * 成本(平台付给渠道的)按人民币显示;创作者花的一律是点数(1 点 = 0.01 美元)。
 */
import type { CallOrigin, CategoryMilli, UsageState } from "@actiwave/api";

/** 毫元 → 「¥1.23」;不足一分的显示到厘(文本调用常见) */
export function yuan(milli: number | null | undefined): string {
  if (milli == null) return "—";
  const digits = milli !== 0 && Math.abs(milli) < 10 ? 3 : 2;
  return `¥${(milli / 1000).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** 微元 + 币种 → 「¥765.86」「$1.20」 */
export function money(micro: number | null | undefined, currency: string): string {
  if (micro == null) return "—";
  const sign = currency === "USD" ? "$" : "¥";
  const v = micro / 1e6;
  const digits = micro !== 0 && Math.abs(micro) < 10_000 ? 4 : 2;
  return `${v < 0 ? "-" : ""}${sign}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/**
 * 千分之一点 → 「12.3 点」:保留一位小数,整百以上去掉小数;不足 0.1 点的显示「不到 0.1 点」。
 * unit=false 只要数字。和服务端 formatPoints 同一规则。
 */
export function points(mpt: number | null | undefined, unit = true): string {
  if (mpt == null) return "—";
  const suffix = unit ? " 点" : "";
  if (mpt > 0 && mpt < 100) return `不到 0.1${suffix}`;
  if (mpt < 0 && mpt > -100) return `-0.1${suffix}`;
  const v = Math.round(mpt / 100) / 10;
  return `${v.toLocaleString("en-US", { minimumFractionDigits: v % 1 === 0 && Math.abs(v) >= 100 ? 0 : 1, maximumFractionDigits: 1 })}${suffix}`;
}

/** 输入框里的点数(「715」「0.5」)→ 千分之一点;不合法返回 null */
export function parsePoints(text: string): number | null {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  return Math.round(Number(t) * 1000);
}

/** 千分之一点 → 输入框里的文字(去掉多余的 0) */
export const pointsInput = (mpt: number) => String(mpt / 1000);

/** 折扣千分比 → 「×0.80」 */
export const discount = (permille: number) => `×${(permille / 1000).toFixed(2)}`;

/** 输入框里的折扣(「0.8」)→ 千分比(0 到 1);不合法返回 null */
export function parseDiscount(text: string): number | null {
  const t = text.trim().replace(/^×/, "");
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 1000);
  return v >= 0 && v <= 1000 ? v : null;
}

export const count = (n: number) => n.toLocaleString("en-US");

export const percent = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "0.0%");

/** 后台看的状态 */
export const STATE_LABEL: Record<UsageState, string> = {
  running: "生成中",
  retrieving: "取回中",
  settled: "已结算",
  released: "未扣费",
  needs_reconciliation: "待核对",
  undelivered: "未交付",
};

/** 创作者看的状态 */
export const CREATOR_STATE_LABEL: Record<UsageState, string> = {
  running: "预占中",
  retrieving: "取回中",
  settled: "已扣",
  released: "未扣",
  needs_reconciliation: "待核对",
  undelivered: "已退回",
};

/** 状态圆点的颜色(.ai-status 的修饰类) */
export const STATE_TONE: Record<UsageState, string> = {
  running: "run",
  retrieving: "warn",
  settled: "ok",
  released: "off",
  needs_reconciliation: "bad",
  undelivered: "bad",
};

/** 创作者看的颜色:退还的不算出错,用灰色 */
export const CREATOR_STATE_TONE: Record<UsageState, string> = { ...STATE_TONE, undelivered: "off" };

export const ORIGIN_LABEL: Record<CallOrigin, string> = {
  manual: "手动",
  batch: "批量",
  assistant: "小秘书",
  platform: "平台",
};

/** 报表的技能类别:顺序即堆叠顺序(自下而上) */
export const CATEGORY_ORDER = ["video", "image", "voice", "text", "assistant"] as const satisfies readonly (keyof CategoryMilli)[];
export const CATEGORY_LABEL: Record<keyof CategoryMilli, string> = {
  video: "视频",
  image: "图片",
  voice: "配音",
  text: "文本",
  assistant: "小秘书",
};

/** 「12-18 15:42」;今天的只显示时刻 */
export function stamp(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (sameDay) return time;
  const date = d.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" }).replace(/\//g, "-");
  return `${date} ${time}`;
}

/** 等了多久:「4 小时 40 分」「19 天」 */
export function waited(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `${Math.max(1, min)} 分钟`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} 小时 ${min % 60} 分`;
  return `${Math.floor(hours / 24)} 天`;
}

/** UTC 日期 「2026-12-18」(报表和明细按 UTC 分日) */
export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => utcDay(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000));
