/**
 * Wiki 搜索:网页的搜索框和小秘书共用。
 * 中文按两个字一组比对(「没有画面」→ 没有、有画、画面),英文和数字按整词;标题里有的比正文里有的重得多。
 * 几十篇短文,直接逐篇算分,不建索引、不调模型。
 */
import { wikiArticles, type WikiArticle } from "./article";
import { inlineText, type WikiBlock } from "./parse";

export interface WikiHit {
  article: WikiArticle;
  score: number;
  /** 问题里的词有多大比例在这一篇里出现过(0 到 1) */
  cover: number;
  /** 最对得上的一节;没有哪一节特别对得上时为 null */
  section: string | null;
  snippet: string;
}

/** 问句里的虚词:拿掉以后剩下的才是在问什么 */
const FILLER = /(为什么|干什么|做什么|是什么|有什么|多久|怎么样|怎么办|怎么|怎样|如何|什么时候|什么|哪里|哪些|哪个|是不是|能不能|可不可以|可以|能否|请问|一下|一个|我的|我想|想要|需要|这个|那个|应该|现在|还是|然后|吗|呢|吧|啊|的|了|我|你)/g;

export function wikiTerms(text: string): string[] {
  const clean = text.toLowerCase().replace(FILLER, " ");
  const out = new Set<string>();
  for (const word of clean.match(/[a-z0-9][a-z0-9.+-]*/g) ?? []) out.add(word);
  for (const run of clean.match(/[\u3400-\u9fff]+/g) ?? []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
  }
  return [...out];
}

const blockWords = (b: WikiBlock): string =>
  b.kind === "p" ? inlineText(b.inline) : b.kind === "ul" || b.kind === "ol" ? b.items.map(inlineText).join(" ") : b.kind === "work" || b.kind === "link" ? b.label : "";

interface Doc {
  article: WikiArticle;
  title: string;
  keywords: string;
  headings: string;
  body: string;
  sections: Array<{ title: string | null; text: string }>;
}

let docs: Doc[] | null = null;
function corpus(): Doc[] {
  docs ??= wikiArticles().map((article) => {
    const sections = article.sections.map((s) => ({ title: s.title, text: s.blocks.map(blockWords).filter(Boolean).join(" ") }));
    return {
      article,
      title: article.title.toLowerCase(),
      keywords: `${article.keywords} ${article.summary} ${article.term?.words.join(" ") ?? ""}`.toLowerCase(),
      headings: sections.map((s) => s.title ?? "").join(" ").toLowerCase(),
      body: sections.map((s) => s.text).join(" ").toLowerCase(),
      sections,
    };
  });
  return docs;
}

/** 一个词的分量:哪篇都有的词(分镜、作品)分量轻,少见的和 Wiki 里根本没有的词分量重 */
function weightOf(term: string, all: Doc[]): number {
  const n = all.filter((d) => `${d.title} ${d.keywords} ${d.headings} ${d.body}`.includes(term)).length;
  return Math.log(1 + all.length / Math.max(n, 1));
}

const SNIPPET = 72;
function snippetOf(text: string, terms: string[]): string {
  const low = text.toLowerCase();
  const at = Math.min(...terms.map((t) => low.indexOf(t)).filter((i) => i >= 0), text.length);
  if (text.length <= SNIPPET || at >= text.length) return text.length > SNIPPET ? `${text.slice(0, SNIPPET)}…` : text;
  const from = Math.max(0, Math.min(at - 16, text.length - SNIPPET));
  return `${from > 0 ? "…" : ""}${text.slice(from, from + SNIPPET)}${from + SNIPPET < text.length ? "…" : ""}`;
}

/** 至少这么多分量的词对得上才算找到;低于它宁可说没有 */
const MIN_COVER = 0.3;

export function searchWiki(query: string, limit = 8): WikiHit[] {
  const terms = wikiTerms(query);
  if (!terms.length) return [];
  const all = corpus();
  const weights = new Map(terms.map((t) => [t, weightOf(t, all)]));
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  const plain = query.trim().toLowerCase();
  const hits = all.flatMap((d): WikiHit[] => {
    let score = 0;
    let covered = 0;
    for (const [t, w] of weights) {
      const s = (d.title.includes(t) ? 6 : 0) + (d.keywords.includes(t) ? 4 : 0) + (d.headings.includes(t) ? 3 : 0) + (d.body.includes(t) ? 1 : 0);
      if (s > 0) covered += w;
      score += s * w;
    }
    const cover = covered / total;
    if (cover < MIN_COVER) return [];
    if (plain.length >= 2 && d.title.includes(plain)) score += 20;
    const ranked = d.sections
      .map((s) => ({ s, n: terms.reduce((n, t) => n + (s.title?.toLowerCase().includes(t) ? 3 : 0) + (s.text.toLowerCase().includes(t) ? 1 : 0), 0) }))
      .sort((a, b) => b.n - a.n);
    const best = ranked[0]!;
    return [{ article: d.article, score: score * (0.5 + cover / 2), cover, section: best.n > 0 ? best.s.title : null, snippet: best.n > 0 && best.s.text ? snippetOf(best.s.text, terms) : d.article.summary }];
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
