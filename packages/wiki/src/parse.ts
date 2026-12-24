/**
 * Wiki 正文的写法(一小段 Markdown):
 * - `## 小标题`、空行分段、`- 列表`、`1. 步骤`、`**加粗**`;
 * - `[[词]]` 指向名词解释(页面上带虚线,移上去有短解释);`[文字](slug)` 指向别的文章,`[文字](/路径)` 指向站内页面;
 * - `::work 页面 按钮文字` 打开正在做的那部作品的某一页;`::link /路径 按钮文字` 打开站内页面;
 * - `::live 名字` 换成现在的数字(facts.ts);`::figure 名字` 一张示意图。
 */
import { LIVE_KEYS, type LiveKey } from "./facts";

export type WikiInline =
  | { kind: "text"; text: string; bold?: boolean }
  | { kind: "term"; text: string; word: string }
  | { kind: "link"; text: string; to: string };

/** 「打开你的作品」按钮能去的页面 */
export const WORK_PAGES = ["overview", "codex", "graph", "route", "frames", "paths", "publish", "play"] as const;
export type WorkPage = (typeof WORK_PAGES)[number];

export const FIGURES = { playback: "有视频的拍播视频；只有首帧的拍显示首帧；两样都没有，只有文字。" } as const;
export type FigureKey = keyof typeof FIGURES;

export type WikiBlock =
  | { kind: "p"; inline: WikiInline[] }
  | { kind: "ul" | "ol"; items: WikiInline[][] }
  | { kind: "work"; page: WorkPage; label: string }
  | { kind: "link"; href: string; label: string }
  | { kind: "live"; key: LiveKey }
  | { kind: "figure"; key: FigureKey };

/** 一节:开头那一节没有标题 */
export interface WikiSection {
  id: string;
  title: string | null;
  blocks: WikiBlock[];
}

const INLINE = /\*\*(.+?)\*\*|\[\[(.+?)\]\]|\[([^\]]+)\]\(([^)]+)\)/g;

export function parseInline(text: string): WikiInline[] {
  const out: WikiInline[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: "text", text: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ kind: "text", text: m[1], bold: true });
    else if (m[2] !== undefined) out.push({ kind: "term", text: m[2], word: m[2] });
    else out.push({ kind: "link", text: m[3]!, to: m[4]! });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out;
}

const oneOf = <T extends string>(list: readonly T[], v: string | undefined, line: string): T => {
  if (!list.includes(v as T)) throw new Error(`Wiki 正文里有不认识的写法:${line}`);
  return v as T;
};

function directive(line: string): WikiBlock {
  const [name, arg, ...rest] = line.slice(2).split(" ");
  const label = rest.join(" ");
  switch (name) {
    case "work":
      return { kind: "work", page: oneOf(WORK_PAGES, arg, line), label };
    case "link":
      return { kind: "link", href: arg!, label };
    case "live":
      return { kind: "live", key: oneOf(LIVE_KEYS, arg, line) };
    case "figure":
      return { kind: "figure", key: oneOf(Object.keys(FIGURES) as FigureKey[], arg, line) };
    default:
      throw new Error(`Wiki 正文里有不认识的写法:${line}`);
  }
}

export function parseBody(body: string): WikiSection[] {
  const sections: WikiSection[] = [{ id: "top", title: null, blocks: [] }];
  type List = Extract<WikiBlock, { kind: "ul" | "ol" }>;
  let list: List | null = null;
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    const blocks = sections.at(-1)!.blocks;
    const item = /^(-|\d+\.) (.+)$/.exec(line);
    if (item) {
      const kind = item[1] === "-" ? "ul" : "ol";
      const open: List = list && (list as List).kind === kind ? list : { kind, items: [] };
      if (open !== list) blocks.push(open);
      open.items.push(parseInline(item[2]!));
      list = open;
      continue;
    }
    list = null;
    if (!line) continue;
    if (line.startsWith("## ")) sections.push({ id: `s${sections.length}`, title: line.slice(3), blocks: [] });
    else if (line.startsWith("::")) blocks.push(directive(line));
    else blocks.push({ kind: "p", inline: parseInline(line) });
  }
  return sections;
}

export const inlineText = (parts: WikiInline[]): string => parts.map((p) => p.text).join("");
