/** 一篇文章:目录里的信息加上分好节的正文;以及给小秘书看的纯文字版 */
import { BODIES } from "./content";
import { liveView, type WikiFacts } from "./facts";
import { categoryLabel, WIKI_INDEX, wikiMeta, type WikiMeta } from "./meta";
import { FIGURES, inlineText, parseBody, type WikiBlock, type WikiSection } from "./parse";

export interface WikiArticle extends WikiMeta {
  sections: WikiSection[];
}

const cache = new Map<string, WikiArticle>();

export function wikiArticle(slug: string): WikiArticle | undefined {
  const meta = wikiMeta(slug);
  const body = BODIES[slug];
  if (!meta || body === undefined) return undefined;
  let article = cache.get(slug);
  if (!article) {
    article = { ...meta, sections: parseBody(body) };
    cache.set(slug, article);
  }
  return article;
}

export const wikiArticles = (): WikiArticle[] => WIKI_INDEX.map((m) => wikiArticle(m.slug)!);

function blockText(block: WikiBlock, facts: WikiFacts): string {
  switch (block.kind) {
    case "p":
      return inlineText(block.inline);
    case "ul":
      return block.items.map((i) => `- ${inlineText(i)}`).join("\n");
    case "ol":
      return block.items.map((i, n) => `${n + 1}. ${inlineText(i)}`).join("\n");
    case "work":
    case "link":
      // 页面上的按钮:小秘书点不了,文字里已经写了去哪一页
      return "";
    case "figure":
      return FIGURES[block.key];
    case "live": {
      const v = liveView(block.key, facts);
      return [
        ...v.text,
        ...(v.table?.rows ?? []).map(([what, model, cost]) => `- ${what}，${model}：约 ${cost}`),
        ...(v.cards ?? []).map((c) => `- ${c.label}：约 ${c.value}。${c.note}`),
      ].join("\n");
    }
  }
}

export const sectionText = (s: WikiSection, facts: WikiFacts): string =>
  [s.title ? `## ${s.title}` : "", ...s.blocks.map((b) => blockText(b, facts))].filter(Boolean).join("\n");

/** 整篇的文字版(小秘书读的就是它),实时数字已经填好 */
export function articleText(article: WikiArticle, facts: WikiFacts): string {
  return [`《${article.title}》（${categoryLabel(article.category)}）`, ...article.sections.map((s) => sectionText(s, facts))].filter(Boolean).join("\n");
}
