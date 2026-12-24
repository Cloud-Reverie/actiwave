/**
 * 「走一遍」和「从这一章试玩」怎么写(ADR-097 第三期):还差多少、这一章能把变量改成几种、走到这里数值可能是多少、
 * 不来一章会少什么。走法本身由 runtime-core 的 routeWalker 跑引擎算出来。纯函数,页面与测试共用。
 */
import { varKeyOf, type Condition, type VarValue } from "@actiwave/dsl";
import { outcomeMark, spanText, type StopLoss, type VarSpan, type WalkedChapter, type WalkStep, type WalkStop } from "@actiwave/runtime-core";
import { conditionBadge, conditionRows } from "./route-view";

type Name = (id: string) => string;

const yesNo = (v: VarValue | undefined) => (typeof v === "boolean" ? (v ? "是" : "否") : v === undefined || v === "" ? "空" : String(v));

/** 只有一条、比的是数的条件 */
function numberLeaf(cond: Condition) {
  const only = conditionRows(cond)?.rows;
  const leaf = only?.length === 1 ? only[0]! : null;
  return leaf && typeof leaf.value === "number" ? { key: varKeyOf(leaf.entity, leaf.var), op: leaf.op ?? "eq", value: leaf.value } : null;
}

/** 图上锁着的那张卡:「信任 1，要 2」 */
export function lockBadge(cond: Condition, vars: Record<string, VarValue>, titleOf: Name): string {
  const leaf = numberLeaf(cond);
  if (!leaf || leaf.op !== "gte") return conditionBadge(cond, titleOf);
  return `${titleOf(leaf.key)} ${yesNo(vars[leaf.key])}，要 ${leaf.value}`;
}

/** 「接下来」里锁着的一章:还差什么 */
export function lockNeed(cond: Condition, vars: Record<string, VarValue>, titleOf: Name): string {
  const leaf = numberLeaf(cond);
  const now = leaf && vars[leaf.key];
  if (!leaf || typeof now !== "number") return conditionBadge(cond, titleOf);
  if (leaf.op === "gte" && now < leaf.value) return `还差 ${leaf.value - now} 点${titleOf(leaf.key)}`;
  return `${conditionBadge(cond, titleOf)}，现在是 ${now}`;
}

/** 走一遍里,图上每一站的小标签 */
export function walkBadge(stop: WalkStop, vars: Record<string, VarValue>, titleOf: Name): { text: string; tone: "open" | "lock" | "far" } | null {
  switch (stop.state) {
    case "open":
      return { text: "现在可以去", tone: "open" };
    case "locked":
      return { text: lockBadge(stop.condition, vars, titleOf), tone: "lock" };
    case "partial":
      return { text: `还要走完 ${stop.short} 处`, tone: "far" };
    case "unready":
      return { text: "没选开头", tone: "lock" };
    case "missed":
      return { text: "错过了", tone: "far" };
    default:
      return null;
  }
}

/** 一章走完有几种结果时,可以拨的一项:一个变量变不变,或者走到了哪 */
export interface Dial {
  key: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
}

/** 走到了哪的读法:结局、直接去了哪一章、回到选路页 */
const WHERE = "where";

export function stepDials(step: WalkedChapter, keys: readonly string[], walked: number, names: { variable: Name; shot: Name; chapter: Name }): Dial[] {
  const parts = step.outcomes.map((o) => JSON.parse(outcomeMark(o, step.before, keys, walked)) as unknown[]);
  const mine = parts[step.chosen]!;
  const dial = (key: string, label: string, at: (p: unknown[]) => unknown, read: (v: unknown) => string, sort?: boolean): Dial[] => {
    const seen = new Map<string, unknown>(parts.map((p) => [JSON.stringify(at(p)), at(p)]));
    if (seen.size < 2) return [];
    const values = [...seen];
    if (sort) values.sort((a, b) => Number(a[1]) - Number(b[1]));
    return [{ key, label, value: JSON.stringify(at(mine)), options: values.map(([value, v]) => ({ value, label: read(v) })) }];
  };
  const change = (key: string) => (v: unknown) => (typeof step.before[key] === "number" ? (v === 0 ? "不变" : (v as number) > 0 ? `+${String(v)}` : `−${Math.abs(v as number)}`) : yesNo(v as VarValue));
  const where = (v: unknown) => {
    const [ending, carried] = v as [string | null, string[]];
    return ending ? `「${names.shot(ending)}」` : carried.length ? `直接去「${carried.map(names.chapter).join("」「")}」` : "回来选下一章";
  };
  return [
    ...keys.flatMap((k, i) => dial(k, `这章里${names.variable(k)}`, (p) => p[i], change(k), typeof step.before[k] === "number")),
    ...dial(WHERE, "走到哪", (p) => p.slice(keys.length), where),
  ];
}

/** 拨一下以后取哪一种结果:这一项要对上,其余几项尽量不变 */
export function turnDial(step: WalkedChapter, keys: readonly string[], walked: number, key: string, value: string): string {
  const marks = step.outcomes.map((o) => outcomeMark(o, step.before, keys, walked));
  const split = (m: string) => {
    const p = JSON.parse(m) as unknown[];
    return [...keys.map((_, i) => JSON.stringify(p[i])), JSON.stringify(p.slice(keys.length))];
  };
  const at = key === WHERE ? keys.length : keys.indexOf(key);
  const now = split(marks[step.chosen]!);
  const fits = marks.map((m) => ({ m, p: split(m) })).filter((x) => x.p[at] === value);
  const same = (p: string[]) => p.filter((v, i) => v === now[i]).length;
  return fits.reduce((best, x) => (same(x.p) > same(best.p) ? x : best), fits[0]!).m;
}

/** 走过的几步记成可以重走的样子:每一章取的是哪种结果 */
export function keepSteps(steps: readonly WalkedChapter[], keys: readonly string[]): WalkStep[] {
  let walked = 0;
  return steps.map((s) => {
    const mark = outcomeMark(s.outcomes[s.chosen]!, s.before, keys, walked);
    walked += 1 + s.carried.length;
    return { chapter: s.chapter, mark };
  });
}

/** 走过的线:相邻两步之间 */
export function walkedLinks(steps: readonly WalkedChapter[]): Set<string> {
  const order = steps.flatMap((s) => [s.chapter, ...s.carried]);
  return new Set(order.slice(1).map((c, i) => `${order[i]}>${c}`));
}

/** 「这样走，可能是 0 到 1」「这样走，一直是 50」 */
export function arrivalNote(span: VarSpan | undefined): string {
  if (!span) return "";
  if (span.min !== undefined) return span.min === span.max ? `这样走，一直是 ${span.min}` : `这样走，可能是 ${spanText(span)}`;
  const said = span.values.map((v) => `「${yesNo(v)}」`);
  return said.length > 1 ? `这样走，${said.join("")}都可能` : `这样走，一直是${said[0] ?? "空的"}`;
}

// ---------- 不来这里会少什么 ----------

export interface LossLine {
  icon: "route" | "lock" | "tree" | "flag";
  /** 点过去看哪一幕、哪一章 */
  target: { shot: string } | { chapter: string };
  title: string;
  text: string;
}

export function lossLines(loss: StopLoss, names: { shot: Name; chapter: Name; chapterOf: (shot: string) => string | undefined }): LossLine[] {
  const place = (shot: string) => {
    const chapter = names.chapterOf(shot);
    return `${chapter ? `${names.chapter(chapter)} · ` : ""}${names.shot(shot)}`;
  };
  const byShot = new Map<string, { label: string; hidden?: true }[]>();
  for (const o of loss.options) byShot.set(o.shot, [...(byShot.get(o.shot) ?? []), o]);
  return [
    ...loss.chapters.map((c): LossLine => ({ icon: "route", target: { chapter: c }, title: names.chapter(c), text: "这一章也去不了" })),
    ...[...byShot].map(([shot, options]): LossLine => ({
      icon: "lock",
      target: { shot },
      title: place(shot),
      text: `${options.length} 个选项${options.every((o) => o.hidden) ? "不会出现" : "会锁住"}：${options.map((o) => `「${o.label}」`).join("")}`,
    })),
    ...loss.scenes.map((s): LossLine => ({
      icon: "tree",
      target: { shot: s.from ?? s.shots[0]! },
      title: place(s.from ?? s.shots[0]!),
      text: `1 条剧情走不到：「${names.shot(s.shots[0]!)}」${s.shots.length > 1 ? `等 ${s.shots.length} 幕` : ""}`,
    })),
    ...loss.endings.map((e): LossLine => ({ icon: "flag", target: { shot: e }, title: place(e), text: "这个结局走不到" })),
  ];
}
