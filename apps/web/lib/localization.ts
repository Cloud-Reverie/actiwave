"use client";
/**
 * 作品内容多语言(ADR-074)在创作端共用的读写:译文视图查询、AI 翻译循环、按原文查译文、
 * 条目状态与分组、译文表格(CSV)的导出导入。翻译页、发布页「语言」、资产库、样式面板预览都用这里。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@actiwave/api/react";
import type { LocalizationEntry, LocalizationUnitView, LocalizationView } from "@actiwave/api";
import { LANG_NAMES, l10nKey, l10nPrefix, mentionResolver } from "@actiwave/dsl";

export const EN = "en";

export const langName = (lang: string) => LANG_NAMES[lang] ?? lang;

/**
 * 发布会带上哪些语言(同服务端 attachLanguages):原文加上对玩家开放的语言;加了但没开放的语言不进发布版本,
 * 网页、App 与导出的安装包里都没有。发布页按它提醒,免得以为译完就发出去了
 */
export function publishedLanguages(languages: { source: string; targets: ReadonlyArray<{ lang: string; live: boolean }> } | null | undefined): {
  included: string[];
  hidden: string[];
} {
  if (!languages) return { included: [], hidden: [] };
  const live = languages.targets.filter((t) => t.live).map((t) => t.lang);
  return {
    included: [...new Set([languages.source, ...live])],
    hidden: languages.targets.filter((t) => !t.live && !live.includes(t.lang)).map((t) => t.lang),
  };
}

export const localizationKey = (id: string, lang: string) => ["creator", "projects", id, "localizations", lang] as const;

/** 一种语言的译文视图;没加这种语言时不取。有配音在生成时每隔几秒重取一次,生成完就停 */
export function useLocalization(id: string, lang: string, enabled = true) {
  return useQuery({
    queryKey: localizationKey(id, lang),
    queryFn: () => api.creatorLocalizations(id, lang),
    enabled: enabled && Boolean(id),
    refetchInterval: (query) => (query.state.data?.units.some((u) => u.voice?.status === "pending") ? 5000 : false),
  });
}

export function useRefreshLocalization(id: string, lang: string) {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries({ queryKey: localizationKey(id, lang) }), [qc, id, lang]);
}

/** 还要 AI 译的条数(同服务端 aiTodo):没译的,加上 AI 译的、原文改过、没人确认过的 */
export function aiTodoCount(view: LocalizationView): number {
  return view.units.filter((u) => u.status === "missing" || (u.status === "stale" && u.origin === "ai" && !u.reviewed && !u.from)).length;
}

/**
 * AI 一键翻译:反复请求「译下一批」直到译完。每批在服务端已存下,停下或出错都不丢已译的;
 * 一批什么都没译回来(模型连着漏同几条)就停,免得空转计费。离开页面就不再接着请求下一批。
 */
export function useAiTranslate(id: string, lang: string, refresh: () => Promise<unknown>, doneHint = "") {
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    [],
  );

  const start = async () => {
    stopped.current = false;
    setRunning(true);
    setStatus("AI 正在翻译名字(先定下人名地名的译法)…");
    let total = 0;
    let issues = 0;
    try {
      for (;;) {
        const r = await api.creatorAiTranslate(id, lang);
        total += r.translated;
        issues += r.issues.length;
        await refresh();
        if (r.remaining === 0) {
          setStatus(
            total > 0
              ? `译完了,这次译了 ${total} 条${issues ? `,其中 ${issues} 条可能要看一眼(超长或 @ 引用对不上)` : ""}。${doneHint}`
              : "都译好了。",
          );
          break;
        }
        if (r.translated === 0) {
          setStatus(`还有 ${r.remaining} 条 AI 没译出来,再点一次试试。`);
          break;
        }
        if (stopped.current) {
          setStatus(`已停下:这次译了 ${total} 条,还剩 ${r.remaining} 条,下次接着译。`);
          break;
        }
        setStatus(`AI 正在翻译正文:这次已译 ${total} 条,还剩 ${r.remaining} 条…`);
      }
    } catch (err) {
      await refresh();
      setStatus(`${(err as Error).message || "AI 翻译失败"}${total ? `(这次已译的 ${total} 条已存下)` : ""}`);
    } finally {
      setRunning(false);
    }
  };

  const stop = () => {
    stopped.current = true;
    setStatus("这一批译完就停…");
  };

  return { running, status, start, stop };
}

// ---------- 条目状态与分组 ----------

/** 翻译页上的状态:没译、AI 译了没人看过、人写的或确认过、原文改过、沿用上一级语言 */
/** 译文里 @ 引用的解析:原文名、译名、id 都认 */
export interface MentionInfo {
  /** 引用 token → 实体 id */
  resolve: (token: string) => string | undefined;
  /** 实体 id → 原文名与译名 */
  names: ReadonlyMap<string, { name: string; translated: string | null }>;
}

export type RowState = "missing" | "ai" | "reviewed" | "stale" | "inherited";

export function rowState(u: Pick<LocalizationUnitView, "status" | "origin" | "reviewed" | "from">): RowState {
  if (u.status === "missing") return "missing";
  if (u.from) return "inherited";
  if (u.status === "stale") return "stale";
  return u.origin === "ai" && !u.reviewed ? "ai" : "reviewed";
}

export const ROW_STATE_LABEL: Record<RowState, string> = {
  missing: "没译",
  ai: "AI 未校对",
  reviewed: "已校对",
  stale: "原文已改",
  inherited: "沿用上级语言",
};

export interface UnitGroup {
  key: string;
  kind: LocalizationUnitView["group"]["kind"];
  id?: string;
  title: string;
  units: LocalizationUnitView[];
}

const GROUP_KIND_LABEL: Record<UnitGroup["kind"], string> = {
  work: "作品信息",
  codex: "设定集",
  chapter: "章节",
  storyline: "剧情线",
  shot: "分镜",
  speaker: "临时说话人",
};

/**
 * 按位置分组(登记表本身就是阅读顺序:作品信息 → 设定集 → 章节 → 剧情线 → 各幕 → 临时说话人)。
 * 筛选后只剩部分条目时,分组标题(分镜名、人物名)从全部条目里找
 */
export function groupUnits(units: readonly LocalizationUnitView[], all: readonly LocalizationUnitView[] = units): UnitGroup[] {
  const sourceOf = new Map(all.map((u) => [u.key, u.source]));
  const titleOf = (kind: UnitGroup["kind"], id?: string): string => {
    const head = GROUP_KIND_LABEL[kind];
    if (!id) return head;
    const name =
      kind === "codex"
        ? sourceOf.get(l10nKey.entity(id, "name"))
        : kind === "shot"
          ? sourceOf.get(l10nKey.shot(id, "title"))
          : kind === "chapter"
            ? sourceOf.get(l10nKey.chapter(id, "title"))
            : sourceOf.get(l10nKey.storylineTitle(id));
    return `${head} · ${name ?? (kind === "shot" ? "未命名分镜" : id)}`;
  };
  const out: UnitGroup[] = [];
  const index = new Map<string, UnitGroup>();
  for (const u of units) {
    const key = `${u.group.kind}/${u.group.id ?? ""}`;
    let g = index.get(key);
    if (!g) {
      g = { key, kind: u.group.kind, id: u.group.id, title: titleOf(u.group.kind, u.group.id), units: [] };
      index.set(key, g);
      out.push(g);
    }
    g.units.push(u);
  }
  return out;
}

// ---------- 配音(第 4 期) ----------

export type VoiceState = "none" | "pending" | "ready" | "stale" | "failed";

/** 一句的配音状态:没配、生成中、可以播、译文改过(不播)、生成失败 */
export function voiceState(u: Pick<LocalizationUnitView, "voice">): VoiceState {
  const v = u.voice;
  if (!v) return "none";
  if (v.status === "pending") return "pending";
  if (v.status === "failed") return "failed";
  return v.matches ? "ready" : "stale";
}

/** 这句为什么还不能配音;能配返回 null */
export function voiceBlock(u: LocalizationUnitView, view: Pick<LocalizationView, "voices" | "speakers" | "lang">): string | null {
  if (!u.speaker) return "不是台词";
  if (!u.value) return "先译好这句";
  if (!u.who) return `「${u.speaker.replace(/^@/, "")}」不是设定集里的人物,没有音色`;
  if (!view.voices[u.who]) {
    const name = view.speakers.find((s) => s.who === u.who)?.name ?? u.speaker.replace(/^@/, "");
    return `先在「配音」一节给「${name}」选${langName(view.lang)}音色`;
  }
  return null;
}

/** 要(重新)配音的句子:已译、说话人有音色,还没配、译文改过或上次失败的;生成中的不算 */
export function voiceTodo(view: LocalizationView): LocalizationUnitView[] {
  return view.units.filter((u) => {
    if (!u.speaker || voiceBlock(u, view)) return false;
    const st = voiceState(u);
    return st === "none" || st === "stale" || st === "failed";
  });
}

// ---------- @ 引用 ----------

/** 设定集名字的条目:实体 id → 原文名与译名(从视图里拼,不用另取设定集) */
export function entityNames(view: LocalizationView): Map<string, { name: string; translated: string | null }> {
  const out = new Map<string, { name: string; translated: string | null }>();
  for (const u of view.units) {
    if (u.group.kind !== "codex" || !u.group.id || u.key !== l10nKey.entity(u.group.id, "name")) continue;
    out.set(u.group.id, { name: u.source, translated: u.value });
  }
  return out;
}

/** @ 引用 token(名字、id、译名)→ 实体 id;同服务端校验 */
export function viewResolver(view: LocalizationView): (token: string) => string | undefined {
  const names = entityNames(view);
  return mentionResolver(
    [...names].map(([id, n]) => ({ id, name: n.name })),
    new Map([...names].flatMap(([id, n]) => (n.translated ? [[id, n.translated] as const] : []))),
  );
}

// ---------- 按原文查译文(预览用) ----------

/** 原文 → 译文(同一句原文出现多处时取第一处;只认这种语言自己的、已译的) */
export function translationsBySource(view: LocalizationView | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of view?.units ?? []) if (u.value && !out.has(u.source)) out.set(u.source, u.value);
  return out;
}

/** 预览里显示的译文:@{名字} 换成名字(播放器里也是这样显示) */
export function displayTranslation(text: string): string {
  return text.replace(/@\{([^{}\n]+)\}/g, "$1");
}

// ---------- 就地编辑(第 6 期):按对象取条目、显示这种语言的文字 ----------

/** 条目位置在 prefix 下的条目(保持登记表顺序;prefix 用 dsl 的 l10nPrefix) */
export function unitsUnder<T extends Pick<LocalizationUnitView, "key">>(units: readonly T[], prefix: string): T[] {
  return units.filter((u) => u.key.startsWith(prefix));
}

/** 一幕自己的条目:标题、玩家简介、结局提示、回响(拍和选择卡的另取) */
export function shotOwnUnits<T extends Pick<LocalizationUnitView, "key">>(units: readonly T[], shotId: string): T[] {
  const own = l10nPrefix.shot(shotId);
  return units.filter((u) => u.key.startsWith(own) && !u.key.startsWith(`${own}beat/`) && !u.key.startsWith(`${own}choice/`));
}

/** 这种语言下显示的文字:有译文用译文(@{名字} 显示成名字),没有用原文并标出来 */
export function shownText(unit: Pick<LocalizationUnitView, "value"> | undefined, source: string): { text: string; translated: boolean } {
  return unit?.value ? { text: displayTranslation(unit.value), translated: true } : { text: source, translated: false };
}

// ---------- 译文表格 ----------

const CSV_HEAD = ["key", "位置", "原文", "译文", "状态"];

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** 导出一种语言的全部条目(带 BOM,Excel 直接打开不乱码);外部译者只改「译文」一列 */
export function toCsv(view: LocalizationView): string {
  const groups = groupUnits(view.units);
  const rows = groups.flatMap((g) =>
    g.units.map((u) => [u.key, `${g.title} · ${u.label}`, u.source, u.value ?? "", ROW_STATE_LABEL[rowState(u)]]),
  );
  return `﻿${[CSV_HEAD, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** 解析 CSV(引号、引号里的换行与逗号、"" 转义);首行是表头 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export interface CsvImportPlan {
  entries: LocalizationEntry[];
  /** 文件里的原文和现在的原文对不上(存下后标「原文已改」) */
  changed: number;
  /** 位置找不到(原文删了或不是这部作品的表) */
  unknown: number;
  /** 译文和现在一样(没改),不用存 */
  same: number;
}

/**
 * 译文表格 → 要存的条目:按 key 列对齐(不靠行序);译文空着的、和现在一样的跳过(不会删掉已有译文);
 * 文件里的原文随条目一起存,原文对不上的存下后标「原文已改」。表头按名字找列,列的顺序可以换。
 */
export function planCsvImport(view: LocalizationView, rows: string[][]): CsvImportPlan | { error: string } {
  const [head, ...body] = rows;
  if (!head) return { error: "表格是空的" };
  const col = (name: string) => head.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  const keyCol = col("key");
  const valueCol = col("译文");
  const sourceCol = col("原文");
  if (keyCol < 0 || valueCol < 0) return { error: "表头里要有 key 和「译文」两列(用「导出表格」导出的文件就有)" };
  const unitOf = new Map(view.units.map((u) => [u.key, u]));
  const plan: CsvImportPlan = { entries: [], changed: 0, unknown: 0, same: 0 };
  const seen = new Set<string>();
  for (const r of body) {
    const key = (r[keyCol] ?? "").trim();
    const value = (r[valueCol] ?? "").trim();
    if (!key || !value || seen.has(key)) continue;
    seen.add(key);
    const unit = unitOf.get(key);
    if (!unit) {
      plan.unknown++;
      continue;
    }
    // 译文没动的行跳过:导出再原样导回不会把「AI 未校对」「原文已改」悄悄变成已校对
    if (value === unit.value) {
      plan.same++;
      continue;
    }
    const source = sourceCol >= 0 ? (r[sourceCol] ?? "") : unit.source;
    if (source !== unit.source) plan.changed++;
    plan.entries.push({ key, value, source, origin: "human", reviewed: true });
  }
  return plan;
}

/** 浏览器里存成文件 */
export function downloadText(name: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
