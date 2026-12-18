/**
 * 用量与对账(ADR-084)的显示格式:金额、状态、发起方、技能类别。后台和创作端共用。
 * 第三期金额一律按人民币显示;第四期换成点数。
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
