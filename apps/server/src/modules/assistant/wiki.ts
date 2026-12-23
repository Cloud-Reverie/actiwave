import { Injectable } from "@nestjs/common";
import type { WikiFound } from "@actiwave/assistant";
import { articleText, searchWiki } from "@actiwave/wiki";
import { WikiQuestions } from "../wiki/wiki-questions";
import { WikiService } from "../wiki/wiki.service";

/** 整篇给模型的最多几篇;分数不到第一名这么多的只给标题 */
const FULL = 3;
const FULL_SCORE = 0.45;

/** 小秘书用的 Wiki(ADR-094):搜文章,数字按这位用户的套餐和现在的价格填好;没有答案的问题记下来 */
@Injectable()
export class AssistantWiki {
  constructor(
    private readonly wiki: WikiService,
    private readonly questions: WikiQuestions,
  ) {}

  async search(userId: string, query: string): Promise<WikiFound> {
    const hits = searchWiki(query, 8);
    if (!hits.length) return { articles: [], others: [] };
    const full = hits.filter((h, i) => i < FULL && h.score >= hits[0]!.score * FULL_SCORE);
    const facts = await this.wiki.facts(userId);
    return {
      articles: full.map(({ article }) => ({ title: article.title, text: articleText(article, facts) })),
      others: hits.filter((h) => !full.includes(h)).map((h) => h.article.title),
    };
  }

  miss(userId: string, question: string): Promise<void> {
    return this.questions.add(userId, question);
  }
}
